import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { checkModels } from "./tlc.ts";
import { collectTraits } from "./trait.ts";
import { checkClaims } from "./claim.ts";
import { collectAlgorithms } from "./algorithm.ts";
import { checkAlgorithms } from "./callstack.ts";
import { findRef } from "./html.ts";
import { proseLines, type Span } from "./md.ts";
import {
  anchorState,
  decisionRecords,
  decisionRefs,
  decisionRows,
  findHeadings,
  docCites,
  htmlTick,
  isIgnoredPath,
  isRoutedDoc,
  isSymlinkTo,
  linkTarget,
  pathLike,
  resolvePath,
  sectionRefs,
} from "./refs.ts";
import { isHtmlDoc, isMarkdown, type Repo } from "./repo.ts";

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
  return checkReport(repo).findings;
}

export function checkReport(repo: Repo, java?: boolean, options: { math?: boolean } = {}) {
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
  const algorithms = collectAlgorithms(repo);
  const makeTargets = readMakeTargets(repo);
  const design = repo.exists(cfg.designDoc) ? repo.doc(cfg.designDoc) : undefined;
  const records = design ? decisionRecords(design) : new Map();

  // anchor, ref: a fragment names a heading slug, or a data-ref target of an HTML doc
  const checkAnchor = (
    file: string,
    line: number,
    target: string,
    anchor: string,
    miss: Severity,
  ) => {
    const state = anchorState(repo, target, anchor);
    const what = isMarkdown(target) ? "heading" : "id";
    if (state === "missing")
      add(file, line, "anchor", `no ${what} for #${anchor} in ${target}`, miss);
    else if (state === "undeclared" && target !== file)
      add(file, line, "ref", `#${anchor} in ${target} is not declared with data-ref`, "warn");
  };

  // link: relative links and their #fragments resolve. A fragment into the same HTML file is
  // often a placeholder in a mockup, so a miss there is reported with selfMiss.
  const checkLink = (file: string, l: Span, selfMiss: Severity) => {
    const t = linkTarget(file, l.text);
    if (!t) return;
    if (!t.own && !repo.exists(t.target))
      add(file, l.line, "link", `link target not found: ${l.text}`);
    else if (t.anchor) checkAnchor(file, l.line, t.target, t.anchor, t.own ? selfMiss : "error");
  };

  const checkTick = (file: string, t: Span, pathScope: boolean) => {
    // make: `make <target>` names a Makefile target
    const mk = t.text.match(MAKE);
    if (mk) {
      if (!makeTargets)
        add(file, t.line, "make", `\`${t.text}\` cited but there is no Makefile at the root`);
      else if (!makeTargets.has(mk[1] ?? ""))
        add(file, t.line, "make", `Makefile has no target ${mk[1]}`);
      return;
    }
    // a fragment on an HTML doc path, such as `docs/web-panel.html#sidebar`
    const html = htmlTick(repo, file, t.text);
    if (html?.anchor) checkAnchor(file, t.line, html.target, html.anchor, "error");
    // path: backticked repo paths in AGENTS.md and docs exist, or are gitignored (generated output)
    if (!pathScope) return;
    const p = pathLike(repo, file, t.text);
    if (p && !resolvePath(repo, file, p) && !isIgnoredPath(repo, file, p)) {
      add(file, t.line, "path", `path not found: ${p}`);
    }
  };

  for (const file of md) {
    const doc = repo.doc(file);
    const pathScope = basename(file) === "AGENTS.md" || file.startsWith(cfg.docsDir + "/");

    for (const l of doc.links) checkLink(file, l, "error");
    for (const t of doc.ticks) checkTick(file, t, pathScope);

    // section-ref: cited headings, or cited reference targets of an HTML doc, exist
    for (const ref of sectionRefs(repo, file, doc)) {
      if (!ref.strict || !ref.resolved) continue;
      if (isHtmlDoc(repo, ref.resolved)) {
        const target = repo.html(ref.resolved);
        for (const item of ref.items) {
          if (findRef(target, item)) continue;
          if (target.ids.has(item)) checkAnchor(file, ref.line, ref.resolved, item, "error");
          else
            add(file, ref.line, "section-ref", `no reference target "${item}" in ${ref.resolved}`);
        }
        continue;
      }
      if (!isMarkdown(ref.resolved)) continue;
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

  // HTML docs: content is free-form, so only what the file points at and what others cite is checked
  const html = repo.files.filter((f) => isHtmlDoc(repo, f));
  for (const file of html) {
    const doc = repo.html(file);
    for (const l of doc.links) {
      // remote-asset: the page needs the network to render
      if (l.asset && /^(https?:)?\/\//i.test(l.text))
        add(
          file,
          l.line,
          "remote-asset",
          `${l.asset} loads from ${l.text}; the page will not render offline`,
          "warn",
        );
      // root-absolute paths depend on where the file is served from
      if (!doc.hasBase && !l.text.startsWith("/")) checkLink(file, l, "warn");
    }
    for (const t of doc.ticks) checkTick(file, t, true);
    for (const s of doc.prose)
      if (TODO.test(s.text)) add(file, s.line, "todo", "unfilled TODO(fill) marker");
    // ref: a target is cited by its id
    for (const line of doc.unnamed) add(file, line, "ref", "data-ref element has no id");
    // duplicate-id: a cited id must name one element
    const seen = new Set<string>();
    for (const r of doc.refs) {
      const n = doc.ids.get(r.id) ?? 0;
      if (n > 1 && !seen.has(r.id))
        add(
          file,
          r.line,
          "duplicate-id",
          `id "${r.id}" is a reference target and appears ${n} times`,
        );
      seen.add(r.id);
    }
  }

  // orphan: every doc under the docs folder is reachable from a markdown file outside it, or
  // from the docs folder's own AGENTS.md, directly or through other docs
  const routed = repo.files.filter((f) => isRoutedDoc(repo, f) && f !== `${cfg.docsDir}/AGENTS.md`);
  if (routed.length) {
    const cites = [...docCites(repo), ...algorithms.cites];
    // a language mirror such as name.zh.md or name.pt-BR.md is reached when name.md is
    const LANG = /\.[a-z]{2,3}(-[A-Za-z]{2,4})?\.md$/;
    const mirrors = Map.groupBy(
      routed.filter((f) => LANG.test(f) && repo.exists(f.replace(LANG, ".md"))),
      (f) => f.replace(LANG, ".md"),
    );
    const reached = new Set(cites.filter((x) => !routed.includes(x.from)).map((x) => x.target));
    for (const file of reached) {
      for (const x of cites) if (x.from === file) reached.add(x.target);
      for (const m of mirrors.get(file) ?? []) reached.add(m);
    }
    // an unrouted primary file is reported once, not again for each mirror
    const mirrored = new Set([...mirrors.values()].flat());
    for (const file of routed)
      if (!reached.has(file) && !mirrored.has(file))
        add(file, 1, "orphan", "no doc outside the docs folder routes to this file");
  }

  // module-entry: every module has an AGENTS.md
  for (const m of repo.modules) {
    if (!repo.exists(`${m}/AGENTS.md`)) add(m, 0, "module-entry", `module ${m}/ has no AGENTS.md`);
  }
  if (!repo.exists("AGENTS.md")) add("AGENTS.md", 0, "module-entry", "no root AGENTS.md");

  if (design) {
    // decision-ref: every cited D ID has a record
    const cited = repo.files.filter(
      (f) => isMarkdown(f) || isHtmlDoc(repo, f) || /^(Makefile|lefthook\.ya?ml)$/.test(f),
    );
    for (const file of cited) {
      let refs;
      if (isMarkdown(file)) refs = decisionRefs(repo.doc(file).lines, repo.doc(file).fenced);
      else if (isHtmlDoc(repo, file))
        // visible text only: style, script and attribute values hold D-shaped tokens such as #D12
        refs = repo
          .html(file)
          .prose.flatMap((s) => decisionRefs([s.text]).map((r) => ({ id: r.id, line: s.line })));
      else refs = decisionRefs(readFileSync(join(repo.root, file), "utf8").split("\n"));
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
  collectTraits(repo, out);
  const claims = checkClaims(repo);
  out.push(...claims);
  const checked = checkAlgorithms(repo, algorithms, options.math ?? false);
  out.push(...checked.findings);
  const flowFindings: Finding[] = [];
  const models = checkModels(repo, flowFindings, java);
  out.push(...flowFindings);
  const findings = silence(repo, out).sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line,
  );
  return {
    findings,
    models,
    claims,
    flowFindings,
    callstacks: checked.callstacks,
    proofs: checked.proofs,
  };
}

const IGNORE = /agentdoc-ignore(-file)?\s+([a-z][a-z-]*(?:\s*,\s*[a-z][a-z-]*)*)/g;

/**
 * Apply the `rules` overrides from agentdoc.json, then the ignore comments in each file.
 * `agentdoc-ignore <rule>, <rule>` silences those rules on its own line and the next line;
 * `agentdoc-ignore-file <rule>` silences them for the whole file. The comment syntax around
 * the directive is the file's own, so it works in markdown, HTML and a Makefile.
 */
function silence(repo: Repo, findings: Finding[]): Finding[] {
  const directives = new Map<string, { file: Set<string>; lines: Map<number, Set<string>> }>();
  const read = (file: string) => {
    let d = directives.get(file);
    if (d) return d;
    directives.set(file, (d = { file: new Set(), lines: new Map() }));
    let lines: Span[] = [];
    try {
      // in markdown a directive inside a fence or a code span is an example, not a directive
      lines = isMarkdown(file)
        ? proseLines(repo.doc(file))
        : readFileSync(join(repo.root, file), "utf8")
            .split("\n")
            .map((text, i) => ({ text, line: i + 1 }));
    } catch {
      // a finding on a folder or a missing file has no comments to read
    }
    for (const { text, line } of lines) {
      for (const m of text.matchAll(IGNORE)) {
        const rules = (m[2] ?? "").split(/\s*,\s*/);
        for (const n of m[1] ? [0] : [line, line + 1]) {
          const set = n ? (d.lines.get(n) ?? new Set()) : d.file;
          rules.forEach((r) => set.add(r));
          if (n) d.lines.set(n, set);
        }
      }
    }
    return d;
  };
  return findings.flatMap((f) => {
    const level = repo.cfg.rules[f.rule];
    if (level === "off") return [];
    const d = read(f.file);
    if (d.file.has(f.rule) || d.lines.get(f.line)?.has(f.rule)) return [];
    return [level ? { ...f, severity: level } : f];
  });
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
