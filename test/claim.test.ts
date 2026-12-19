import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseClaims } from "../src/claim.ts";
import { FIXTURE, copyTree, errors, run } from "./helpers.ts";

const fence = (body: string) => "```claim\n" + body.trim() + "\n```\n";

function append(dir: string, rel: string, text: string) {
  const p = join(dir, rel);
  const cur = readFileSync(p, "utf8");
  writeFileSync(p, cur.endsWith("\n") ? cur + text : `${cur}\n${text}`);
}

test("a fence whose info string is not exactly claim is ignored", () => {
  const dir = copyTree(FIXTURE);
  append(dir, "docs/design.md", "```claiming\ndecision D9\n```\n");
  expect(run(dir)).toEqual([]);
});

test("fun declarations record key arity", () => {
  const text = fence(`
fun install(agent, path) -> method
fun checker() -> impl
fun checker -> impl
`);
  const { theory, findings } = parseClaims("docs/design.md", text, null);
  expect(findings).toEqual([]);
  expect(theory.funs.map((f) => [f.pred, f.key])).toEqual([
    ["install", 2],
    ["checker", 0],
    ["checker", 0],
  ]);
});

test("unknown keyword, wrong block, duplicate id and a missing heading", () => {
  const text = fence(`
nope
require writes(?m, db) => owner(?m)
decision D1
  infer owner(backend)
decision D1
  infer owner(web)
section "Missing"
`);
  const { findings } = parseClaims("docs/architecture.md", text, new Set(["Storage"]));
  expect(findings.map((f) => f.message)).toEqual([
    "unknown keyword: nope",
    "require outside a decision",
    "duplicate decision D1",
    'no heading for section "Missing"',
  ]);
});

test("an unclosed fence is claim-syntax and is not checked", () => {
  const dir = copyTree(FIXTURE);
  append(dir, "docs/design.md", "```claim\ndecision D1\n  infer owner(nope)\n");
  expect(errors(run(dir)).map((f) => f.rule)).toEqual(["claim-syntax"]);
});

test("a missing Lean executable is one claim-lean error and not a TypeScript verdict", () => {
  const dir = copyTree(FIXTURE);
  append(
    dir,
    "docs/design.md",
    fence("decision D2\n  infer store(postgres)\n  forbid store(postgres)"),
  );
  const prev = process.env.AGENTDOC_LEAN_EXE;
  process.env.AGENTDOC_LEAN_EXE = join(dir, "missing-lean-exe");
  try {
    const found = errors(run(dir));
    expect(found.map((f) => f.rule)).toEqual(["claim-lean"]);
    expect(found[0]?.message).toContain("missing-lean-exe");
  } finally {
    if (prev === undefined) delete process.env.AGENTDOC_LEAN_EXE;
    else process.env.AGENTDOC_LEAN_EXE = prev;
  }
});

test("require fails on the section fact when the premise is absent", () => {
  const dir = copyTree(FIXTURE);
  append(
    dir,
    "docs/design.md",
    fence("decision D1\n  require writes(?m, db) => owner(?m)\n  infer owner(backend)"),
  );
  append(
    dir,
    "docs/architecture.md",
    fence('section "Storage"\n  depends D1\n  fact writes(web, db)\n  conclude owner(backend)'),
  );
  const found = errors(run(dir));
  expect(found.map((f) => ({ rule: f.rule, message: f.message, file: f.file }))).toEqual([
    {
      rule: "require",
      message: "missing premise: owner(web)",
      file: "docs/architecture.md",
    },
  ]);
  const arch = readFileSync(join(dir, "docs/architecture.md"), "utf8").split("\n");
  expect(found[0]?.line).toBe(arch.findIndex((l) => l.trim() === "fact writes(web, db)") + 1);
});

test("a section fact does not discharge its own conclusion", () => {
  const dir = copyTree(FIXTURE);
  append(dir, "docs/design.md", fence("decision D1\n  infer owner(backend)"));
  append(
    dir,
    "docs/architecture.md",
    fence('section "Storage"\n  depends D1\n  fact owner(web)\n  conclude owner(web)'),
  );
  expect(errors(run(dir)).map((f) => f.message)).toEqual(["not entailed: owner(web)"]);
});

test("forbid, conflict, supersession and a replaces cycle", () => {
  const forbid = copyTree(FIXTURE);
  append(
    forbid,
    "docs/design.md",
    fence("decision D2\n  infer store(postgres)\n  forbid store(postgres)"),
  );
  expect(errors(run(forbid)).map((f) => f.message)).toEqual(["forbidden: store(postgres)"]);

  const conflict = copyTree(FIXTURE);
  append(
    conflict,
    "docs/design.md",
    fence(
      "fun checker() -> impl\ndecision D2\n  infer checker(horn)\ndecision D3\n  infer checker(llm)",
    ),
  );
  expect(errors(run(conflict)).map((f) => f.message)).toEqual([
    "conflict: checker() has values horn and llm",
  ]);

  const dead = copyTree(FIXTURE);
  append(
    dead,
    "docs/design.md",
    fence(
      "decision D2\n  infer store(postgres)\ndecision D3\n  replaces D2\n  infer router(tanstack)",
    ),
  );
  append(
    dead,
    "docs/architecture.md",
    fence('section "Storage"\n  depends D2\n  conclude store(postgres)'),
  );
  expect(errors(run(dead)).map((f) => f.message)).toEqual(["depends on D2, replaced by D3"]);

  const cycle = copyTree(FIXTURE);
  append(cycle, "docs/design.md", fence("decision D1\n  replaces D2\ndecision D2\n  replaces D1"));
  expect(errors(run(cycle)).map((f) => f.message)).toEqual(["replaces cycle: D1 -> D2 -> D1"]);
});

test("at pointers: present, missing path, missing text, folder with text", () => {
  const dir = copyTree(FIXTURE);
  append(
    dir,
    "docs/design.md",
    fence(`
decision D1
  infer owner(backend)
  at backend/
  at backend/src/main/java/App.java "class App"
  at backend/src/main/java/Gone.java
  at backend/src/main/java/App.java "class Booking"
  at backend/ "class App"
`),
  );
  expect(errors(run(dir)).map((f) => ({ rule: f.rule, message: f.message }))).toEqual([
    { rule: "claim-at", message: "path not found: backend/src/main/java/Gone.java" },
    {
      rule: "claim-at",
      message: 'text not found in backend/src/main/java/App.java: "class Booking"',
    },
    { rule: "claim-at", message: "backend is a folder; quoted text needs a file" },
  ]);
});

test("at on a section is checked; at on a replaced decision is skipped", () => {
  const dir = copyTree(FIXTURE);
  append(
    dir,
    "docs/design.md",
    fence(`
decision D1
  infer owner(backend)
  at backend/Old.java
decision D2
  replaces D1
  infer owner(backend)
`),
  );
  append(
    dir,
    "docs/architecture.md",
    fence('section "Storage"\n  depends D2\n  conclude owner(backend)\n  at web/Missing.tsx'),
  );
  expect(errors(run(dir)).map((f) => ({ file: f.file, message: f.message }))).toEqual([
    { file: "docs/architecture.md", message: "path not found: web/Missing.tsx" },
  ]);
});

test("at syntax errors", () => {
  const text = fence(`
at src/x.ts
decision D1
  at
  at src/x.ts unquoted
  at src/x.ts ""
  at src/x.ts "ok \\"quoted\\""
`);
  const { anchors, findings } = parseClaims("docs/design.md", text, null);
  expect(findings.map((f) => f.message)).toEqual([
    "at outside a decision or section",
    'at needs a path and an optional "quoted text"',
    'at needs a path and an optional "quoted text"',
    "bad at text",
  ]);
  expect(anchors).toEqual([
    { path: "src/x.ts", needle: 'ok "quoted"', decision: "D1", file: "docs/design.md", line: 7 },
  ]);
});

test("a decision id with no record is claim-ref", () => {
  const dir = copyTree(FIXTURE);
  append(dir, "docs/design.md", fence("decision D9\n  infer store(sqlite)"));
  expect(errors(run(dir)).map((f) => ({ rule: f.rule, message: f.message }))).toEqual([
    { rule: "claim-ref", message: "D9 has no record" },
  ]);
});
