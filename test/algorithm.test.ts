import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkReport } from "../src/check.ts";
import { docMap } from "../src/map.ts";
import { openRepo } from "../src/repo.ts";
import { addDoc } from "../src/scaffold.ts";
import { copyTree, FIXTURE, replaceIn, tempDir } from "./helpers.ts";

const stackDoc = "docs/callstacks.md";
const arch = "docs/architecture.md";
const entry = "src/round.ts";
const helper = "src/units.ts";
const stack = `~~~callstack
stack Round
  depends D1
  architecture architecture.md#rounding
  entry src/round.ts "round"
    call src/units.ts "convert"
      call src/units.ts "floor"
  require round -> floor via convert
  forbid floor -> round
~~~`;

const math = `~~~lean math
algorithm Rounding
  depends D1
  at src/round.ts "function round"
  callstack Round

  -- The words sorry and admit in a comment are harmless.
  def rounded (n : Nat) := n / 2

  theorem bound (n : Nat) : rounded n ≤ n := by
    unfold rounded
    omega
~~~`;

function project() {
  const dir = tempDir();
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "docs"));
  copyFileSync("lean-toolchain", join(dir, "lean-toolchain"));
  writeFileSync(join(dir, "agentdoc.json"), '{"pointers":[]}');
  writeFileSync(join(dir, "AGENTS.md"), "[Rounding](docs/architecture.md#rounding)\n");
  writeFileSync(
    join(dir, "docs/design.md"),
    [
      "# Design",
      "| ID | Decision | Instead of |",
      "| --- | --- | --- |",
      "| D1 | Round down | Nearest integer |",
      "",
      "## D1. Round down",
      "",
    ].join("\n"),
  );
  writeFileSync(join(dir, stackDoc), stack);
  writeFileSync(join(dir, arch), "# Architecture\n\n## Rounding\n\n" + math + "\n");
  writeFileSync(
    join(dir, entry),
    `import { convert } from "./units";
export function round(n: number) { return convert(n); }`,
  );
  writeFileSync(
    join(dir, helper),
    `export function convert(n: number) { return floor(n / 2); }
export function floor(n: number) { return Math.floor(n); }`,
  );
  return dir;
}

const report = (dir: string, math = true) => checkReport(openRepo(dir), false, { math });
const rules = (dir: string) => report(dir, false).findings.map((f) => f.rule);

test("math, stack and design links route the docs and expose every declaration in map", () => {
  const dir = project();
  const { findings, proofs, callstacks } = report(dir);
  expect(findings).toEqual([]);
  expect(proofs).toEqual([{ file: arch, line: 5, name: "Rounding", status: "passed" }]);
  expect(callstacks).toEqual([{ file: stackDoc, line: 1, name: "Round", status: "passed" }]);
  const map = docMap(openRepo(dir));
  expect(
    map.items.find((item) => item.owner === "callstack Round")?.targets.map((t) => t.symbol),
  ).toEqual(["round", "convert", "floor"]);
  expect(map.items.find((item) => item.owner === "math Rounding")?.targets[0]?.path).toBe(entry);
}, 15000);

test("default checks leave the Lean block unchecked, even if it contains executable commands", () => {
  const dir = project();
  replaceIn(dir, arch, "  def rounded", '  #eval IO.FS.writeFile "ran" "yes"\n  def rounded');
  const result = report(dir, false);
  expect(result.proofs[0]?.status).toBe("unchecked");
  expect(result.findings.map((f) => f.rule)).toEqual(["math-unchecked"]);
  expect(openRepo(dir).exists("ran")).toBe(false);
});

test("a real helper is rejected as the mathematical entry even when it is called", () => {
  const dir = project();
  replaceIn(dir, arch, 'src/round.ts "function round"', 'src/units.ts "convert"');
  expect(rules(dir)).toEqual(["math-entry"]);
  replaceIn(dir, arch, 'src/units.ts "convert"', 'src/round.ts "function rou"');
  expect(rules(dir)).toEqual(["math-at"]);
});

test("a declaration substring must span its actual name, not a comment or suffix", () => {
  const dir = project();
  replaceIn(dir, entry, "function round(", "function surround(/* function round */ ");
  replaceIn(dir, stackDoc, /\bround\b(?!\.ts)/g, "surround");
  expect(rules(dir)).toEqual(["math-at"]);
  replaceIn(dir, arch, '"function round"', '"round("');
  expect(rules(dir)).toEqual(["math-at"]);
});

test("the call site must still exist after refactoring, even when both names still resolve", () => {
  const dir = project();
  replaceIn(dir, entry, "return convert(n);", "return n; // convert(n);\n");
  const failure = report(dir, false);
  expect(failure.callstacks[0]?.status).toBe("failed");
  expect(failure.findings).toContainEqual(
    expect.objectContaining({
      file: stackDoc,
      line: 6,
      rule: "callstack-edge",
      severity: "error",
    }),
  );
  expect(failure.proofs[0]?.status).toBe("failed");
});

test("an undocumented alternate helper violates a mandatory intermediate", () => {
  const dir = project();
  writeFileSync(
    join(dir, entry),
    `import { convert } from "./units";
import { alternative } from "./alternate";
export function round(n: number) { return n ? convert(n) : alternative(n); }`,
  );
  writeFileSync(
    join(dir, "src/alternate.ts"),
    'import { floor } from "./units"; export const alternative = (n: number) => floor(n);',
  );
  const failure = report(dir, false).findings.find((f) => f.rule === "callstack-require");
  expect(failure?.line).toBe(8);
  expect(failure?.message).toContain("bypass");
});

test("a bypass through a shorthand property is a real path", () => {
  const dir = project();
  writeFileSync(
    join(dir, entry),
    `import { convert, floor } from "./units";
const api = { floor };
export function round(n: number) { return n ? convert(n) : api.floor(n); }`,
  );
  expect(rules(dir)).toContain("callstack-require");
});

test("a parse error is scoped to the stack importing the invalid source", () => {
  const dir = project();
  writeFileSync(join(dir, "broken.ts"), "function other(n: number) { missing( }");
  replaceIn(
    dir,
    stackDoc,
    stack,
    stack +
      `
~~~callstack
stack Bad
  architecture architecture.md#rounding
  entry broken.ts "other"
    call src/units.ts "floor"
~~~`,
  );
  const result = report(dir, false);
  expect(result.callstacks.map((s) => s.status)).toEqual(["passed", "failed"]);
  expect(result.findings.map((f) => f.rule)).toEqual(["math-unchecked", "callstack-source"]);
});

test("a cycle is allowed until a constraint forbids the return path", () => {
  const dir = project();
  replaceIn(dir, helper, "return Math.floor(n);", "return n > 0 ? convert(n - 1) : 0;");
  replaceIn(dir, stackDoc, "forbid floor -> round", "require convert -> convert");
  expect(rules(dir)).toEqual(["math-unchecked"]);
  replaceIn(dir, stackDoc, "require convert -> convert", "forbid convert -> convert");
  expect(rules(dir)).toContain("callstack-forbid");
});

test("bad references, ambiguous stacks, invalid indentation and missing anchors fail before proof execution", () => {
  const mutations = [
    [arch, "depends D1", "depends D42", "math-ref"],
    [arch, "callstack Round", "callstack Wrong", "math-ref"],
    [arch, 'at src/round.ts "function round"', "", "math-syntax"],
    [arch, "at src/round.ts", "at src/missing.ts", "math-at"],
    [stackDoc, "depends D1", "depends D12", "callstack-ref"],
    [stackDoc, "architecture.md#rounding", "architecture.md#absent", "callstack-ref"],
    [stackDoc, "    call src/units.ts", "      call src/units.ts", "callstack-syntax"],
    [stackDoc, 'call src/units.ts "convert"', 'call src/units.ts "absent"', "callstack-at"],
    [stackDoc, "entry src/round.ts", "entry src/", "callstack-at"],
    [stackDoc, "via convert", "via missing", "callstack-ref"],
    [stackDoc, "via convert", "via floor", "callstack-ref"],
    [stackDoc, stack, stack + "\n" + stack, "callstack-syntax"],
    [arch, math, math + "\n" + math, "math-syntax"],
    [arch, math, math.slice(0, -3), "math-syntax"],
    [stackDoc, stack, stack.slice(0, -3), "callstack-syntax"],
  ] as const;
  for (const [file, from, to, rule] of mutations) {
    const dir = project();
    replaceIn(dir, file, from, to);
    expect(rules(dir), to).toContain(rule);
  }
}, 15000);

test("example fences do not trigger a solver and tilde fences preserve tactic layout", () => {
  const dir = project();
  writeFileSync(
    join(dir, arch),
    "# Architecture\n## Rounding\n[Calls](callstacks.md)\n" +
      "[Design](design.md)\n````markdown\n" +
      math +
      "\n````\n",
  );
  writeFileSync(join(dir, stackDoc), "```text\n" + stack + "\n```\n");
  const result = report(dir);
  expect(result.findings).toEqual([]);
  expect(result.proofs).toEqual([]);
  expect(result.callstacks).toEqual([]);
});

test("bare math needs an algorithm header and normal equations and Lean snippets stay inert", () => {
  const dir = project();
  const bare = math.replace("~~~lean math", "~~~math\n");
  const snippets = ["~~~math", "a^2 + b^2 = c^2", "~~~", "~~~lean", "#check Nat", "~~~"];
  replaceIn(dir, arch, math, [...snippets, bare].join("\n"));
  const result = report(dir, false);
  expect(result.proofs.map((p) => p.name)).toEqual(["Rounding"]);
  expect(result.findings.map((f) => f.rule)).toEqual(["math-unchecked"]);
  replaceIn(dir, arch, bare, "~~~lean math\ntheorem missing : True := trivial\n~~~");
  expect(rules(dir)).toContain("math-syntax");
});

test("literal anchors in unsupported languages never count as verified graph edges", () => {
  const dir = project();
  writeFileSync(
    join(dir, "algorithm.py"),
    "def round(n): return convert(n)\ndef convert(n): return n // 2\n",
  );
  writeFileSync(
    join(dir, stackDoc),
    `~~~callstack
stack Round
  architecture architecture.md#rounding
  entry algorithm.py "def round"
    call algorithm.py "def convert"
~~~`,
  );
  replaceIn(dir, arch, 'src/round.ts "function round"', 'algorithm.py "def round"');
  const result = report(dir, false);
  expect(result.callstacks[0]?.status).toBe("unchecked");
  expect(rules(dir)).toContain("callstack-unchecked");
  replaceIn(dir, stackDoc, "def convert", "def stale");
  expect(rules(dir)).toContain("callstack-at");
});

test("compiler diagnostics use the Markdown line, preserving blank lines and indents", () => {
  const dir = project();
  replaceIn(dir, arch, "    omega", "\n    exact Nat.lt_succ_self n");
  const target =
    readFileSync(join(dir, arch), "utf8")
      .split("\n")
      .findIndex((l) => l.includes("exact Nat")) + 1;
  const result = report(dir);
  expect(result.proofs[0]?.status).toBe("failed");
  expect(result.findings[0]).toMatchObject({ file: arch, line: target, rule: "math-lean" });
}, 15000);

test("Lean rejects placeholders, new axioms, proofless input and suppressed sorry warnings", () => {
  for (const body of [
    "theorem broken : False := by sorry",
    "theorem broken : False := by admit",
    "axiom unrecoverable : False\ntheorem broken : False := unrecoverable",
    "def placeholder := 17 -- theorem missing",
    "theorem broken : False := sorryAx False true",
    "structure Point where\n  x : Nat\n  y : Nat",
    "inductive Choice where\n  | a\n  | b",
    "example : True := by trivial",
    "set_option warn.sorry false in\nexample : False := by admit\ntheorem done : True := by trivial",
    "set_option warn.sorry false\ndef pending : Nat := by sorry\ntheorem fine : True := by trivial",
    "set_option warn.sorry false\nopaque bad : False := by admit\ntheorem fine : True := by trivial",
  ]) {
    const dir = project();
    replaceIn(dir, arch, /  -- The words[\s\S]*?~~~/, body + "\n~~~");
    const result = report(dir);
    expect(result.proofs[0]?.status, body).toBe("failed");
    expect(result.findings[0]?.rule).toBe("math-lean");
  }
}, 30000);

test("a private theorem is a source declaration", () => {
  const dir = project();
  replaceIn(dir, arch, "theorem bound", "private theorem bound");
  expect(report(dir).findings).toEqual([]);
}, 15000);

test("a project lemma cannot hide a nonstandard axiom from the proof audit", () => {
  const dir = project();
  writeFileSync(join(dir, "lakefile.toml"), 'name = "example"\n[[lean_lib]]\nname = "Premises"\n');
  writeFileSync(
    join(dir, "Premises.lean"),
    "axiom guess : False\ntheorem assumed : False := guess\n",
  );
  const build = Bun.spawnSync(["lake", "build", "Premises"], { cwd: dir });
  expect(build.exitCode, build.stderr.toString() + build.stdout.toString()).toBe(0);
  replaceIn(
    dir,
    arch,
    /  -- The words[\s\S]*?~~~/,
    "import Premises\ntheorem broken : False := assumed\n~~~",
  );
  const result = report(dir);
  expect(result.proofs[0]?.status).toBe("failed");
  expect(result.findings[0]).toMatchObject({
    rule: "math-lean",
    message: "broken depends on guess",
  });
}, 30000);

test("a missing compiler is visible in the CLI JSON and fails a requested proof run", () => {
  const dir = project();
  const result = Bun.spawnSync(
    [process.execPath, resolve("src/cli.ts"), "check", dir, "--math", "--json"],
    {
      env: { ...process.env, PATH: tempDir() },
    },
  );
  const json = JSON.parse(result.stdout.toString());
  expect(result.exitCode).toBe(1);
  expect(json.callstacks[0].status).toBe("passed");
  expect(json.proofs[0].status).toBe("unchecked");
  expect(json.findings[0].rule).toBe("math-unchecked");
});

test("scaffolding creates inert examples and mirrors, respecting edits on rerun", () => {
  const dir = copyTree(FIXTURE);
  expect(addDoc(dir, "callstacks").written).toEqual([stackDoc, "docs/callstacks.zh.md"]);
  replaceIn(dir, stackDoc, "SubmitOrder", "Edited");
  expect(addDoc(dir, "callstacks").written).toEqual([]);
  expect(readFileSync(join(dir, stackDoc), "utf8")).toContain("Edited");
  expect(openRepo(dir).doc(stackDoc).callstacks).toEqual([]);
  expect(() => addDoc(dir, "callstacks", true)).toThrow();
});
