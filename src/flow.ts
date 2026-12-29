import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Finding } from "./check.ts";
import { resolvePath } from "./refs.ts";
import { isMarkdown, type Repo } from "./repo.ts";

type Disposition = { predicate: string; file: string; line: number } & (
  | { kind: "handled"; path: string }
  | { kind: "skipped"; reason: string }
);
type Flow = { file: string; line: number; predicates: Set<string>; dispositions: Disposition[] };

// Only validated names, never arbitrary Markdown expressions, enter the TLC wrapper.
export function collectFlows(repo: Repo, findings: Finding[]): Map<string, Flow> {
  const flows = new Map<string, Flow>();
  for (const file of repo.files.filter(isMarkdown)) {
    const error = (line: number, message: string) =>
      findings.push({
        file,
        line,
        message,
        rule: "flow-doc",
        severity: "error",
      });
    for (const block of repo.doc(file).flows) {
      if (!block.closed) error(block.line, "unclosed flow fence");
      const [head, ...rows] = block.rows;
      const model = /^model\s+((?:[a-zA-Z0-9_-]+\/)*[a-zA-Z][a-zA-Z0-9_]*)$/.exec(
        head?.text ?? "",
      )?.[1];
      if (!model) {
        error(block.line, "start the flow fence with model <Name>");
        continue;
      }
      const flow: Flow = flows.get(model) ?? {
        file,
        line: block.line,
        predicates: new Set(),
        dispositions: [],
      };
      flows.set(model, flow);
      for (const { text, line } of rows) {
        const row = /^(handled|skipped|pending)\s+([a-zA-Z][a-zA-Z0-9_]*)(?:\s+(.+))?$/.exec(text);
        if (!row) {
          error(line, 'expected handled <Predicate> at <file> or skipped <Predicate> "reason"');
          continue;
        }
        const predicate = row[2]!;
        if (["TRUE", "FALSE", "BOOLEAN", "AgentDocCovered"].includes(predicate)) {
          error(line, `expected a named model predicate, got ${predicate}`);
          continue;
        }
        if (flow.predicates.has(predicate)) {
          error(line, `duplicate disposition for ${model}.${predicate}`);
          continue;
        }
        const evidence = row[3] ?? "";
        if (row[1] === "pending") {
          error(line, `${predicate} needs a handler or skip reason`);
          continue;
        }
        if (row[1] === "skipped") {
          const reason = /^"(.+)"$/.exec(evidence)?.[1]?.trim();
          if (!reason) {
            error(line, `${predicate} needs a quoted skip reason`);
            continue;
          }
          flow.dispositions.push({ kind: "skipped", predicate, reason, file, line });
        } else {
          const anchor = /^at\s+(\S+)(?:\s+"(.+)")?$/.exec(evidence);
          const path = anchor && resolvePath(repo, file, anchor[1]!);
          if (!path || isMarkdown(path) || !repo.files.includes(path)) {
            error(line, `${predicate} needs an existing handler file: ${evidence}`);
            continue;
          }
          if (anchor?.[2] && !readFileSync(join(repo.root, path), "utf8").includes(anchor[2])) {
            error(line, `${predicate} handler text not found in ${path}: ${anchor[2]}`);
            continue;
          }
          flow.dispositions.push({ kind: "handled", predicate, path, file, line });
        }
        flow.predicates.add(predicate);
      }
    }
  }
  return flows;
}
