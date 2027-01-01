import { test, expect } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { makePlan } from "../src/adopt.ts";
import { distill } from "../src/distill.ts";
import { openRepo } from "../src/repo.ts";
import { commands } from "../src/help.ts";
import { addModel } from "../src/scaffold.ts";
import { javaAvailable } from "../src/tlc.ts";
import { copyTree, FIXTURE, replaceIn, tempDir } from "./helpers.ts";

// Map abstract inputs to concrete CLI calls. Expected outcomes come from TLC.
const cases: Record<string, string[]> = {
  help: ["--help"],
  version: ["--version"],
  bare: [],
  unknown: ["unknown"],
  init: ["init", "--yes", "--name", "demo", "--module", "api=Go", "--lang", "en"],
  check: ["check"],
  checkDocsError: ["check"],
  checkLean: ["check"],
  checkConflict: ["check"],
  checkStack: ["check"],
  checkBadEdge: ["check"],
  checkProof: ["check", "--math"],
  checkBadProof: ["check", "--math"],
  checkUntrusted: ["check"],
  checkCombined: ["check", "--math"],
  checkModels: ["check", "--walk"],
  checkViolation: ["check"],
  checkGap: ["check"],
  checkOver: ["check", "--walk"],
  walk: ["walk"],
  walkOver: ["walk"],
  map: ["map"],
  distill: ["distill", "--json"],
  discover: ["distill", "--discover"],
  adopt: ["adopt", "traits.json"],
  adoptApply: ["adopt", "--plan", "plan.json", "--apply"],
  badCatalog: ["adopt", "invalid.json"],
  addModule: ["add", "module", "api", "--stack", "Go"],
  addDecision: ["add", "decision", "Test record"],
  addDoc: ["add", "doc", "web-settings"],
  addCallstacks: ["add", "doc", "callstacks"],
  addHtml: ["add", "doc", "web-settings", "--html"],
  addModel: ["add", "model", "Booking"],
  read: ["read", "docs/architecture.md#storage"],
  readHtml: ["read", "docs/web-booking.html#room-list"],
  intake: ["intake", "spec.txt"],
  index: ["index"],
  skill: ["skill"],
  installSkill: ["skill", "install"],
  missingDoc: ["read", "missing.md"],
  duplicateModule: ["add", "module", "web"],
  badModel: ["add", "model", "../oops"],
  missingSpec: ["intake", "missing.txt"],
  badAdd: ["add"],
};

test("every advertised command has a model replay case", () => {
  for (const [command] of commands) {
    const parts = command.split(" ");
    const covered = Object.values(cases).some(
      (args) => args.slice(0, parts.length).join(" ") === command && !args.includes("--help"),
    );
    expect(covered, command).toBe(true);
  }
});

function project(request: string) {
  if (request === "init") return tempDir();
  const dir = copyTree(FIXTURE);
  if (request === "badCatalog") writeFileSync(join(dir, "invalid.json"), "{}");
  if (request === "adopt" || request === "adoptApply") {
    const ids = ["storage/single-writer"];
    const catalog = distill(openRepo(process.cwd()), ids);
    writeFileSync(join(dir, "traits.json"), JSON.stringify(catalog));
    const plan = makePlan(openRepo(dir), catalog, ids, [
      "resource=bookings",
      "owner=backend",
      "writer=writer",
    ]);
    writeFileSync(join(dir, "plan.json"), JSON.stringify(plan));
  }
  if (request === "intake")
    writeFileSync(join(dir, "spec.txt"), "Bookings require confirmation.\n");
  if (request === "checkDocsError")
    appendFileSync(join(dir, "AGENTS.md"), "\n[Missing](missing.md)\n");
  if (request.endsWith("Over"))
    replaceIn(dir, "agentdoc.json", '"name": "mini"', '"name": "mini", "walkMaxTokens": 1');
  if (["checkLean", "checkConflict", "checkModels", "checkCombined"].includes(request)) {
    const conflict = request === "checkConflict" ? "  forbid store(postgres)\n" : "";
    appendFileSync(
      join(dir, "docs/design.md"),
      "\n```claim\ndecision D2\n  infer store(postgres)\n" + conflict + "```\n",
    );
  }
  const stack = ["checkStack", "checkBadEdge", "checkCombined"].includes(request);
  const proof = ["checkProof", "checkBadProof", "checkUntrusted", "checkCombined"].includes(
    request,
  );
  if (stack || proof) {
    const source = "web/src/book.ts";
    writeFileSync(
      join(dir, source),
      "function book() { return " +
        (request === "checkBadEdge" ? "1" : "reserve()") +
        "; }\nfunction reserve() { return 1; }\n",
    );
    const arch = join(dir, "docs/architecture.md");
    if (stack)
      appendFileSync(
        arch,
        [
          "",
          "```callstack",
          "stack Booking",
          "  architecture architecture.md#flows",
          `  entry ${source} "book"`,
          `    call ${source} "reserve"`,
          "```",
          "",
        ].join("\n"),
      );
    if (proof) {
      copyFileSync("lean-toolchain", join(dir, "lean-toolchain"));
      appendFileSync(
        arch,
        [
          "",
          "```lean math",
          "algorithm ReservationCount",
          `  at ${source} "book"`,
          ...(stack ? ["  callstack Booking"] : []),
          "",
          `theorem count : 1 = ${request === "checkBadProof" ? "0" : "1"} := by rfl`,
          "```",
          "",
        ].join("\n"),
      );
    }
  }
  if (["checkModels", "checkViolation", "checkGap"].includes(request)) {
    addModel(dir, "Booking");
    const doc = "docs/architecture.md";
    replaceIn(
      dir,
      doc,
      "pending Queued",
      'handled Queued at backend/src/main/java/App.java "class App"',
    );
    replaceIn(
      dir,
      doc,
      "pending Running",
      request === "checkGap" ? "" : 'skipped Running "Owned by worker"',
    );
    replaceIn(dir, doc, "pending Done", 'skipped Done "Terminal state"');
    if (request === "checkViolation")
      replaceIn(dir, "docs/models/Booking.cfg", "ValidPhase", "Queued");
  }
  return dir;
}

// The dump has only scalar variables. A liveness run may emit the same state more than once.
function outcomes(work: string) {
  for (const ext of ["tla", "cfg"]) {
    const file = "AgentDocCLI." + ext;
    copyFileSync(join("docs/models", file), join(work, file));
  }
  execFileSync(
    "java",
    [
      "-Xmx512m",
      "-jar",
      resolve("vendor/tla/tla2tools.jar"),
      "-workers",
      "1",
      "-dump",
      "cases",
      "AgentDocCLI.tla",
    ],
    { cwd: work, timeout: 30000 },
  );
  const terminal = new Map<string, Record<string, string>>();
  for (const block of readFileSync(join(work, "cases.dump"), "utf8").split(/^State \d+:\s*$/m)) {
    const state: Record<string, string> = {};
    for (const match of block.matchAll(/^\/\\ (\w+) = "?([\w]+)"?\s*$/gm))
      state[match[1]!] = match[2]!;
    if (state.phase !== "exit") continue;
    const key = state.request + "/" + state.java;
    if (terminal.has(key)) expect(state).toEqual(terminal.get(key)!);
    terminal.set(key, state);
  }
  return terminal;
}

test.skipIf(!javaAvailable())(
  "each AgentDocCLI terminal state agrees with a real CLI run",
  () => {
    const work = tempDir();
    const terminal = outcomes(work);
    const expected = Object.keys(cases).flatMap((k) => [k + "/TRUE", k + "/FALSE"]);
    expect([...terminal.keys()].sort()).toEqual(expected.sort());
    const cli = process.env.AGENTDOC_TEST_CLI
      ? [resolve(process.env.AGENTDOC_TEST_CLI)]
      : [process.execPath, resolve("src/cli.ts")];
    const bin = join(work, "bin");
    mkdirSync(bin);
    symlinkSync(Bun.which("node")!, join(bin, "node"));
    // Observe actual launches without substituting either solver's response.
    writeFileSync(
      join(bin, "java"),
      '#!/bin/sh\nif [ "$1" = "-version" ]; then [ "$JAVA_OK" = TRUE ] || exit 1; else : > "$CASE_DIR/tlc-started"; fi\nexec "$REAL_JAVA" "$@"\n',
      { mode: 0o755 },
    );
    writeFileSync(
      join(bin, "checker"),
      `#!/bin/sh
input=$(/bin/cat)
case "$input" in
  '{"callstack":'*) : > graph-started ;;
  *) : > lean-started ;;
esac
printf '%s' "$input" | "$REAL_CHECKER" "$@"
`,
      { mode: 0o755 },
    );
    writeFileSync(join(bin, "lean"), '#!/bin/sh\n: > math-started\nexec "$REAL_LEAN" "$@"\n', {
      mode: 0o755,
    });
    for (const [key, state] of terminal) {
      const request = state.request!;
      const cwd = project(request);
      const run = spawnSync(cli[0]!, [...cli.slice(1), ...cases[request]!], {
        cwd,
        encoding: "utf8",
        timeout: 30000,
        env: {
          ...process.env,
          PATH: bin,
          CASE_DIR: cwd,
          AGENTDOC_LEAN_EXE: join(bin, "checker"),
          REAL_CHECKER: resolve(".lake/build/bin/agentdoc-check"),
          REAL_LEAN: Bun.which("lean")!,
          REAL_JAVA: Bun.which("java")!,
          JAVA_OK: state.java,
        },
      });
      expect(run.status, key + " " + run.stderr + " " + run.stdout).toBe(Number(state.code));
      expect(run.stderr.match(/agentdoc: warning: Java/g)?.length ?? 0, key).toBe(
        state.warned === "TRUE" ? 1 : 0,
      );
      expect(existsSync(join(cwd, "lean-started")), key).toBe(state.lean === "TRUE");
      expect(existsSync(join(cwd, "graph-started")), key).toBe(state.graph === "TRUE");
      expect(existsSync(join(cwd, "math-started")), key).toBe(state.math === "TRUE");
      expect(existsSync(join(cwd, "tlc-started")), key).toBe(state.tlc === "TRUE");
    }
    console.log(
      `Replayed ${terminal.size} terminal states across ${Object.keys(cases).length} CLI scenarios`,
    );
  },
  120000,
);
