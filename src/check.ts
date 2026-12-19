import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { checkClaims } from "./claim.ts";
import { proseLines, slug } from "./md.ts";
import {
  decisionRecords,
  decisionRefs,
  decisionRows,
  findHeadings,
  isIgnoredPath,
  isSymlinkTo,
  pathLike,
  resolvePath,
  sectionRefs,
} from "./refs.ts";
import { isMarkdown, type Repo } from "./repo.ts";

export type Severity = "error" | "warn";
export type Finding = {
  file: string;
  line: number;
  rule: string;
  severity: Severity;
  message: string;
};

const TODO = /TODO\(fill\)/;
const DATE_LINE =
  /^\s*[_*>]*\s*(last updated|updated on|date|status)\s*[:：]|^\s*[_*>]*\s*draft\b.*\d{4}-\d{2}-\d{2}/i;
const MAKE = /^make\s+([A-Za-z0-9_.-]+)/;

export function check(repo: Repo): Finding[] {
  const out: Finding[] = [];
  const add = (
    file: string,
    line: number,
    rule: string,
    message: string,
    severity: Severity = "error",
  ) => out.push({ file, line, rule, severity, message });
  const { cfg } = repo;
  const md = repo.files.filter(isMarkdown);
  const makeTargets = readMakeTargets(repo);
  const design = repo.exists(cfg.designDoc) ? repo.doc(cfg.designDoc) : undefined;
  const records = design ? decisionRecords(design) : new Map();

  for (const file of md) {
    const doc = repo.doc(file);
    const pathScope: Severity | undefined =
      basename(file) === "AGENTS.md"
        ? "error"
        : file.startsWith(cfg.docsDir + "/")
          ? "warn"
          : undefined;

    // link: relative markdown links and their #anchors resolve
    for (const l of doc.links) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(l.text) || l.text.includes("{")) continue;
      const [path = "", anchor] = l.text.split("#");
      const target = path ? join(dirname(file), decodeURI(path)).replace(/^\.\//, "") : file;
      if (path && !repo.exists(target)) {
        add(file, l.line, "link", `link target not found: ${l.text}`);
      } else if (anchor && target.endsWith(".md") && repo.exists(target)) {
        if (!repo.doc(target).headings.some((h) => slug(h.text) === anchor)) {
          add(file, l.line, "anchor", `no heading for #${anchor} in ${target}`);
        }
      }
    }

    for (const t of doc.ticks) {
      // make: `make <target>` names a Makefile target
      const mk = t.text.match(MAKE);
      if (mk) {
        if (!makeTargets)
          add(file, t.line, "make", `\`${t.text}\` cited but there is no Makefile at the root`);
        else if (!makeTargets.has(mk[1] ?? ""))
          add(file, t.line, "make", `Makefile has no target ${mk[1]}`);
        continue;
      }
      // path: backticked repo paths exist, or are gitignored (generated output).
      // AGENTS.md routes must be exact; docs may name external or historical files, so a miss there warns.
      if (!pathScope) continue;
      const p = pathLike(repo, file, t.text);
      if (p && !resolvePath(repo, file, p) && !isIgnoredPath(repo, file, p)) {
        add(file, t.line, "path", `path not found: ${p}`, pathScope);
      }
    }

    // section-ref: cited headings exist in the cited doc
    for (const ref of sectionRefs(repo, file, doc)) {
      if (!ref.strict || !ref.resolved?.endsWith(".md")) continue;
      const target = repo.doc(ref.resolved);
      for (const item of ref.items) {
        if (!findHeadings(target, item)) {
          add(file, ref.line, "section-ref", `no section "${item}" in ${ref.resolved}`);
        }
      }
    }

    // todo: fill markers left by templates (inline code mentions are documentation, not markers)
    for (const s of proseLines(doc))
      if (TODO.test(s.text)) add(file, s.line, "todo", "unfilled TODO(fill) marker");

    if (file.startsWith(cfg.docsDir + "/")) {
      doc.lines.forEach((l, i) => {
        if (!doc.fenced[i] && DATE_LINE.test(l))
          add(file, i + 1, "date-line", "status or date line; git history records this");
      });
    }

    if (basename(file) === "AGENTS.md") {
      // entry-size: routing files stay small
      const n = doc.lines.length - (doc.lines[doc.lines.length - 1] === "" ? 1 : 0);
      if (n > cfg.entryMaxLines)
        add(
          file,
          1,
          "entry-size",
          `${n} lines, budget ${cfg.entryMaxLines}; move content to docs/`,
        );
      // entry-pointer: CLAUDE.md and friends point at AGENTS.md instead of copying it
      for (const p of cfg.pointers) {
        const rel = join(dirname(file), p).replace(/^\.\//, "");
        const abs = join(repo.root, rel);
        if (isSymlinkTo(abs, "AGENTS.md")) continue;
        if (!repo.exists(rel))
          add(file, 1, "entry-pointer", `missing ${rel} (symlink to AGENTS.md)`);
        else if (readFileSync(abs, "utf8").trim() !== "@AGENTS.md") {
          add(
            rel,
            1,
            "entry-pointer",
            `${rel} is a separate copy; make it a symlink to AGENTS.md or the line @AGENTS.md`,
          );
        }
      }
    }
  }

  // module-entry: every module has an AGENTS.md
  for (const m of repo.modules) {
    if (!repo.exists(`${m}/AGENTS.md`)) add(m, 0, "module-entry", `module ${m}/ has no AGENTS.md`);
  }
  if (!repo.exists("AGENTS.md")) add("AGENTS.md", 0, "module-entry", "no root AGENTS.md");

  if (design) {
    // decision-ref: every cited D ID has a record
    const cited = repo.files.filter((f) => isMarkdown(f) || /^(Makefile|lefthook\.ya?ml)$/.test(f));
    for (const file of cited) {
      const refs = isMarkdown(file)
        ? decisionRefs(repo.doc(file).lines, repo.doc(file).fenced)
        : decisionRefs(readFileSync(join(repo.root, file), "utf8").split("\n"));
      const seen = new Set<string>();
      for (const r of refs) {
        const key = `${r.line}:${r.id}`;
        if (records.has(r.id) || seen.has(key)) continue;
        seen.add(key);
        // skills and other notes may use D-shaped codes from other tools, so a miss there warns
        const routing =
          basename(file) === "AGENTS.md" || file.startsWith(cfg.docsDir + "/") || !isMarkdown(file);
        add(
          file,
          r.line,
          "decision-ref",
          `D${r.id} has no record in ${cfg.designDoc}`,
          routing ? "error" : "warn",
        );
      }
    }
    // decision-index: the table matches the records
    checkIndex(cfg.designDoc, design, add);
  }

  checkLangPairs(repo, add);
  out.push(...checkClaims(repo));
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

type Add = (file: string, line: number, rule: string, message: string, severity?: Severity) => void;

function checkIndex(file: string, design: ReturnType<Repo["doc"]>, add: Add) {
  const records = decisionRecords(design);
  const rows = decisionRows(design);
  const rowIds = new Set<number>();
  for (const r of rows) {
    if (rowIds.has(r.id))
      add(file, r.line, "decision-index", `D${r.id} appears twice in the table`);
    rowIds.add(r.id);
    const rec = records.get(r.id);
    if (!rec) add(file, r.line, "decision-index", `table row D${r.id} has no record`);
    else if (rec.title !== r.title) {
      add(
        file,
        r.line,
        "decision-index",
        `D${r.id} title differs: table "${r.title}", record "${rec.title}"; run agentdoc index`,
        "warn",
      );
    }
  }
  for (const [id, rec] of records) {
    if (!rowIds.has(id))
      add(
        file,
        rec.heading.line,
        "decision-index",
        `record D${id} is missing from the table; run agentdoc index`,
      );
  }
}

/** Every doc in docsDir has a mirror per extra language with the same headings, decision IDs and diagrams. */
function checkLangPairs(repo: Repo, add: Add) {
  const [, ...extra] = repo.cfg.langs;
  if (!extra.length) return;
  const inDocs = repo.files.filter((f) => f.startsWith(repo.cfg.docsDir + "/") && isMarkdown(f));
  const langOf = (f: string) => extra.find((l) => f.endsWith(`.${l}.md`));
  for (const f of inDocs) {
    if (["AGENTS.md", "CLAUDE.md"].includes(basename(f))) continue;
    const lang = langOf(f);
    if (lang) {
      const primary = f.replace(new RegExp(`\\.${lang}\\.md$`), ".md");
      if (!repo.exists(primary)) add(f, 0, "lang-pair", `no primary-language file ${primary}`);
      continue;
    }
    for (const l of extra) {
      const mirror = f.replace(/\.md$/, `.${l}.md`);
      if (!repo.exists(mirror)) {
        add(f, 0, "lang-pair", `missing ${mirror}`);
        continue;
      }
      const a = repo.doc(f);
      const b = repo.doc(mirror);
      const levels = (d: typeof a) => d.headings.map((h) => h.level).join("");
      if (levels(a) !== levels(b)) {
        // name the first heading where the structures part ways
        const i = [...levels(a)].findIndex((c, k) => c !== levels(b)[k]);
        const at = a.headings[i === -1 ? b.headings.length : i];
        add(
          mirror,
          b.headings[i]?.line ?? 0,
          "lang-pair",
          `headings differ from ${f} (${a.headings.length} vs ${b.headings.length}), first at "${at?.text ?? "end"}"`,
        );
      }
      const ids = (d: typeof a) => [...decisionRecords(d).keys()].join(",");
      if (ids(a) !== ids(b)) add(mirror, 0, "lang-pair", `decision records differ from ${f}`);
      if (a.mermaid !== b.mermaid)
        add(mirror, 0, "lang-pair", `${b.mermaid} mermaid diagrams, ${f} has ${a.mermaid}`);
    }
  }
}

function readMakeTargets(repo: Repo): Set<string> | undefined {
  if (!repo.exists("Makefile")) return undefined;
  const out = new Set<string>();
  for (const l of readFileSync(join(repo.root, "Makefile"), "utf8").split("\n")) {
    const m = l.match(/^([A-Za-z0-9_.%-][A-Za-z0-9_.%\- ]*?)\s*:(?!=)/);
    if (m) for (const t of (m[1] ?? "").split(/\s+/)) out.add(t);
  }
  return out;
}
