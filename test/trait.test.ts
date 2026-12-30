import { expect, test } from "bun:test";
import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Finding } from "../src/check.ts";
import { openRepo } from "../src/repo.ts";
import {
  catalogSchema,
  collectTraits,
  decodeCatalog,
  selectTraits,
  type Trait,
} from "../src/trait.ts";
import { copyTree, FIXTURE } from "./helpers.ts";

const base: Trait = {
  id: "storage/owner",
  version: 1,
  title: "Identify a write owner",
  appliesWhen: "Clients share a mutable store.",
  rule: "Record one owner per store.",
  cost: "Changes need owner review.",
  inputs: {},
  requires: [],
  adoption: ["Document the service that validates writes."],
  check: { kind: "documentation" },
  counterexample: {
    change: "Add a store without an owner.",
    expect: "Missing owner reported during review.",
  },
  evidence: [{ path: "docs/design.md", decision: "D1", line: 9 }],
};
const catalog = (traits: unknown[]) => ({
  schemaVersion: 1,
  source: { repository: "team/store", revision: "working-tree" },
  traits,
});
const fence = (obj: unknown) => "~~~trait\n" + JSON.stringify(obj, null, 2) + "\n~~~";
const atom = { predicateInput: "writer", argsFrom: ["resource", "owner"] };
const claim: Trait = {
  ...base,
  inputs: { writer: "predicate", resource: "constant", owner: "constant" },
  check: {
    kind: "claim",
    declarations: [{ predicateInput: "writer", keys: ["resource"], value: "owner" }],
    infer: [atom],
    conclude: [atom],
    require: [{ body: [atom], head: atom }],
    forbid: [{ predicateInput: "writer", argsFrom: ["owner", "resource"] }],
  },
};

test("trait fences add source evidence, skip quoted examples and preserve prerequisites", () => {
  const root = copyTree(FIXTURE);
  const ref = { path: "docs/architecture.md", section: "Storage" };
  const example = {
    ...base,
    id: "storage/test",
    requires: [base.id],
    inputs: { suite: "localReference" },
    check: { kind: "project-test" },
    evidence: [ref],
  };
  const source = [
    "# Rules",
    fence(example),
    "~~~~text",
    fence(example),
    "~~~~",
    fence({ ...claim, evidence: undefined }),
  ].join("\n");
  writeFileSync(join(root, "rules.md"), source);
  const findings: Finding[] = [];
  const traits = collectTraits(openRepo(root), findings);
  expect(findings).toEqual([]);
  expect(traits.map((t) => t.id)).toEqual([base.id, example.id]);
  expect(traits[0]!.evidence).toEqual([
    { path: "rules.md", line: source.split("\n").lastIndexOf("~~~trait") + 1 },
  ]);
  expect(traits[1]!.evidence).toEqual([{ path: "rules.md", line: 2 }, ref]);
  expect(decodeCatalog(catalog(traits)).traits).toEqual(traits);
});

test("source evidence must identify an existing local file, line, decision or section", () => {
  const root = copyTree(FIXTURE);
  symlinkSync("docs", join(root, "alias"));
  const bad = [
    { path: "absent.md" },
    { path: "alias/design.md" },
    { path: "docs" },
    { path: "docs/design.md", line: 900 },
    { path: "docs/design.md", decision: "D7" },
    { path: "docs/architecture.md", section: "Missing" },
  ];
  writeFileSync(
    join(root, "rules.md"),
    bad.map((ref) => fence({ ...base, evidence: [ref] })).join("\n") + "\n~~~trait\n{}\n",
  );
  const findings: Finding[] = [];
  expect(collectTraits(openRepo(root), findings)).toEqual([]);
  expect(findings).toHaveLength(bad.length + 1);
  expect(findings.every((f) => f.file === "rules.md" && f.rule === "trait-doc" && f.line > 0)).toBe(
    true,
  );
  expect(findings.at(-1)?.message).toContain("unclosed trait");
});

test("select only requested traits and their transitive dependencies once, in order", () => {
  const trait = (id: string, ...requires: string[]) => ({ ...base, id, requires });
  const all = [
    trait("server", "read", "write"),
    trait("read", "common"),
    trait("write", "common"),
    trait("common"),
    trait("other"),
  ];
  expect(selectTraits(all, ["server", "write"]).map((t) => t.id)).toEqual([
    "common",
    "read",
    "write",
    "server",
  ]);
  expect(selectTraits(all, [])).toHaveLength(5);
  expect(() => selectTraits(all, ["missing"])).toThrow("unknown trait");
  expect(() => decodeCatalog(catalog([base, base]))).toThrow("duplicate trait");
  expect(() => decodeCatalog(catalog([trait("one", "two")]))).toThrow("missing trait");
  expect(() => decodeCatalog(catalog([trait("one", "two"), trait("two", "one")]))).toThrow("cycle");
});

test("claim operations check every argument, predicate, and declaration arity", () => {
  const decode = (check: object) =>
    decodeCatalog(catalog([{ ...claim, check: { ...claim.check, ...check } }]));
  expect(decodeCatalog(catalog([claim])).traits).toEqual([claim]);
  expect(() => decode({ infer: [{ ...atom, predicateInput: "owner" }] })).toThrow(
    "predicate input",
  );
  expect(() => decode({ forbid: [{ ...atom, argsFrom: ["resource", "missing"] }] })).toThrow(
    "constant input",
  );
  expect(() => decode({ conclude: [{ ...atom, argsFrom: ["owner"] }] })).toThrow("arity");
  expect(() => decode({ infer: [{ ...atom, argsFrom: "resource" }] })).toThrow();
  expect(() => decode({ infer: [{ ...atom, run: "anything" }] })).toThrow();
  expect(() => decode({ require: [{ body: [], head: atom }] })).toThrow();
  expect(() =>
    decode({ require: [{ body: [atom], head: { ...atom, argsFrom: ["resource", "writer"] } }] }),
  ).toThrow("constant input");
});

test("a flow binds one model pair and one set of local entries", () => {
  const inputs = { model: "localModelPair", states: "localFlowEntries" } as const;
  const flow: Trait = { ...base, check: { kind: "flow" }, inputs };
  expect(decodeCatalog(catalog([flow])).traits).toEqual([flow]);
  expect(() => decodeCatalog(catalog([{ ...flow, inputs: { model: "localModelPair" } }]))).toThrow(
    "localFlowEntries",
  );
  expect(() => decodeCatalog(catalog([{ ...base, inputs }]))).toThrow("flow check");
  expect(() => decodeCatalog(catalog([{ ...base, check: { kind: "project-test" } }]))).toThrow(
    "localReference",
  );
});

test("portable catalogs reject extra fields, active Markdown and invalid references", () => {
  const bad: object[] = [
    { version: 0 },
    { version: "1" },
    { id: "../escape" },
    { requires: ["cli", "cli"] },
    { evidence: [] },
    { run: "anything" },
    { check: { kind: "documentation", infer: [atom] } },
    { check: { kind: "command" } },
    { check: { kind: "project-test", run: "anything" }, inputs: { x: "localReference" } },
    { inputs: { constructor: "constant" } },
    { inputs: { entry: "script" } },
    ...["../foo.md", "a/../../foo.md", "/tmp/a", "a\\b", ".", "folder/", "TODO(fill).md"].map(
      (path) => ({
        evidence: [{ path }],
      }),
    ),
    ...[
      "\n# New",
      "## Inject",
      "x\u001b[0m",
      "x\u0000",
      "[click](file)",
      "<script>",
      "~~~",
      "D1 to D9000000000",
      "agentdoc-ignore check",
      "Missing TODO(fill) content",
      "a|b",
    ].map((rule) => ({ rule })),
  ];
  for (const patch of bad) expect(() => decodeCatalog(catalog([{ ...base, ...patch }]))).toThrow();
  expect(() => decodeCatalog({ ...catalog([]), schemaVersion: 2 })).toThrow();
  expect(() => decodeCatalog({ ...catalog([]), command: "run" })).toThrow();
});

test("JSON Schema closes catalog, trait and each distinct check variant", () => {
  const variant = (kind: string, ...required: string[]) => ({
    properties: { kind: { enum: [kind] } },
    required: ["kind", ...required],
    additionalProperties: false,
  });
  const check = {
    anyOf: [
      variant("claim", "declarations", "infer", "conclude"),
      variant("flow"),
      variant("project-test"),
      variant("documentation"),
    ],
  };
  expect(catalogSchema()).toMatchObject({
    $schema: "https://json-schema.org/draft/2020-12/schema",
    additionalProperties: false,
    properties: { traits: { items: { additionalProperties: false, properties: { check } } } },
  });
});
