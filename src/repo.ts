import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type Config, loadConfig, CONFIG_FILE } from "./config.ts";
import { type HtmlDoc, parseHtml } from "./html.ts";
import { type Doc, parseDoc } from "./md.ts";

export type Repo = {
  root: string;
  cfg: Config;
  /** repo-relative paths of every scanned file */
  files: string[];
  /** repo-relative directories of modules (configured or inferred) */
  modules: string[];
  isGit: boolean;
  doc(rel: string): Doc;
  /** parsed HTML doc; only for paths that pass isHtmlDoc */
  html(rel: string): HtmlDoc;
  exists(rel: string): boolean;
  ignored(rel: string): boolean;
};

/** Nearest ancestor with agentdoc.json, else the git top level, else start. */
export function findRoot(start: string): string {
  for (let d = start; ; d = dirname(d)) {
    if (existsSync(join(d, CONFIG_FILE))) return d;
    if (dirname(d) === d) break;
  }
  const top = git(start, ["rev-parse", "--show-toplevel"]);
  return top.ok ? top.out.trim() : start;
}

/** Run git in a folder. A large tree lists more than the 1 MiB default buffer holds. */
function git(cwd: string, args: string[]): { ok: boolean; out: string } {
  const p = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 1 << 28,
  });
  return { ok: p.status === 0, out: p.stdout ?? "" };
}

function walkFs(root: string, skip: Set<string>, rel = ""): string[] {
  const out: string[] = [];
  for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
    if (skip.has(e.name)) continue;
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walkFs(root, skip, p));
    else out.push(p);
  }
  return out;
}

export function openRepo(root: string, overrides: Partial<Config> = {}): Repo {
  const cfg = { ...loadConfig(root), ...overrides };
  const skip = new Set(cfg.skip);
  const ls = git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  const isGit = ls.ok;
  const listed = isGit
    ? ls.out.split("\0").filter((p) => p && existsSync(join(root, p)))
    : walkFs(root, skip);
  // symlinked files (CLAUDE.md -> AGENTS.md) are pointers, checked by entry-pointer, not scanned twice
  const files = listed
    .filter(
      (p) =>
        !p.split("/").some((seg) => skip.has(seg)) && !lstatSync(join(root, p)).isSymbolicLink(),
    )
    .sort();

  const modules =
    cfg.modules?.map((m) => m.path.replace(/\/+$/, "")) ??
    files
      .filter((f) => f.endsWith("/AGENTS.md"))
      .map((f) => dirname(f))
      .filter((d) => d !== cfg.docsDir);

  let patterns: string[] | undefined;
  /** .gitignore patterns as repo-relative paths, for folders whose files are all ignored */
  const ignorePatterns = () =>
    (patterns ??= files
      .filter((f) => basename(f) === ".gitignore")
      .flatMap((f) =>
        readFileSync(join(root, f), "utf8")
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith("#") && !l.startsWith("!"))
          .map((l) => join(dirname(f), l.replace(/^\//, ""))),
      ));
  const docs = new Map<string, Doc>();
  const htmlDocs = new Map<string, HtmlDoc>();
  const ignoredCache = new Map<string, boolean>();
  return {
    root,
    cfg,
    files,
    modules,
    isGit,
    doc(rel) {
      let d = docs.get(rel);
      if (!d) {
        d = parseDoc(readFileSync(join(root, rel), "utf8"));
        docs.set(rel, d);
      }
      return d;
    },
    html(rel) {
      let d = htmlDocs.get(rel);
      if (!d) {
        d = parseHtml(readFileSync(join(root, rel), "utf8"));
        htmlDocs.set(rel, d);
      }
      return d;
    },
    exists: (rel) => existsSync(join(root, rel)),
    ignored(rel) {
      if (!isGit) return false;
      let v = ignoredCache.get(rel);
      if (v === undefined) {
        v =
          git(root, ["check-ignore", "-q", "--no-index", rel]).ok ||
          (rel.endsWith("/") && ignorePatterns().some((p) => p.startsWith(rel)));
        ignoredCache.set(rel, v);
      }
      return v;
    },
  };
}

export const isMarkdown = (f: string) => f.endsWith(".md");

/** HTML counts as a doc only under the docs folder; elsewhere it is application code. */
export const isHtmlDoc = (repo: Pick<Repo, "cfg">, f: string) =>
  f.startsWith(repo.cfg.docsDir + "/") && /\.html?$/.test(f);
