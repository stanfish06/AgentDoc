import { expect, test } from "bun:test";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderAdoption } from "../src/adoption.ts";
import { parseClaims } from "../src/claim.ts";
import { parseDoc } from "../src/md.ts";
import { decisionRows } from "../src/refs.ts";
import { openRepo } from "../src/repo.ts";
import type { Trait } from "../src/trait.ts";
import { copyTree, errors, FIXTURE, run } from "./helpers.ts";

const owner = { predicateInput: "owns", argsFrom: ["asset", "service"] };
const approved = { predicateInput: "allowed", argsFrom: ["service"] };
const ownership: Trait = {
  id: "data/owner",
  version: 1,
  title: "Assign a write owner",
  appliesWhen: "Two clients share a data set.",
  rule: "Only the owner may write.",
  cost: "Bulk updates must go through the same owner.",
  inputs: { asset: "constant", service: "constant", owns: "predicate", allowed: "predicate" },
  requires: [],
  adoption: ["Identify all writes.", "Restrict write access."],
  check: {
    kind: "claim",
    declarations: [{ predicateInput: "owns", keys: ["asset"], value: "service" }],
    infer: [owner, approved],
    conclude: [owner],
    require: [{ body: [owner], head: approved }],
    forbid: [{ predicateInput: "allowed", argsFrom: ["asset"] }],
  },
  counterexample: { change: "Assign a second owner.", expect: "conflict" },
  evidence: [{ path: "donor/architecture.md", section: "Data" }],
};
const item = {
  trait: ownership,
  decision: "D4",
  section: "Booking ownership",
  bindings: { asset: "booking", service: "api", owns: "writer", allowed: "authorized" },
};

test("adoption preserves decisions and mirrors while adding the live theory once", () => {
  const dir = copyTree(FIXTURE);
  const repo = openRepo(dir);
  const rendered = renderAdoption(repo, [item]);
  expect(rendered.size).toBe(4);
  for (const [file, text] of rendered) {
    expect(text).not.toContain("donor/");
    if (file.includes("design.")) {
      const rows = decisionRows(parseDoc(text));
      expect(rows.map((r) => r.id)).toEqual([1, 2, 3, 4]);
      expect(rows.slice(0, 3)).toEqual(decisionRows(repo.doc(file)));
    } else expect(text).toContain("## Booking ownership");
    if (file.endsWith(".zh.md")) expect(text).not.toContain("```claim");
    writeFileSync(join(dir, file), text);
  }
  const { theory } = parseClaims("docs/design.md", rendered.get("docs/design.md")!, null);
  expect(theory.funs[0]).toMatchObject({ pred: "writer", key: 1 });
  expect(theory.decisions[0]?.require[0]?.head.pred).toBe("authorized");
  expect(theory.decisions[0]?.forbid[0]?.args).toEqual([{ c: "booking" }]);
  expect(errors(run(dir))).toEqual([]);
  appendFileSync(
    join(dir, "docs/architecture.md"),
    '\n```claim\nsection "Storage"\n  fact writer(booking, importer)\n```\n',
  );
  expect(errors(run(dir)).map((f) => f.rule)).toEqual(["conflict"]);
});

test("reject local name collisions and unsafe substitutions", () => {
  const repo = openRepo(FIXTURE);
  for (const change of [
    { decision: "D1" },
    { section: "Storage" },
    { section: "Test\n## Heading" },
    { section: "agentdoc-ignore-file link" },
    { section: "[link](README.md)" },
    { bindings: { ...item.bindings, service: "?any" } },
    { bindings: { ...item.bindings, service: "api--comment" } },
    { bindings: { ...item.bindings, owns: "write()\n  replaces D1" } },
  ])
    expect(() => renderAdoption(repo, [{ ...item, ...change }])).toThrow();
  expect(() => renderAdoption(repo, [item, { ...item, decision: "D5" }])).toThrow(
    "duplicate section",
  );
});

test("matching predicate signatures can share a theory, incompatible arities require review", () => {
  const dir = copyTree(FIXTURE);
  appendFileSync(
    join(dir, "docs/design.md"),
    "\n```claim\nfun writer(key) -> value\ndecision D1\n  infer writer(room, db)\n  infer cache(?x) => fresh(?x)\n```\n",
  );
  const repo = openRepo(dir);
  expect(renderAdoption(repo, [item]).size).toBe(4);
  expect(() =>
    renderAdoption(repo, [{ ...item, bindings: { ...item.bindings, owns: "cache" } }]),
  ).toThrow("arity");
});

test("project tests refer to local files only and are not reported as executed", () => {
  const repo = openRepo(FIXTURE);
  const trait: Trait = {
    ...ownership,
    check: { kind: "project-test" },
    inputs: { test: "localReference" },
  };
  const render = (path: string) =>
    renderAdoption(repo, [{ ...item, trait, bindings: { test: path } }]);
  for (const path of ["", "donor/test.ts", "../AGENTS.md", "backend", "CLAUDE.md"])
    expect(() => render(path)).toThrow();
  const local = "backend/src/main/java/App.java";
  const text = render(local).get("docs/architecture.md")!;
  expect(parseDoc(text).ticks.map((t) => t.text)).toContain(local);
  expect(text).toContain("record its result separately");
  expect(text).not.toContain("```claim");
});

test("flow adoption binds one existing model pair and reuses local dispositions", () => {
  const dir = copyTree(FIXTURE);
  const trait: Trait = {
    ...ownership,
    check: { kind: "flow" },
    inputs: { pair: "localModelPair", rows: "localFlowEntries" },
  };
  const render = (rows = "Book") =>
    renderAdoption(openRepo(dir), [{ ...item, trait, bindings: { pair: "Book", rows } }]);
  const base = join(dir, "docs/models");
  mkdirSync(base);
  writeFileSync(join(base, "Book.tla"), "---- MODULE Book ----\n====");
  expect(() => render()).toThrow("model pair");
  writeFileSync(join(base, "Book.cfg"), "");
  expect(() => render()).toThrow("local flow entries");
  appendFileSync(
    join(dir, "docs/architecture.md"),
    "\n```flow\nmodel Book\nhandled Confirmed at backend/src/main/java/App.java\n```\n",
  );
  expect(() => render("Other")).toThrow("same local model");
  expect(parseDoc(render().get("docs/architecture.md")!).flows).toHaveLength(1);
});
