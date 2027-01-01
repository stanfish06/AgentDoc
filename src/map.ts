// Doc-to-code map: which code files the docs point at, and how directly. Files are the unit;
// flow handlers are validated against their source before they count as pointers.
import { statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { collectFlows } from "./flow.ts";
import { parseClaims } from "./claim.ts";
import { collectAlgorithms } from "./algorithm.ts";
import { type Doc } from "./md.ts";
import { decisionRecords, docCites, linkTarget, pathLike, resolvePath } from "./refs.ts";
import { isHtmlDoc, isMarkdown, type Repo } from "./repo.ts";

export type PointerKind = "at" | "path" | "link";
export type Target = {
  path: string;
  dir: boolean;
  kind: PointerKind;
  line: number;
  symbol?: string;
};
/** A decision, a doc section or an AGENTS.md, with the code it points at. */
export type Item = {
  owner: string;
  file: string;
  line: number;
  targets: Target[];
  skipReason?: string;
};
/** pinned: a pointer names the file. routed: only a folder above it is named. none: neither. */
export type Level = "pinned" | "routed" | "none";
export type FileCov = {
  path: string;
  level: Level;
  /** levels between the file and the nearest named folder; 0 when pinned, null when none */
  depth: number | null;
  /** the named folder a routed file sits under */
  dir?: string;
  /** owners of the pointer that pins or routes the file */
  via: string[];
};
export type ModuleCov = {
  path: string;
  stack?: string;
  counts: Record<Level, number>;
  files: FileCov[];
};
export type MapWarning = {
  dir: string;
  module: string;
  pinned: number;
  total: number;
  message: string;
};
/** A data-ref target of an HTML doc and the docs that cite it by id or title. */
export type RefUse = { file: string; id: string; title: string; line: number; citedBy: string[] };
export type DocMap = {
  minPinned: number;
  items: Item[];
  refs: RefUse[];
  modules: ModuleCov[];
  warnings: MapWarning[];
};

const RECORD = /^D(\d+)\.\s/;

type Owner = { owner: string; file: string; line: number };

/** Owner of a doc line: a decision record, the enclosing level-2 section, or the file itself. */
function ownerOf(repo: Repo, file: string, doc: Doc, line: number): Owner {
  const whole = { owner: file, file, line: 1 };
  if (basename(file) === "AGENTS.md") return whole;
  const h = doc.headings.filter((x) => x.line <= line && x.level <= 2).at(-1);
  if (!h || h.level === 1) return whole;
  const rec = file === repo.cfg.designDoc ? RECORD.exec(h.text) : null;
  return { owner: rec ? `D${rec[1]}` : `${file} § ${h.text}`, file, line: h.line };
}

function recordOwner(repo: Repo, id: string, file: string, line: number): Owner {
  const design = repo.exists(repo.cfg.designDoc) ? repo.doc(repo.cfg.designDoc) : undefined;
  const rec = design && decisionRecords(design).get(Number(id.slice(1)));
  return rec
    ? { owner: id, file: repo.cfg.designDoc, line: rec.heading.line }
    : { owner: id, file, line };
}

function sectionOwner(repo: Repo, file: string, title: string, line: number): Owner {
  const h = repo.doc(file).headings.find((x) => x.text.trim() === title);
  return { owner: `${file} § ${title}`, file, line: h?.line ?? line };
}

/** Resolve a doc reference to a repo path that is not itself a doc, or undefined. */
function codeTarget(
  repo: Repo,
  file: string,
  p: string,
): { path: string; dir: boolean } | undefined {
  const r = resolvePath(repo, file, p);
  if (!r || isMarkdown(r) || isHtmlDoc(repo, r)) return undefined;
  return { path: r, dir: statSync(join(repo.root, r)).isDirectory() };
}

/** Pointers from AGENTS.md and docs (backticked paths and links), plus `at` lines in any doc. */
function collectItems(repo: Repo): Item[] {
  const items = new Map<string, Item>();
  const add = (o: Owner, t: Target) => {
    let it = items.get(o.owner);
    if (!it) items.set(o.owner, (it = { ...o, targets: [] }));
    if (!it.targets.some((o) => o.path === t.path && o.kind === t.kind && o.symbol === t.symbol))
      it.targets.push(t);
  };
  for (const file of repo.files.filter(isMarkdown)) {
    const doc = repo.doc(file);
    if (basename(file) === "AGENTS.md" || file.startsWith(repo.cfg.docsDir + "/")) {
      for (const t of doc.ticks) {
        const p = pathLike(repo, file, t.text);
        const r = p && codeTarget(repo, file, p);
        if (r) add(ownerOf(repo, file, doc, t.line), { ...r, kind: "path", line: t.line });
      }
      for (const l of doc.links) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(l.text)) continue;
        const path = l.text.split("#")[0] ?? "";
        const r = path && codeTarget(repo, file, join(dirname(file), decodeURI(path)));
        if (r) add(ownerOf(repo, file, doc, l.line), { ...r, kind: "link", line: l.line });
      }
    }
    for (const a of parseClaims(file, doc.lines.join("\n"), null).anchors) {
      const r = codeTarget(repo, a.file, a.path);
      if (!r) continue; // check reports the miss
      // a decision's pointers belong to its record; a section's to its heading
      const o = a.decision
        ? recordOwner(repo, a.decision, a.file, a.line)
        : a.section
          ? sectionOwner(repo, a.file, a.section, a.line)
          : { owner: a.file, file: a.file, line: 1 };
      add(o, { ...r, kind: "at", line: a.line });
    }
  }
  const { stacks, proofs } = collectAlgorithms(repo);
  for (const block of [...stacks, ...proofs]) {
    const { file, line, kind, name } = block;
    for (const frame of block.frames) {
      if (!repo.files.includes(frame.path) || isMarkdown(frame.path) || isHtmlDoc(repo, frame.path))
        continue;
      add(
        { owner: `${kind} ${name}`, file, line },
        {
          path: frame.path,
          line: frame.line,
          kind: "at",
          dir: false,
          symbol: frame.selector,
        },
      );
    }
  }
  for (const [model, flow] of collectFlows(repo, [])) {
    for (const disposition of flow.dispositions) {
      const { predicate, file, line } = disposition;
      const owner = `${model}.${predicate}`;
      if (disposition.kind === "skipped")
        items.set(owner, { owner, file, line, targets: [], skipReason: disposition.reason });
      else add({ owner, file, line }, { path: disposition.path, line, kind: "at", dir: false });
    }
  }
  // an HTML doc's pointers belong to the enclosing reference target, else to the file
  for (const file of repo.files.filter((f) => isHtmlDoc(repo, f))) {
    const doc = repo.html(file);
    const owner = (ref: string | undefined, line: number): Owner => {
      const r = doc.refs.find((x) => x.id === ref);
      return r ? { owner: `${file} § ${r.id}`, file, line: r.line } : { owner: file, file, line };
    };
    for (const t of doc.ticks) {
      const p = pathLike(repo, file, t.text);
      const r = p && codeTarget(repo, file, p);
      if (r) add(owner(t.ref, 1), { ...r, kind: "path", line: t.line });
    }
    for (const l of doc.hasBase ? [] : doc.links) {
      const t = l.text.startsWith("/") ? undefined : linkTarget(file, l.text);
      const r = t && !t.own && codeTarget(repo, "", t.target);
      if (r) add(owner(l.ref, 1), { ...r, kind: "link", line: l.line });
    }
  }
  const rank = (o: string) => Number(/^D(\d+)$/.exec(o)?.[1] ?? Infinity);
  return [...items.values()].sort(
    (a, b) => rank(a.owner) - rank(b.owner) || a.file.localeCompare(b.file) || a.line - b.line,
  );
}

function collectRefs(repo: Repo): RefUse[] {
  const cites = docCites(repo);
  return repo.files
    .filter((f) => isHtmlDoc(repo, f))
    .flatMap((file) =>
      repo.html(file).refs.map((r) => ({
        file,
        id: r.id,
        title: r.title,
        line: r.line,
        citedBy: [
          ...new Set(cites.filter((c) => c.target === file && c.ref === r.id).map((c) => c.from)),
        ],
      })),
    );
}

export function docMap(repo: Repo): DocMap {
  const items = collectItems(repo);
  const owners = new Map<string, Set<string>>();
  for (const it of items)
    for (const t of it.targets) owners.set(t.path, (owners.get(t.path) ?? new Set()).add(it.owner));

  const cov = (file: string): FileCov => {
    const pin = owners.get(file);
    if (pin) return { path: file, level: "pinned", depth: 0, via: [...pin] };
    let depth = 1;
    for (let d = dirname(file); d !== "."; d = dirname(d), depth++) {
      const via = owners.get(d);
      if (via) return { path: file, level: "routed", depth, dir: d, via: [...via] };
    }
    return { path: file, level: "none", depth: null, via: [] };
  };

  const mods = [...repo.modules].sort((a, b) => b.length - a.length);
  const stack = new Map((repo.cfg.modules ?? []).map((m) => [m.path.replace(/\/+$/, ""), m.stack]));
  const modules: ModuleCov[] = repo.modules.map((m) => {
    const files = repo.files
      .filter((f) => !isMarkdown(f) && mods.find((x) => f.startsWith(x + "/")) === m)
      .map(cov);
    const counts = { pinned: 0, routed: 0, none: 0 };
    for (const f of files) counts[f.level]++;
    const s = stack.get(m);
    return { path: m, ...(s ? { stack: s } : {}), counts, files };
  });

  // one warning per folder that directly holds code files and has too few of them pinned
  const warnings: MapWarning[] = [];
  const min = repo.cfg.mapMinPinned;
  for (const m of modules) {
    const byDir = Map.groupBy(m.files, (f) => dirname(f.path));
    for (const [dir, fs] of [...byDir].sort(([a], [b]) => a.localeCompare(b))) {
      const pinned = fs.filter((f) => f.level === "pinned").length;
      if (pinned / fs.length >= min) continue;
      const pct = Math.round((100 * pinned) / fs.length);
      warnings.push({
        dir,
        module: m.path,
        pinned,
        total: fs.length,
        message: `${dir}/: ${pinned} of ${fs.length} files pinned (${pct}%, below ${Math.round(min * 100)}%)`,
      });
    }
  }
  return { minPinned: min, items, refs: collectRefs(repo), modules, warnings };
}

/** Human output. Color only on a terminal without NO_COLOR. */
export function formatMap(map: DocMap, color: boolean): string {
  const paint = (code: string) => (s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const dim = paint("2");
  const bold = paint("1");
  const level: Record<Level, (s: string) => string> = {
    pinned: paint("32"),
    routed: paint("33"),
    none: paint("31"),
  };
  const out: string[] = [bold("Docs to code"), ""];
  for (const it of map.items) {
    out.push(`  ${bold(it.owner)}  ${dim(`${it.file}:${it.line}`)}`);
    if (it.skipReason) out.push(`    skipped  ${it.skipReason}`);
    for (const t of it.targets)
      out.push(
        `    ${dim(t.kind.padEnd(4))}  ${t.path}${t.dir ? "/" : ""}${t.symbol ? "  " + t.symbol : ""}`,
      );
  }
  if (map.refs.length) {
    out.push("", bold("HTML references"), "");
    const width = Math.max(...map.refs.map((r) => r.id.length));
    const titles = Math.max(...map.refs.map((r) => r.title.length));
    let file = "";
    for (const r of map.refs) {
      if (r.file !== file) out.push(`  ${bold((file = r.file))}`);
      const by = r.citedBy.length ? `cited by ${r.citedBy.join(", ")}` : "not cited";
      const title = titles ? `  ${r.title.padEnd(titles)}` : "";
      out.push(`    #${r.id.padEnd(width)}${title}  ${dim(by)}`);
    }
  }
  out.push("", bold("Code coverage"), "");
  for (const m of map.modules) {
    const c = m.counts;
    const total = c.pinned + c.routed + c.none;
    out.push(
      `  ${bold(m.path + "/")}${m.stack ? `  ${dim(m.stack)}` : ""}  ` +
        `${level.pinned(`${c.pinned} pinned`)}  ${level.routed(`${c.routed} routed`)}  ` +
        `${level.none(`${c.none} none`)}  ${dim(`of ${total}`)}`,
    );
    const width = Math.max(0, ...m.files.map((f) => f.path.length - m.path.length - 1));
    let dir = "";
    for (const f of [...m.files].sort((a, b) => a.path.localeCompare(b.path))) {
      const d = dirname(f.path);
      if (d !== dir && d !== m.path) out.push(`    ${dim(d.slice(m.path.length + 1) + "/")}`);
      dir = d;
      const name = f.path.slice(m.path.length + 1);
      const via =
        f.level === "routed"
          ? `${f.dir}/ (${f.depth} up) from ${f.via.join(", ")}`
          : f.via.join(", ");
      out.push(`    ${level[f.level](f.level.padEnd(6))}  ${name.padEnd(width)}  ${dim(via)}`);
    }
    out.push("");
  }
  for (const w of map.warnings) out.push(`${paint("33")("warn")}  map-coverage  ${w.message}`);
  out.push(`${map.warnings.length} warnings`);
  return out.join("\n");
}
