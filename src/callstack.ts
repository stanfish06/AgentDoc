import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Algorithm,
  type Frame,
  type Stack,
  type collectAlgorithms,
  problem,
} from "./algorithm.ts";
import { leanExe, runLean } from "./claim.ts";
import { checkMath } from "./math.ts";
import type { Repo } from "./repo.ts";
import { isSource, type SourceGraph, sourceGraph } from "./source.ts";

function resolveFrame(repo: Repo, graph: SourceGraph, block: Algorithm, frame: Frame) {
  const { path, selector, line } = frame;
  if (!isSource(path)) {
    // Keep literal anchors for other languages, but never infer calls from a text match.
    const lines = readFileSync(join(repo.root, path), "utf8").split("\n");
    const matches = lines.flatMap((text, i) => (text.includes(selector) ? [i + 1] : []));
    if (matches.length === 1) return `${path}:${matches[0]}#${selector}`;
    problem(
      block,
      line,
      "at",
      `expected one line containing "${selector}" in ${path}, found ${matches.length}`,
    );
    return;
  }
  let matches = graph.nodes.get(`${path}#${selector}`) ?? [];
  if (block.kind === "math" && !matches.length && /\s|\(/.test(selector)) {
    // A math anchor can quote a declaration as well as use its exact symbol.
    matches = [...graph.nodes]
      .filter(([key]) => key.startsWith(path + "#"))
      .flatMap(([, nodes]) => nodes)
      .filter(({ signature, nameStart, nameEnd }) => {
        const i = signature.lastIndexOf(selector, nameStart);
        return nameStart >= 0 && i >= 0 && i + selector.length >= nameEnd;
      });
  }
  if (matches.length === 1) return matches[0]!.id;
  problem(
    block,
    line,
    "at",
    `expected one declaration for "${selector}" in ${path}, found ${matches.length}`,
  );
}

function checkStack(stack: Stack, ids: Map<Frame, string>, graph: SourceGraph) {
  const entry = ids.get(stack.frames[0]!)!;
  const file = stack.file;
  const calls = stack.frames.slice(1).map((frame) => ({
    file,
    line: frame.line,
    from: ids.get(stack.frames[frame.parent!]!)!,
    to: ids.get(frame)!,
  }));
  const resolve = (name: string, line: number) => {
    const matches = new Set(
      stack.frames
        .filter((f) => f.selector === name || `${f.path}#${f.selector}` === name)
        .map((f) => ids.get(f)),
    );
    if (matches.size !== 1)
      problem(stack, line, "ref", `expected one frame named ${name}, found ${matches.size}`);
    return [...matches][0];
  };
  const constraints = stack.constraints.map(({ kind, line, from, to, via }) => {
    const src = resolve(from, line);
    const dst = resolve(to, line);
    const mid = via && resolve(via, line);
    if (mid && (mid === src || mid === dst))
      problem(stack, line, "ref", "via must name an intermediate frame");
    return { kind, file, line, from: src, to: dst, via: mid };
  });
  if (stack.findings.length) return;
  if (stack.frames.some((f) => !isSource(f.path))) {
    problem(stack, stack.line, "unchecked", "only JS and TS call edges can be verified", "warn");
    return;
  }
  const checker = leanExe();
  if (!("exe" in checker)) {
    problem(
      stack,
      stack.line,
      checker.configured ? "lean" : "unchecked",
      `Lean checker not found: ${checker.missing}`,
      checker.configured ? "error" : "warn",
    );
    return;
  }
  // Include undocumented edges so that a bypass through an omitted helper is visible to Lean.
  const callstack = { entry, edges: graph.edges, calls, constraints };
  stack.findings.push(...runLean(checker.exe, { callstack }, file, stack.line));
}

function result(block: Algorithm) {
  const { name, file, line, findings } = block;
  let status = findings.length ? "failed" : "passed";
  if (findings.some((f) => f.rule.endsWith("-unchecked"))) status = "unchecked";
  return { file, line, name, status };
}

export function checkAlgorithms(
  repo: Repo,
  algorithms: ReturnType<typeof collectAlgorithms>,
  math: boolean,
) {
  const { stacks, proofs, links } = algorithms;
  const blocks = [...stacks, ...proofs];
  const files = blocks
    .filter((b) => !b.findings.length)
    .flatMap((b) => b.frames.map((f) => f.path));
  const shared = sourceGraph(repo, files);
  const ids = new Map<Frame, string>();
  for (const block of blocks) {
    if (block.findings.length) continue;
    // Isolate a parse failure to the blocks whose source or imports contain it.
    const graph = shared.errors.length
      ? sourceGraph(
          repo,
          block.frames.map((f) => f.path),
        )
      : shared;
    if (graph.errors.length) {
      const error = graph.errors[0]!;
      problem(block, block.line, "source", `${error.file}:${error.line}: ${error.message}`);
      continue;
    }
    for (const frame of block.frames) {
      const id = resolveFrame(repo, graph, block, frame);
      if (id) ids.set(frame, id);
    }
    if (block.findings.length) continue;
    if (block.kind === "callstack") {
      checkStack(block, ids, graph);
      continue;
    }
    const stack = links.get(block);
    if (stack) {
      if (stack.findings.some((f) => f.severity === "error")) {
        problem(block, block.stack!.line, "ref", `invalid call stack: ${stack.name}`);
        continue;
      }
      const anchor = block.frames[0]!;
      if (ids.get(anchor) !== ids.get(stack.frames[0]!)) {
        problem(block, anchor.line, "entry", `anchor must point to the entry of ${stack.name}`);
        continue;
      }
    }
    checkMath(repo, block, math);
  }
  return {
    findings: blocks.flatMap((b) => b.findings),
    callstacks: stacks.map(result),
    proofs: proofs.map(result),
  };
}
