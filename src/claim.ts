// Parse claim fences here. The Lean executable decides whether each claim follows.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Finding } from "./check.ts";
import { decisionRecords, resolvePath } from "./refs.ts";
import type { Repo } from "./repo.ts";

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;

export type Term = { v: string } | { c: string };
export type Atom = { pred: string; args: Term[] };
export type AtomLoc = Atom & { file: string; line: number };
export type ClauseLoc = { body: Atom[]; head: Atom; file: string; line: number };
export type Decision = {
  id: string;
  file: string;
  line: number;
  replaces: { id: string; file: string; line: number }[];
  infer: ClauseLoc[];
  require: ClauseLoc[];
  forbid: AtomLoc[];
};
export type ClaimSection = {
  title: string;
  file: string;
  line: number;
  depends: { id: string; line: number }[];
  given: AtomLoc[];
  fact: AtomLoc[];
  conclude: AtomLoc[];
};
export type FunDecl = { pred: string; key: number; file: string; line: number };
export type Theory = { decisions: Decision[]; sections: ClaimSection[]; funs: FunDecl[] };
/** `at path ["needle"]`: a code pointer. Checked in TypeScript and never sent to Lean. */
export type Anchor = {
  path: string;
  needle?: string;
  /** owning decision id, or the owning section title */
  decision?: string;
  section?: string;
  file: string;
  line: number;
};
type Parsed = { theory: Theory; anchors: Anchor[]; findings: Finding[] };

const emptyTheory = (): Theory => ({ decisions: [], sections: [], funs: [] });

const finding = (file: string, line: number, rule: string, message: string): Finding => ({
  file,
  line,
  rule,
  severity: "error",
  message,
});

/** Drop a `--` comment that is outside quotes. */
function stripComment(line: string): string {
  let quote = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && quote) {
      i++;
      continue;
    }
    if (c === '"') quote = !quote;
    if (!quote && c === "-" && line[i + 1] === "-") return line.slice(0, i).trim();
  }
  return line.trim();
}

function splitOutsideQuotes(src: string, sep: string): string[] {
  const out: string[] = [];
  let buf = "";
  let quote = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i] ?? "";
    if (c === "\\" && quote) {
      buf += c + (src[i + 1] ?? "");
      i++;
      continue;
    }
    if (c === '"') quote = !quote;
    if (!quote && src.startsWith(sep, i)) {
      out.push(buf);
      buf = "";
      i += sep.length - 1;
      continue;
    }
    buf += c;
  }
  out.push(buf);
  return out;
}

function unescapeString(body: string): string | null {
  let out = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "\\") {
      const n = body[i + 1];
      if (n !== '"' && n !== "\\") return null;
      out += n;
      i++;
      continue;
    }
    if (c === '"') return null;
    out += c;
  }
  return out;
}

function parseTerm(src: string): Term | string {
  if (src.startsWith("?")) {
    const name = src.slice(1);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return `bad variable: ${src}`;
    return { v: name };
  }
  if (src.startsWith('"')) {
    if (src.length < 2 || !src.endsWith('"')) return `bad string: ${src}`;
    const body = unescapeString(src.slice(1, -1));
    if (body === null) return `bad string: ${src}`;
    return { c: body };
  }
  if (!/^[A-Za-z0-9_./:-]+$/.test(src)) return `bad constant: ${src}`;
  return { c: src };
}

function parseAtom(src: string): Atom | string {
  const s = src.trim();
  const m = /^([A-Za-z_][A-Za-z0-9_]*)([\s\S]*)$/.exec(s);
  if (!m) return `not an atom: ${s}`;
  const pred = m[1] ?? "";
  const rest = (m[2] ?? "").trim();
  if (rest === "") return { pred, args: [] };
  if (!rest.startsWith("(") || !rest.endsWith(")")) return `not an atom: ${s}`;
  const inner = rest.slice(1, -1).trim();
  if (inner === "") return { pred, args: [] };
  const args: Term[] = [];
  for (const part of splitOutsideQuotes(inner, ",")) {
    const term = parseTerm(part.trim());
    if (typeof term === "string") return term;
    args.push(term);
  }
  return { pred, args };
}

function parseClause(src: string): { body: Atom[]; head: Atom } | string {
  const parts = splitOutsideQuotes(src, "=>");
  if (parts.length > 2) return "more than one =>";
  const headSrc = (parts.length === 2 ? parts[1] : parts[0]) ?? "";
  const head = parseAtom(headSrc);
  if (typeof head === "string") return head;
  if (parts.length === 1) return { body: [], head };
  const bodySrc = (parts[0] ?? "").trim();
  if (!bodySrc) return "empty body";
  const body: Atom[] = [];
  for (const part of splitOutsideQuotes(bodySrc, " and ")) {
    const atom = parseAtom(part);
    if (typeof atom === "string") return atom;
    body.push(atom);
  }
  return { body, head };
}

function located(atom: Atom, file: string, line: number): AtomLoc {
  return { pred: atom.pred, args: atom.args, file, line };
}

type Block =
  | { kind: "decision"; decision: Decision }
  | { kind: "section"; section: ClaimSection }
  | { kind: "none" };

const DECISION_ONLY = new Set(["infer", "require", "forbid", "replaces"]);
const SECTION_ONLY = new Set(["given", "conclude", "depends"]);
const AT = /^(\S+)(?:\s+"((?:\\.|[^"\\])*)")?\s*$/;

/**
 * Parse one file. `headings` is the set of heading texts in that file; pass null to skip the
 * section-title check (unit tests). Decision-record checks happen in `checkClaims`.
 */
export function parseClaims(file: string, text: string, headings: Set<string> | null): Parsed {
  const theory = emptyTheory();
  const anchors: Anchor[] = [];
  const findings: Finding[] = [];
  const lines = text.split("\n");
  let block: Block = { kind: "none" };
  // A local `let` assigned inside the line loop is narrowed to null afterwards.
  const fence: { open: { marker: string; start: number } | null } = { open: null };

  const fail = (line: number, message: string) =>
    findings.push(finding(file, line, "claim-syntax", message));

  const statement = (lineNo: number, raw: string) => {
    const line = stripComment(raw);
    if (!line) return;
    const kw = /^[A-Za-z]+/.exec(line)?.[0] ?? "";
    const rest = line.slice(kw.length).trim();
    if (kw === "fun") {
      const m =
        /^([A-Za-z_][A-Za-z0-9_]*)\s*(?:\(([^)]*)\))?\s*->\s*([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(
          rest,
        );
      if (!m) return fail(lineNo, "bad fun declaration");
      const inner = m[2];
      const names =
        inner === undefined || inner.trim() === "" ? [] : inner.split(",").map((s) => s.trim());
      if (names.some((n) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)))
        return fail(lineNo, "bad fun key");
      theory.funs.push({ pred: m[1] ?? "", key: names.length, file, line: lineNo });
      return;
    }
    if (kw === "decision") {
      const id = /^D\d+$/.exec(rest)?.[0];
      if (!id) return fail(lineNo, "decision needs an id like D2");
      const decision: Decision = {
        id,
        file,
        line: lineNo,
        replaces: [],
        infer: [],
        require: [],
        forbid: [],
      };
      if (theory.decisions.some((d) => d.id === id)) {
        fail(lineNo, `duplicate decision ${id}`);
        block = { kind: "decision", decision };
        return;
      }
      theory.decisions.push(decision);
      block = { kind: "decision", decision };
      return;
    }
    if (kw === "section") {
      const m = /^"((?:\\.|[^"\\])*)"\s*$/.exec(rest);
      if (!m) return fail(lineNo, "section needs a quoted title");
      const title = unescapeString(m[1] ?? "");
      if (title === null) return fail(lineNo, "bad section title");
      if (headings && !headings.has(title))
        findings.push(finding(file, lineNo, "claim-ref", `no heading for section "${title}"`));
      const section: ClaimSection = {
        title,
        file,
        line: lineNo,
        depends: [],
        given: [],
        fact: [],
        conclude: [],
      };
      theory.sections.push(section);
      block = { kind: "section", section };
      return;
    }
    if (!kw || kw !== line.split(/\s+/)[0])
      return fail(lineNo, `unknown keyword: ${line.split(/\s+/)[0] || line}`);
    if (DECISION_ONLY.has(kw) && block.kind !== "decision")
      return fail(lineNo, `${kw} outside a decision`);
    if (SECTION_ONLY.has(kw) && block.kind !== "section")
      return fail(lineNo, `${kw} outside a section`);
    if ((kw === "fact" || kw === "at") && block.kind === "none")
      return fail(lineNo, `${kw} outside a decision or section`);
    if (!DECISION_ONLY.has(kw) && !SECTION_ONLY.has(kw) && kw !== "fact" && kw !== "at")
      return fail(lineNo, `unknown keyword: ${kw}`);

    if (kw === "at") {
      const m = AT.exec(rest);
      if (!m) return fail(lineNo, 'at needs a path and an optional "quoted text"');
      const needle = m[2] === undefined ? undefined : unescapeString(m[2]);
      if (needle === null || needle === "") return fail(lineNo, "bad at text");
      anchors.push({
        path: m[1] ?? "",
        ...(needle === undefined ? {} : { needle }),
        ...(block.kind === "decision"
          ? { decision: block.decision.id }
          : block.kind === "section"
            ? { section: block.section.title }
            : {}),
        file,
        line: lineNo,
      });
      return;
    }

    if (kw === "replaces" || kw === "depends") {
      const id = /^D\d+$/.exec(rest)?.[0];
      if (!id) return fail(lineNo, `${kw} needs a decision id`);
      if (kw === "replaces" && block.kind === "decision")
        block.decision.replaces.push({ id, file, line: lineNo });
      if (kw === "depends" && block.kind === "section")
        block.section.depends.push({ id, line: lineNo });
      return;
    }
    if (kw === "require") {
      if (!splitOutsideQuotes(rest, "=>").length || !rest.includes("=>"))
        return fail(lineNo, "require needs =>");
    }
    if (kw === "infer" || kw === "require") {
      const clause = parseClause(rest);
      if (typeof clause === "string") return fail(lineNo, clause);
      const loc: ClauseLoc = { ...clause, file, line: lineNo };
      if (block.kind === "decision") {
        if (kw === "infer") block.decision.infer.push(loc);
        else block.decision.require.push(loc);
      }
      return;
    }
    const atom = parseAtom(rest);
    if (typeof atom === "string") return fail(lineNo, atom);
    const loc = located(atom, file, lineNo);
    if (kw === "forbid" && block.kind === "decision") block.decision.forbid.push(loc);
    if (kw === "fact" && block.kind === "decision")
      block.decision.infer.push({ body: [], head: atom, file, line: lineNo });
    if (kw === "fact" && block.kind === "section") block.section.fact.push(loc);
    if (kw === "given" && block.kind === "section") block.section.given.push(loc);
    if (kw === "conclude" && block.kind === "section") block.section.conclude.push(loc);
  };

  const body: { line: number; text: string }[] = [];
  const commit = () => {
    for (const row of body) statement(row.line, row.text);
    body.length = 0;
  };
  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    const m = raw.match(FENCE);
    if (m) {
      const marker = m[1] ?? "";
      const info = (m[2] ?? "").trim();
      if (!fence.open) {
        if ((info.split(/\s+/)[0] ?? "") === "claim") fence.open = { marker, start: lineNo };
        return;
      }
      if (
        marker[0] === fence.open.marker[0] &&
        marker.length >= fence.open.marker.length &&
        info === ""
      ) {
        commit();
        fence.open = null;
        return;
      }
    }
    if (fence.open) body.push({ line: lineNo, text: raw });
  });
  if (fence.open) fail(fence.open.start, "unclosed claim fence");
  return { theory, anchors, findings };
}

function mergeTheories(parts: Parsed[]): Parsed {
  const theory = emptyTheory();
  const anchors: Anchor[] = [];
  const findings: Finding[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    findings.push(...part.findings);
    for (const d of part.theory.decisions) {
      if (seen.has(d.id))
        findings.push(finding(d.file, d.line, "claim-syntax", `duplicate decision ${d.id}`));
      else {
        seen.add(d.id);
        theory.decisions.push(d);
      }
    }
    theory.sections.push(...part.theory.sections);
    theory.funs.push(...part.theory.funs);
    anchors.push(...part.anchors);
  }
  return { theory, anchors, findings };
}

/** An explicit override takes precedence even when its target is missing. */
export function leanExe(): { exe: string } | { missing: string; configured: boolean } {
  const env = process.env.AGENTDOC_LEAN_EXE;
  if (env !== undefined) {
    if (env && existsSync(env)) return { exe: env };
    return { missing: env || "(empty AGENTDOC_LEAN_EXE)", configured: true };
  }
  const lake = join(import.meta.dirname, "../.lake/build/bin/agentdoc-check");
  if (existsSync(lake)) return { exe: lake };
  const platform = `${process.platform}-${process.arch}`;
  // Local tarballs include the host executable. Registry installs select a native package.
  const local = join(import.meta.dirname, "native", platform, "agentdoc-check");
  if (existsSync(local)) return { exe: local };
  const checker = `@stanfish06/agentdoc-${platform}/agentdoc-check`;
  try {
    return { exe: createRequire(import.meta.url).resolve(checker) };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "MODULE_NOT_FOUND") throw err;
    return { missing: checker, configured: false };
  }
}

export function runLean(
  exe: string,
  input: Theory | { callstack: object },
  file: string,
  line: number,
): Finding[] {
  const stack = "callstack" in input;
  const error = (message: string) => [
    finding(file, line, stack ? "callstack-lean" : "claim-lean", message),
  ];
  const proc = spawnSync(exe, [], {
    input: JSON.stringify(input),
    encoding: "utf8",
    timeout: 60_000,
    killSignal: "SIGKILL",
    maxBuffer: 4 << 20,
  });
  if (proc.status !== 0) {
    const err = (proc.stderr ?? "").trim() || proc.error?.message;
    return error(err || `Lean checker exited ${proc.status}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(proc.stdout);
  } catch {
    return error("Lean checker returned invalid JSON");
  }
  if (!parsed || typeof parsed !== "object" || !("issues" in parsed))
    return error("Lean checker returned no issues array");
  // Older executables may accept unknown input as an empty claim theory.
  if (stack && (!("checked" in parsed) || parsed.checked !== "callstack"))
    return error("Lean checker does not support call stacks");
  const issues = parsed.issues;
  if (!Array.isArray(issues)) return error("Lean checker returned no issues array");
  const out: Finding[] = [];
  for (const item of issues) {
    if (!item || typeof item !== "object") return error("Lean checker returned a bad issue");
    const o = item as Record<string, unknown>;
    if (
      typeof o.file !== "string" ||
      typeof o.line !== "number" ||
      typeof o.rule !== "string" ||
      typeof o.message !== "string"
    )
      return error("Lean checker returned a bad issue");
    out.push(finding(o.file, o.line, o.rule, o.message));
  }
  return out;
}

/**
 * `at` pointers resolve to a file or folder, and a quoted text occurs literally in that file.
 * A replaced decision's pointers are skipped: its code may be gone.
 */
function checkAnchors(repo: Repo, theory: Theory, anchors: Anchor[]): Finding[] {
  const dead = new Set(theory.decisions.flatMap((d) => d.replaces.map((r) => r.id)));
  const out: Finding[] = [];
  for (const a of anchors) {
    if (a.decision && dead.has(a.decision)) continue;
    const r = resolvePath(repo, a.file, a.path);
    if (!r) {
      out.push(finding(a.file, a.line, "claim-at", `path not found: ${a.path}`));
      continue;
    }
    if (a.needle === undefined) continue;
    const abs = join(repo.root, r);
    if (statSync(abs).isDirectory()) {
      out.push(finding(a.file, a.line, "claim-at", `${r} is a folder; quoted text needs a file`));
      continue;
    }
    if (!readFileSync(abs, "utf8").includes(a.needle))
      out.push(finding(a.file, a.line, "claim-at", `text not found in ${r}: "${a.needle}"`));
  }
  return out;
}

/** Structural claim-ref checks, code pointers, then Lean. No fence means no Lean process. */
export function checkClaims(repo: Repo): Finding[] {
  const parts: Parsed[] = [];
  let first: { file: string; line: number } | undefined;
  for (const file of repo.files) {
    if (!file.endsWith(".md")) continue;
    const doc = repo.doc(file);
    const headings = new Set(doc.headings.map((h) => h.text.trim()));
    const parsed = parseClaims(file, doc.lines.join("\n"), headings);
    if (
      !first &&
      (parsed.theory.decisions.length ||
        parsed.theory.sections.length ||
        parsed.theory.funs.length ||
        parsed.anchors.length ||
        parsed.findings.length)
    )
      first = {
        file,
        line:
          parsed.findings[0]?.line ??
          parsed.theory.decisions[0]?.line ??
          parsed.theory.sections[0]?.line ??
          parsed.theory.funs[0]?.line ??
          parsed.anchors[0]?.line ??
          1,
      };
    if (
      parsed.findings.length ||
      parsed.theory.decisions.length ||
      parsed.theory.sections.length ||
      parsed.theory.funs.length ||
      parsed.anchors.length
    )
      parts.push(parsed);
  }
  if (!first) return [];

  const { theory, anchors, findings } = mergeTheories(parts);
  const design = repo.exists(repo.cfg.designDoc) ? repo.doc(repo.cfg.designDoc) : undefined;
  const records = design ? decisionRecords(design) : new Map();
  for (const d of theory.decisions) {
    const id = Number(/^D(\d+)$/.exec(d.id)?.[1]);
    if (!records.has(id))
      findings.push(finding(d.file, d.line, "claim-ref", `${d.id} has no record`));
  }
  findings.push(...checkAnchors(repo, theory, anchors));

  const exe = leanExe();
  if (!("exe" in exe)) {
    // a named path that is gone is a broken setup; no checker at all leaves the fences unchecked
    findings.push(
      exe.configured
        ? finding(first.file, first.line, "claim-lean", `Lean checker not found: ${exe.missing}`)
        : {
            ...finding(
              first.file,
              first.line,
              "claim-unchecked",
              "claim fences are not checked: install with optional dependencies or set AGENTDOC_LEAN_EXE",
            ),
            severity: "warn",
          },
    );
    return findings;
  }
  findings.push(...runLean(exe.exe, theory, first.file, first.line));
  return findings;
}
