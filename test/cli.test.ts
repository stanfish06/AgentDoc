import { expect, test } from "bun:test";
import { join } from "node:path";
import { FIXTURE, copyTree, replaceIn, tempDir } from "./helpers.ts";

const CLI = join(import.meta.dir, "../src/cli.ts");
const cli = (args: string[], cwd?: string) => {
  const p = Bun.spawnSync(["bun", CLI, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() };
};

test("--help exits 0 and a bare invocation exits 1", () => {
  expect(cli(["--help"]).code).toBe(0);
  expect(cli(["--help"]).out).toContain("Usage:");
  expect(cli(["check", "--help"]).code).toBe(0);
  expect(cli([]).code).toBe(1);
  expect(cli([]).out).toContain("Usage:");
});

test("check exits 0 on a clean tree and 1 with the finding on a broken one", () => {
  const dir = copyTree(FIXTURE);
  expect(cli(["check", dir]).code).toBe(0);
  replaceIn(dir, "docs/design.md", /## D2\. PostgreSQL\n\nDecision: PostgreSQL 17\.\n\n/, "");
  const r = cli(["check", dir]);
  expect(r.code).toBe(1);
  expect(r.out).toContain(
    "backend/AGENTS.md:3  error  decision-ref  D2 has no record in docs/design.md",
  );
});

test("check --walk exits 1 when a route is over budget", () => {
  const dir = copyTree(FIXTURE);
  replaceIn(dir, "agentdoc.json", '"name": "mini"', '"name": "mini", "walkMaxTokens": 100');
  const r = cli(["check", dir, "--walk"]);
  expect(r.code).toBe(1);
  expect(r.out).toContain("OVER  backend/AGENTS.md");
});

test("init --yes then add, run from inside the project", () => {
  const dir = tempDir();
  expect(
    cli(["init", "--dir", dir, "--yes", "--name", "x", "--module", "api=Go", "--lang", "en"]).code,
  ).toBe(0);
  const r = cli(["add", "decision", "Go for the API", "--instead-of", "Rust"], join(dir, "api"));
  expect(r.out).toContain("added   D1");
  expect(cli(["check"], dir).code).toBe(1); // unfilled markers
});

test("skill prints a SKILL.md", () => {
  const r = cli(["skill"]);
  expect(r.code).toBe(0);
  expect(r.out).toStartWith("---\nname: agentdoc\n");
});

test("skill install into an existing project", () => {
  const dir = copyTree(FIXTURE);
  const r = cli(["skill", "install"], join(dir, "web"));
  expect(r.code).toBe(0);
  expect(r.out).toContain("wrote   .agents/skills/agentdoc/SKILL.md");
  expect(r.out).toContain("wrote   .claude/skills/agentdoc");
  expect(cli(["check", dir]).code).toBe(0);
});

test("errors exit 2 with a message", () => {
  const r = cli(["add", "doc", "nope-x", "--dir", copyTree(FIXTURE)]);
  expect(r.code).toBe(2);
  expect(r.err).toContain('prefix "nope"');
});
