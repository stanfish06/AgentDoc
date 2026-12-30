// Render into memory. The caller checks the combined target repository before writing.
import { Schema } from "effect";
import { join } from "node:path";
import { type Atom, parseClaims } from "./claim.ts";
import { collectFlows } from "./flow.ts";
import { type Doc, slug } from "./md.ts";
import { decisionRecords, resolvePath } from "./refs.ts";
import { isMarkdown, type Repo } from "./repo.ts";
import { safeText, type Trait } from "./trait.ts";

type Item = {
  trait: Trait;
  bindings: Record<string, string>;
  decision: string;
  section: string;
  prerequisites?: { decision: string; claim: boolean }[];
};

// A local predicate may be used without a fun declaration, including in a rule body.
function localArities(repo: Repo) {
  const arities = new Map<string, number>();
  const record = (name: string, n: number) =>
    arities.set(name, (arities.get(name) ?? n) === n ? n : -1);
  const atom = (a: Atom) => record(a.pred, a.args.length);
  const theories = repo.files
    .filter(isMarkdown)
    .map((f) => parseClaims(f, repo.doc(f).lines.join("\n"), null).theory);
  const replaced = new Set(
    theories.flatMap((t) => t.decisions.flatMap((d) => d.replaces.map((r) => r.id))),
  );
  for (const t of theories) {
    for (const f of t.funs) record(f.pred, f.key + 1);
    for (const d of t.decisions) {
      if (replaced.has(d.id)) continue;
      for (const c of [...d.infer, ...d.require]) {
        c.body.forEach(atom);
        atom(c.head);
      }
      d.forbid.forEach(atom);
    }
    for (const s of t.sections) [...s.given, ...s.fact, ...s.conclude].forEach(atom);
  }
  return arities;
}

function claims(
  { trait, bindings, decision, section, prerequisites = [] }: Item,
  arities: Map<string, number>,
) {
  const check = trait.check;
  if (check.kind !== "claim") return { design: "", architecture: "" };
  const predicate = (input: string, n: number) => {
    const name = bindings[input]!;
    if (arities.has(name) && arities.get(name) !== n)
      throw new Error(`incompatible predicate arity for ${name}, expected ${n} arguments`);
    arities.set(name, n);
    return name;
  };
  const atom = (a: { predicateInput: string; argsFrom: readonly string[] }) =>
    `${predicate(a.predicateInput, a.argsFrom.length)}(${a.argsFrom.map((k) => bindings[k]).join(", ")})`;
  const fence = (lines: string[]) => "\n\n```claim\n" + lines.join("\n") + "\n```";
  return {
    design: fence([
      ...check.declarations.map(
        (d) =>
          `fun ${predicate(d.predicateInput, d.keys.length + 1)}(${d.keys.join(", ")}) -> ${d.value}`,
      ),
      `decision ${decision}`,
      ...check.infer.map((a) => `  infer ${atom(a)}`),
      ...(check.require ?? []).map(
        (r) => `  require ${r.body.map(atom).join(" and ")} => ${atom(r.head)}`,
      ),
      ...(check.forbid ?? []).map((a) => `  forbid ${atom(a)}`),
    ]),
    architecture: fence([
      `section ${JSON.stringify(section)}`,
      `  depends ${decision}`,
      ...prerequisites.filter((p) => p.claim).map((p) => `  depends ${p.decision}`),
      ...check.conclude.map((a) => `  conclude ${atom(a)}`),
    ]),
  };
}

export function validateBindings(
  repo: Repo,
  { trait, bindings }: Pick<Item, "trait" | "bindings">,
) {
  const architecture = join(repo.cfg.docsDir, "architecture.md");
  const unknown = Object.keys(bindings).find((k) => !Object.hasOwn(trait.inputs, k));
  if (unknown !== undefined) throw new Error(`unknown input ${unknown} for ${trait.id}`);
  const lines: string[] = [];
  let model: string | undefined;
  let flow: string | undefined;
  for (const [name, type] of Object.entries(trait.inputs)) {
    const value = bindings[name];
    if (!Object.hasOwn(bindings, name) || typeof value !== "string" || !value)
      throw new Error(`missing binding for ${trait.id}.${name}`);
    switch (type) {
      case "constant":
        if (!/^[A-Za-z0-9_][A-Za-z0-9_.:-]*$/.test(value) || value.includes("--"))
          throw new Error(`invalid constant for ${name}`);
        break;
      case "predicate":
        if (!/^[A-Za-z_]\w*$/.test(value)) throw new Error(`invalid predicate for ${name}`);
        break;
      case "localReference":
        if (
          !/^[\p{L}\p{N}_./+-]+$/u.test(value) ||
          !repo.files.includes(value) ||
          resolvePath(repo, architecture, value) !== value
        )
          throw new Error(`${name} needs a local file with an unambiguous project-relative path`);
        break;
      case "localModelPair":
        if (model) throw new Error("expected a single model binding");
        model = value;
        break;
      case "localFlowEntries":
        if (flow) throw new Error("expected a single flow binding");
        flow = value;
        break;
    }
    lines.push(`- \`${name}\` = \`${value}\``);
  }
  if (trait.check.kind === "flow" || model || flow) {
    if (!model || flow !== model || !/^(?:[\w-]+\/)*[A-Za-z]\w*$/.test(model))
      throw new Error("bind the model and flow entries to the same local model name");
    const base = join(repo.cfg.docsDir, "models", model);
    if (!repo.files.includes(base + ".tla") || !repo.files.includes(base + ".cfg"))
      throw new Error(`missing local model pair for ${model}`);
    const entries = collectFlows(repo, []).get(model);
    if (!entries?.dispositions.length) throw new Error(`no local flow entries for ${model}`);
  }
  return lines;
}

function indexPosition(doc: Doc, file: string) {
  const head = doc.lines.findIndex((line, i) => !doc.fenced[i] && /^\|\s*ID\s*\|/.test(line));
  if (head < 0 || !/^\|\s*:?-+/.test(doc.lines[head + 1] ?? ""))
    throw new Error(`missing decision index in ${file}`);
  let pos = head + 2;
  while (/^\|\s*D\d+\s*\|/.test(doc.lines[pos] ?? "")) pos++;
  return pos;
}

export function renderAdoption(repo: Repo, items: readonly Item[]): Map<string, string> {
  const result = new Map<string, string>();
  if (!items.length) return result;
  const arch = join(repo.cfg.docsDir, "architecture.md");
  const arities = items.some((i) => i.trait.check.kind === "claim")
    ? localArities(repo)
    : new Map<string, number>();
  const records = items.map((item) => {
    const { trait: t, decision, section } = item;
    if (!/^D[1-9]\d*$/.test(decision) || !Number.isSafeInteger(Number(decision.slice(1))))
      throw new Error(`invalid decision ID ${decision}`);
    if (
      !Schema.is(safeText)(section) ||
      !slug(section) ||
      section.endsWith("#") ||
      t.title.endsWith("#")
    )
      throw new Error("expected plain text headings for section and trait title");
    const inputs = validateBindings(repo, item);
    const { change, expect } = t.counterexample;
    return {
      decision,
      section,
      row: `| ${decision} | ${t.title} | ${change} |`,
      design: [
        `## ${decision}. ${t.title}`,
        `**Context**  ${t.appliesWhen}`,
        `**Decision**  ${t.rule}`,
        `**Trade-off**  ${t.cost}`,
        item.prerequisites?.length
          ? "Requires " + item.prerequisites.map((p) => p.decision).join(", ") + "."
          : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      architecture: [
        `## ${section}`,
        `**${decision}**  ${t.rule}`,
        inputs.join("\n"),
        t.adoption.map((step, i) => `${i + 1}. ${step}`).join("\n"),
        `**Counterexample**  ${change}`,
        `**Expected result**  ${expect}`,
        t.check.kind === "project-test"
          ? "Run the local project test and record its result separately."
          : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      claims: claims(item, arities),
    };
  });
  // Claim fences are read globally. Mirrors share the records but must not repeat the theory.
  for (const kind of ["design", "architecture"] as const) {
    for (const lang of [undefined, ...repo.cfg.langs.slice(1)]) {
      const primary = kind === "design" ? repo.cfg.designDoc : arch;
      const file = lang ? primary.replace(/\.md$/, `.${lang}.md`) : primary;
      if (!repo.files.includes(file) || !isMarkdown(file) || result.has(file))
        throw new Error(`expected a distinct existing document at ${file}`);
      const doc = repo.doc(file);
      const lines = doc.lines.slice();
      const eol = lines[0]?.endsWith("\r") ? "\r\n" : "\n";
      if (kind === "design") {
        const seen = new Set(decisionRecords(doc).keys());
        for (const r of records) {
          const id = Number(r.decision.slice(1));
          if (seen.has(id)) throw new Error(`duplicate decision ${r.decision} in ${file}`);
          seen.add(id);
        }
        lines.splice(indexPosition(doc, file), 0, ...records.map((r) => r.row + eol.slice(0, -1)));
      } else {
        const seen = new Set(doc.headings.map((h) => slug(h.text)));
        for (const r of records) {
          if (seen.has(slug(r.section)))
            throw new Error(`duplicate section "${r.section}" in ${file}`);
          seen.add(slug(r.section));
        }
      }
      const append = records.map((r) => r[kind] + (lang ? "" : r.claims[kind])).join("\n\n");
      result.set(
        file,
        lines.join("\n").replace(/(?:\r?\n)*$/, "") +
          eol +
          eol +
          append.replaceAll("\n", eol) +
          eol,
      );
    }
  }
  return result;
}
