import type { Finding } from "./check.ts";
import type { Fence, Span } from "./md.ts";
import { anchorState, decisionRecords, type DocCite, resolvePath, splitFragment } from "./refs.ts";
import { isHtmlDoc, isMarkdown, type Repo } from "./repo.ts";

export type Frame = { path: string; selector: string; line: number; parent?: number };
type Constraint = {
  kind: "require" | "forbid";
  from: string;
  to: string;
  via?: string;
  line: number;
};
type Block = {
  file: string;
  line: number;
  name: string;
  frames: Frame[];
  findings: Finding[];
};
export type Stack = Block & { kind: "callstack"; constraints: Constraint[] };
export type Proof = Block & { kind: "math"; stack?: Span; code: Span[] };
export type Algorithm = Stack | Proof;

export function problem(
  block: Algorithm,
  line: number,
  rule: string,
  message: string,
  severity: Finding["severity"] = "error",
) {
  block.findings.push({ file: block.file, line, rule: block.kind + "-" + rule, message, severity });
}

const NAME = /^[A-Za-z_][\w.-]*$/;
const ANCHOR = /^(at|entry|call)\s+(\S+)\s+"([^"]+)"$/;
const CONSTRAINT = /^(require|forbid)\s+(\S+)\s+->\s+(\S+)(?:\s+via\s+(\S+))?$/;

// Both check and map need the anchors. Only check resolves symbols and runs the provers.
export function collectAlgorithms(repo: Repo) {
  const stacks: Stack[] = [];
  const proofs: Proof[] = [];
  const cites: DocCite[] = [];
  const files = new Set(repo.files);
  const design = repo.cfg.designDoc;
  const records = files.has(design) ? decisionRecords(repo.doc(design)) : new Map();
  function parse(file: string, fence: Fence, kind: Algorithm["kind"]) {
    const rows = fence.rows;
    const first = rows.findIndex((r) => r.text.trim());
    const header = rows[first]?.text.trim().split(/\s+/) ?? [];
    const label = kind === "math" ? "algorithm" : "stack";
    const base: Block = { file, line: fence.line, name: header[1] ?? "", frames: [], findings: [] };
    const block: Algorithm =
      kind === "math" ? { ...base, kind, code: [] } : { ...base, kind, constraints: [] };
    if (block.kind === "math") proofs.push(block);
    else stacks.push(block);
    const syntax = (line: number, message: string) => problem(block, line, "syntax", message);
    if (!fence.closed) syntax(fence.line, `unclosed ${kind} fence`);
    if (header.length !== 2 || header[0] !== label || !NAME.test(base.name)) {
      syntax(rows[first]?.line ?? fence.line, `start the ${kind} fence with ${label} <Name>`);
      return;
    }
    let architecture = false;
    let entryIndent = -1;
    const parents: number[] = [];
    for (let i = first + 1; i < rows.length; i++) {
      const row = rows[i]!;
      const { line } = row;
      const text = row.text.trim();
      if (!text) continue;
      if (/^depends\b/.test(text)) {
        const id = /^depends\s+D(\d+)$/.exec(text)?.[1];
        if (!id || !records.has(Number(id)))
          problem(block, line, "ref", `expected an existing decision in ${design}: ${text}`);
        else cites.push({ from: file, target: design, line });
        continue;
      }
      if (block.kind === "math") {
        if (/^callstack\b/.test(text)) {
          const name = text.slice("callstack".length).trim();
          if (block.stack || !NAME.test(name)) syntax(line, "expected one callstack <Name>");
          else block.stack = { text: name, line };
          continue;
        }
        if (!/^at\b/.test(text)) {
          // Preserve tactic layout and blank lines while removing Markdown indentation.
          const code = rows.slice(i);
          const indent = code.reduce((n, r) => {
            const start = r.text.search(/\S/);
            return start < 0 ? n : Math.min(n, start);
          }, row.text.length);
          block.code = code.map((r) => ({ line: r.line, text: r.text.slice(indent) }));
          break;
        }
      } else {
        if (/^architecture\b/.test(text)) {
          if (architecture) syntax(line, "duplicate architecture link");
          architecture = true;
          const [path, ref] = splitFragment(text.slice("architecture".length).trim());
          const target = path && resolvePath(repo, file, path);
          if (
            !target ||
            !files.has(target) ||
            !isMarkdown(target) ||
            !ref ||
            anchorState(repo, target, ref) !== "ok"
          )
            problem(block, line, "ref", `expected a Markdown section: ${text}`);
          else cites.push({ from: file, target, ref, line });
          continue;
        }
        const constraint = CONSTRAINT.exec(text);
        if (constraint) {
          const [, op, from, to, via] = constraint;
          if (op === "forbid" && via) syntax(line, "only require accepts via");
          else
            block.constraints.push({
              kind: op === "require" ? "require" : "forbid",
              from: from!,
              to: to!,
              via,
              line,
            });
          continue;
        }
      }

      const match = ANCHOR.exec(text);
      if (!match || !match[3]!.trim() || (match[1] === "at") !== (kind === "math")) {
        syntax(
          line,
          kind === "math"
            ? 'expected at <file> "declaration"'
            : 'expected entry or call <file> "symbol", or a path constraint',
        );
        continue;
      }
      const [, op, raw, selector] = match;
      const path = resolvePath(repo, file, raw!);
      if (!path || !files.has(path) || isMarkdown(path) || isHtmlDoc(repo, path))
        problem(block, line, "at", `expected a source file in the project: ${raw}`);
      const frame: Frame = { path: path ?? raw!, selector: selector!, line };
      if (op === "call") {
        const indent = row.text.search(/\S/);
        const depth = (indent - entryIndent) / 2;
        if (
          entryIndent < 0 ||
          depth < 1 ||
          parents[depth - 1] === undefined ||
          /^\s*\t/.test(row.text)
        ) {
          syntax(line, "indent each call two spaces below its caller");
          continue;
        }
        frame.parent = parents[depth - 1];
        parents.length = depth;
      } else {
        if (block.frames.length) {
          syntax(line, `expected a single ${op} anchor`);
          continue;
        }
        entryIndent = row.text.search(/\S/);
      }
      parents.push(block.frames.length);
      block.frames.push(frame);
    }
    if (block.kind === "math") {
      if (!block.frames.length) syntax(block.line, 'missing at <file> "declaration"');
      if (!block.code.length) syntax(block.line, "missing Lean proof");
    } else {
      if (!architecture) syntax(block.line, "missing architecture <doc>#<heading>");
      if (!block.frames.length) syntax(block.line, 'missing entry <file> "symbol"');
      else if (block.frames.length === 1) syntax(block.line, "expected a call below the entry");
    }
  }

  for (const file of repo.files.filter(isMarkdown)) {
    const doc = repo.doc(file);
    for (const fence of doc.callstacks) parse(file, fence, "callstack");
    for (const fence of doc.math) parse(file, fence, "math");
  }
  const named = Map.groupBy(stacks, (s) => s.name);
  for (const group of [named, Map.groupBy(proofs, (p) => p.name)]) {
    for (const [name, blocks] of group) {
      if (name && blocks.length > 1)
        for (const block of blocks)
          problem(block, block.line, "syntax", `duplicate ${block.kind} name: ${name}`);
    }
  }
  const links = new Map<Proof, Stack>();
  for (const proof of proofs) {
    if (!proof.stack) continue;
    const { text, line } = proof.stack;
    const candidates = named.get(text);
    if (candidates?.length !== 1)
      problem(proof, line, "ref", `expected one call stack named ${text}`);
    else {
      const stack = candidates[0]!;
      links.set(proof, stack);
      cites.push({ from: proof.file, target: stack.file, line });
    }
  }
  return { stacks, proofs, cites, links };
}
