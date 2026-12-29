import { commands, formatHelp } from "../src/help.ts";
import { stripVTControlCharacters } from "node:util";
import { expect, test } from "bun:test";
import { appendFileSync, writeFileSync } from "node:fs";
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

test("read prints an HTML reference target, a markdown section, or lists the targets on a miss", () => {
  const dir = copyTree(FIXTURE);
  const el = cli(["read", "docs/web-booking.html#room-list"], dir);
  expect(el.code).toBe(0);
  expect(el.out).toStartWith('<section id="room-list" data-ref="Room list">');
  expect(el.out).toEndWith("</section>\n");
  expect(el.out).not.toContain("Booking form");
  // the data-ref title is a label, not an address
  expect(cli(["read", "docs/web-booking.html#Room list"], dir).code).toBe(2);
  const md = cli(["read", "docs/architecture.md#storage"], dir);
  expect(md.out).toBe("## Storage\n\nPostgreSQL, written only by `backend/` (D1).\n");
  const miss = cli(["read", "docs/web-booking.html#gone"], dir);
  expect(miss.code).toBe(2);
  expect(miss.err).toContain("targets: #room-list #booking-form");
  // a literal % is not an encoding error
  expect(cli(["read", "docs/web-booking.html#100%"], dir).err).toContain(
    "no reference target #100%",
  );
  // --dir selects the repo when run from somewhere else
  expect(cli(["read", "docs/web-booking.html#room-list", "--dir", dir], tempDir()).out).toBe(
    el.out,
  );
});

test("add doc --html writes one page and says it needs a route", () => {
  const dir = copyTree(FIXTURE);
  const r = cli(["add", "doc", "web-settings", "--html"], dir);
  expect(r.code).toBe(0);
  expect(r.out).toContain("wrote   docs/web-settings.html");
  expect(r.out).toContain("note    cite docs/web-settings.html from a markdown doc");
});

test("check --json prints findings and counts as one document; --walk adds the routes", () => {
  const dir = copyTree(FIXTURE);
  replaceIn(dir, "backend/AGENTS.md", "../docs/testing.md#rules", "../docs/tests.md");
  const r = cli(["check", dir, "--json"]);
  expect(r.code).toBe(1);
  const report = JSON.parse(r.out);
  expect(report).toEqual({
    errors: 1,
    warnings: 0,
    findings: [
      {
        file: "backend/AGENTS.md",
        line: expect.any(Number),
        rule: "link",
        severity: "error",
        message: "link target not found: ../docs/tests.md",
      },
    ],
  });
  const walked = JSON.parse(cli(["check", copyTree(FIXTURE), "--walk", "--json"]).out);
  expect(walked.errors).toBe(0);
  expect(walked.budget).toBe(8000);
  expect(walked.routes.map((x: { entry: string }) => x.entry)).toContain("web/AGENTS.md");
  const routes = JSON.parse(cli(["walk", copyTree(FIXTURE), "--json"]).out);
  expect(routes.routes[0]).toMatchObject({ over: false, parts: expect.any(Array) });
});

test("check --walk prints the routes even when check has errors", () => {
  const dir = copyTree(FIXTURE);
  replaceIn(dir, "backend/AGENTS.md", "../docs/testing.md#rules", "../docs/tests.md");
  const r = cli(["check", dir, "--walk"]);
  expect(r.code).toBe(1);
  expect(r.out).toContain("1 errors, 0 warnings");
  expect(r.out).toContain("ok    backend/AGENTS.md");
});

test("help routes model creation and verification through add and check", () => {
  const help = cli(["--help"]);
  expect(help.out).toContain("agentdoc add model");
  expect(help.out).not.toContain("agentdoc tlc");
  const removed = cli(["tlc"]);
  expect(removed.code).toBe(1);
  expect(removed.out + removed.err).not.toMatch(/TLC2 Version|java tlc2\.TLC|Missing input/);
});

test("every invocation without Java warns once on stderr and keeps the command's status", () => {
  const dir = tempDir();
  for (const [args, status] of [
    [[], 1],
    [["--help"], 0],
    [["--version"], 0],
    [["check", FIXTURE, "--json"], 0],
    [["map", FIXTURE, "--json"], 0],
  ] as const) {
    const p = Bun.spawnSync([process.execPath, CLI, ...args], {
      env: { ...process.env, PATH: dir },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(p.exitCode).toBe(status);
    expect(p.stderr.toString()).toMatch(/^agentdoc: warning: Java 11\+ unavailable[^\n]*\n$/);
    if (args[0] === "check") expect(JSON.parse(p.stdout.toString()).errors).toBe(0);
  }
});

test("a broken launcher or old JVM also warns", () => {
  const dir = tempDir();
  for (const command of ["exit 1", `echo 'java version "1.8.0"' >&2`]) {
    writeFileSync(join(dir, "java"), "#!/bin/sh\n" + command + "\n", { mode: 0o755 });
    const p = Bun.spawnSync([process.execPath, CLI, "--version"], {
      env: { ...process.env, PATH: dir },
      stderr: "pipe",
    });
    expect(p.stderr.toString()).toContain("Java 11+ unavailable");
    expect(p.exitCode).toBe(0);
  }
});

test("the node bundle runs without bun, and warns once when no Lean checker is installed", () => {
  const out = join(tempDir(), "cli.js");
  const build = Bun.spawnSync(["bun", "build", CLI, "--target", "node", "--outfile", out]);
  expect(build.exitCode).toBe(0);
  const dir = copyTree(FIXTURE);
  appendFileSync(
    join(dir, "docs/design.md"),
    "\n```claim\ndecision D2\n  infer store(postgres)\n```\n",
  );
  // away from the checkout there is no lake output beside the bundle
  const env = { ...process.env };
  delete env.AGENTDOC_LEAN_EXE;
  const node = Bun.which("node")!;
  env.PATH = tempDir();
  const p = Bun.spawnSync([node, out, "check", dir], { env, stdout: "pipe", stderr: "pipe" });
  expect(p.stderr.toString()).toContain("Java 11+ unavailable");
  expect(p.stdout.toString()).toContain("warn   claim-unchecked  claim fences are not checked");
  expect(p.stdout.toString()).toEndWith("0 errors, 1 warnings\n");
  expect(p.exitCode).toBe(0);
});

test("help separates commands, arguments, flags and examples without ANSI when piped", () => {
  const help = cli(["--help"]).out;
  expect(help).toMatch(/Usage:[\s\S]+Commands:[\s\S]+Arguments:[\s\S]+Flags:[\s\S]+Examples:/);
  expect(help).not.toContain("\x1b[");
  expect(cli(["add", "model", "--help"]).out).toContain("handled Running");
  expect(cli(["check", "--help"]).out).toContain("--walk");
});

test("command help explains positional arguments and shows only relevant flags", () => {
  for (const [name] of commands) {
    const text = formatHelp(name.split(" "), 100, false);
    if (/^(add |check|walk|map|read|intake)/.test(name)) expect(text).toContain("Arguments:");
    expect(text.includes("--walk")).toBe(name === "check");
    expect(text.includes("--stack")).toBe(name === "add module");
  }
});

test("color does not shift help columns or affect wrapping", () => {
  for (const cols of [40, 60, 100]) {
    for (const args of [[], ["add"], ...commands.map(([cmd]) => cmd.split(" "))]) {
      const text = formatHelp(args, cols, false);
      const ansi = formatHelp(args, cols, true);
      expect(ansi).toContain("\x1b[1;33m");
      expect(stripVTControlCharacters(ansi)).toBe(text);
      expect(Math.max(...text.split("\n").map((l) => l.length))).toBeLessThanOrEqual(cols);
    }
  }
});
