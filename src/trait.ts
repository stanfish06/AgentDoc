import * as S from "effect/Schema";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import type { Finding } from "./check.ts";
import { decisionRecords } from "./refs.ts";
import { isMarkdown, type Repo } from "./repo.ts";

const strict = { onExcessProperty: "error" } as const;
const positive = S.Int.check(S.isGreaterThan(0));
const id = S.String.check(S.isPattern(/^[a-z][a-z0-9]*(?:[./_-][a-z0-9]+)*$/u));
const name = S.String.check(S.isPattern(/^(?!(?:constructor|prototype)$)[A-Za-z][A-Za-z0-9_]*$/u));
const sourceName = S.String.check(S.isPattern(/^[\w.@+-]+(?:\/[\w.@+-]+)*$/u));

const plainLine = S.isPattern(
  // oxlint-disable-next-line no-control-regex -- Reject terminal controls and bidirectional overrides.
  /^[^\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\x60<>\\[\]|]+$/u,
  { expected: "single-line plain text" },
);
const noDirectives = S.isPattern(/^(?!.*(?:agentdoc-ignore|TODO\(fill\)))/u, {
  expected: "text without AgentDoc directives or placeholders",
});

// Imported prose enters local Markdown. Keep live links, decisions, fences and rule
// suppressions out of it. Decision pointers belong in structured evidence.
export const safeText = S.String.check(
  plainLine,
  noDirectives,
  S.isTrimmed(),
  S.isPattern(/^(?!#|[*+-]\s|\d+[.)]\s|[-=*_]{3,}$)(?!.*~~~)/u, {
    expected: "plain text without Markdown blocks",
  }),
  S.isPattern(/^(?!.*(?:\b[Dd]\d+\b|[Hh][Tt][Tt][Pp][Ss]?:\/\/|[Ww]{3}\.))/u, {
    expected: "plain text without decision references or URLs",
  }),
);
const evidence = S.Struct({
  path: S.String.check(
    plainLine,
    noDirectives,
    S.isPattern(/^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[^/:]+(?:\/[^/:]+)*$/u, {
      expected: "project-relative file path",
    }),
  ),
  line: S.optionalKey(positive),
  decision: S.optionalKey(S.String.check(S.isPattern(/^D[0-9]{1,15}$/u))),
  section: S.optionalKey(safeText),
});
const atom = S.Struct({ predicateInput: name, argsFrom: S.Array(name) });
const claim = S.Struct({
  kind: S.Literal("claim"),
  declarations: S.Array(S.Struct({ predicateInput: name, keys: S.Array(name), value: name })),
  infer: S.Array(atom),
  conclude: S.Array(atom),
  forbid: S.optionalKey(S.Array(atom)),
  require: S.optionalKey(
    S.Array(S.Struct({ body: S.Array(atom).check(S.isMinLength(1)), head: atom })),
  ),
});
const fields = {
  id,
  version: positive,
  title: safeText,
  appliesWhen: safeText,
  rule: safeText,
  cost: safeText,
  inputs: S.Record(
    name,
    S.Literals(["constant", "predicate", "localReference", "localModelPair", "localFlowEntries"]),
  ),
  requires: S.Array(id).check(S.isUnique()),
  adoption: S.Array(safeText).check(S.isMinLength(1)),
  check: S.Union([
    claim,
    S.Struct({ kind: S.Literal("flow") }),
    S.Struct({ kind: S.Literal("project-test") }),
    S.Struct({ kind: S.Literal("documentation") }),
  ]),
  counterexample: S.Struct({ change: safeText, expect: safeText }),
};
const authoredTrait = S.Struct({ ...fields, evidence: S.optionalKey(S.Array(evidence)) });
const portableTrait = S.Struct({ ...fields, evidence: S.Array(evidence).check(S.isMinLength(1)) });
const catalog = S.Struct({
  schemaVersion: S.Literal(1),
  source: S.Struct({ repository: sourceName, revision: sourceName }),
  traits: S.Array(portableTrait),
});
export type Trait = typeof portableTrait.Type;
export type Catalog = typeof catalog.Type;

export function catalogSchema(): unknown {
  const { schema, definitions } = S.toJsonSchemaDocument(catalog, strict);
  return { $schema: "https://json-schema.org/draft/2020-12/schema", ...schema, $defs: definitions };
}

function validateInputs({ id, check, inputs }: Trait) {
  const types = Object.values(inputs);
  if (check.kind === "flow") {
    for (const kind of ["localModelPair", "localFlowEntries"] as const) {
      if (types.filter((t) => t === kind).length !== 1)
        throw new Error(id + ": flow needs one " + kind + " input");
    }
  } else if (types.includes("localModelPair") || types.includes("localFlowEntries"))
    throw new Error(id + ": model and flow inputs require a flow check");
  if (check.kind === "project-test" && !types.includes("localReference"))
    throw new Error(id + ": project-test needs a localReference input");
  if (check.kind !== "claim") return;
  const arities = new Map<string, number>();
  const use = (predicate: string, args: readonly string[]) => {
    if (inputs[predicate] !== "predicate")
      throw new Error(id + ": expected predicate input " + predicate);
    for (const arg of args) {
      if (inputs[arg] !== "constant") throw new Error(id + ": expected constant input " + arg);
    }
    if (arities.has(predicate) && arities.get(predicate) !== args.length)
      throw new Error(id + ": inconsistent arity for " + predicate);
    arities.set(predicate, args.length);
  };
  for (const d of check.declarations) {
    if (arities.has(d.predicateInput))
      throw new Error(id + ": duplicate declaration for " + d.predicateInput);
    use(d.predicateInput, [...d.keys, d.value]);
  }
  for (const a of [...check.infer, ...check.conclude, ...(check.forbid ?? [])])
    use(a.predicateInput, a.argsFrom);
  for (const rule of check.require ?? []) {
    for (const a of [...rule.body, rule.head]) use(a.predicateInput, a.argsFrom);
  }
  if (!arities.size) throw new Error(id + ": empty claim check");
}

export function decodeCatalog(value: unknown): Catalog {
  const result = S.decodeUnknownSync(catalog, strict)(value);
  for (const t of result.traits) validateInputs(t);
  selectTraits(result.traits, []);
  return result;
}

class DependencyError extends Error {
  constructor(
    readonly trait: Trait,
    message: string,
  ) {
    super(message);
  }
}

// Visit prerequisites before users. The explicit stack keeps deep catalogs off
// the JS call stack and preserves the order of the requested IDs and requires.
export function selectTraits(traits: readonly Trait[], ids: readonly string[]): Trait[] {
  const byId = new Map<string, Trait>();
  for (const t of traits) {
    if (byId.has(t.id)) throw new DependencyError(t, "duplicate trait " + t.id);
    byId.set(t.id, t);
  }
  const result: Trait[] = [];
  const done = new Set<string>();
  const active = new Set<string>();
  const stack = (ids.length ? [...ids] : [...byId.keys()]).reverse();
  while (stack.length) {
    const key = stack[stack.length - 1]!;
    if (done.has(key)) {
      stack.pop();
      continue;
    }
    const trait = byId.get(key);
    if (!trait) throw new Error("unknown trait " + key);
    if (active.has(key)) {
      stack.pop();
      active.delete(key);
      done.add(key);
      result.push(trait);
      continue;
    }
    active.add(key);
    for (const dep of [...trait.requires].reverse()) {
      if (!byId.has(dep)) throw new DependencyError(trait, key + " requires missing trait " + dep);
      if (active.has(dep))
        throw new DependencyError(
          trait,
          "trait dependency cycle: " + [...active, dep].join(" -> "),
        );
      if (!done.has(dep)) stack.push(dep);
    }
  }
  return result;
}

function validateEvidence(repo: Repo, ref: Trait["evidence"][number]) {
  // Explicit evidence can point into skipped test fixtures. Never follow a
  // symlink at any component, even when the final path appears to be a file.
  let path = repo.root;
  const parts = ref.path.split("/");
  for (const [i, part] of parts.entries()) {
    path = join(path, part);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!(i === parts.length - 1 ? stat?.isFile() : stat?.isDirectory()))
      throw new Error("invalid evidence path: " + ref.path);
  }
  if (ref.line === undefined && !ref.decision && !ref.section) return;
  const doc = repo.doc(ref.path);
  if (ref.line !== undefined && ref.line > doc.lines.length - Number(doc.lines.at(-1) === ""))
    throw new Error("no evidence line " + ref.line + " in " + ref.path);
  if (ref.decision && !decisionRecords(doc).has(Number(ref.decision.slice(1))))
    throw new Error("no decision " + ref.decision + " in " + ref.path);
  if (ref.section && !doc.headings.some((h) => h.text === ref.section))
    throw new Error("no section " + ref.section + " in " + ref.path);
}

export function collectTraits(repo: Repo, findings: Finding[]): Trait[] {
  const traits: Trait[] = [];
  const report = (file: string, line: number, error: unknown) =>
    findings.push({
      file,
      line,
      rule: "trait-doc",
      severity: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  for (const file of repo.files.filter(isMarkdown)) {
    for (const block of repo.doc(file).traits) {
      try {
        if (!block.closed) throw new Error("unclosed trait fence");
        const raw: unknown = JSON.parse(block.rows.map((r) => r.text).join("\n"));
        const parsed = S.decodeUnknownSync(authoredTrait, strict)(raw);
        const origin = S.decodeUnknownSync(evidence, strict)({ path: file, line: block.line });
        const t = { ...parsed, evidence: [origin, ...(parsed.evidence ?? [])] };
        validateInputs(t);
        for (const ref of t.evidence) validateEvidence(repo, ref);
        traits.push(t);
      } catch (e) {
        report(file, block.line, e);
      }
    }
  }
  try {
    return selectTraits(traits, []);
  } catch (e) {
    if (!(e instanceof DependencyError)) throw e;
    const ref = e.trait.evidence[0]!;
    report(ref.path, ref.line!, e);
    return [];
  }
}
