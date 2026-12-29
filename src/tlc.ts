import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { Finding } from "./check.ts";
import { type Repo } from "./repo.ts";
import { collectFlows } from "./flow.ts";

// Bun's standalone executable has a virtual module directory.
const base = import.meta.dirname.startsWith("/$bunfs/")
  ? dirname(process.execPath)
  : import.meta.dirname;
const jar = resolve(base, "../vendor/tla/tla2tools.jar");

export function javaAvailable(): boolean {
  // A launcher on PATH can be a stub with no installed runtime.
  const probe = spawnSync("java", ["-version"], { encoding: "utf8", timeout: 3000 });
  const major = /\bversion\s+"(\d+)/.exec(probe.stderr || probe.stdout || "")?.[1];
  return probe.status === 0 && Number(major) >= 11;
}

export type ModelResult = {
  file: string;
  status: "passed" | "failed" | "unchecked";
  states?: number;
};

type Verdict = { states: number } | { error: string; uncovered: boolean };

// TLC's tool protocol marks errors with class 1 and counterexample states with class 4.
function verify(cwd: string, name: string): Verdict {
  const p = spawnSync(
    "java",
    [
      "-Xmx512m",
      "-Duser.language=en",
      "-Duser.country=US",
      "-XX:+UseParallelGC",
      "-jar",
      jar,
      "-tool",
      "-workers",
      "1",
      "-noGenerateSpecTE",
      "-config",
      name + ".cfg",
      name + ".tla",
    ],
    { cwd, encoding: "utf8", timeout: 60_000, killSignal: "SIGKILL", maxBuffer: 4 << 20 },
  );
  if (p.error) return { error: p.error.message, uncovered: false };
  const diagnostics: string[] = [];
  let states: number | undefined;
  let complete = false;
  let uncovered = false;
  for (const m of p.stdout.matchAll(
    /@!@!@STARTMSG (\d+):(\d+) @!@!@\r?\n([\s\S]*?)\r?\n@!@!@ENDMSG \1 @!@!@/g,
  )) {
    const body = m[3]!.trim();
    if (m[1] === "2193") complete = true;
    if (m[1] === "2199") {
      const n = /([\d,]+) distinct states? found/.exec(body)?.[1];
      if (n) states = Number(n.replaceAll(",", ""));
    }
    if (m[2] === "1" || m[2] === "4") {
      diagnostics.push(body);
      if (body.includes("Invariant AgentDocCovered ")) uncovered = true;
    }
  }
  if (p.status === 0 && complete && !diagnostics.length && states !== undefined && states > 0)
    return { states };
  const details = p.stdout
    .match(/(?:Parse Error|Semantic errors|\*\*\* Errors:)[\s\S]*?(?=@!@!@|$)/)?.[0]
    ?.trim();
  if (details) diagnostics.push(details.replaceAll(cwd + "/", ""));
  const message =
    diagnostics.join("\n") ||
    p.stderr.trim() ||
    `TLC did not complete (exit ${p.status ?? p.signal})`;
  return { error: message.slice(0, 8192), uncovered };
}

export function checkModels(repo: Repo, out: Finding[], java?: boolean): ModelResult[] {
  const folder = join(repo.cfg.docsDir, "models");
  const files = new Set(repo.files.filter((f) => f.startsWith(folder + "/")));
  const pairs = [...files].filter((f) => f.endsWith(".tla") && files.has(f.slice(0, -4) + ".cfg"));
  const flows = collectFlows(repo, out);
  for (const [name, flow] of flows) {
    if (!pairs.includes(join(folder, name + ".tla"))) {
      out.push({
        file: flow.file,
        line: flow.line,
        severity: "error",
        rule: "flow-model",
        message: `no matching .tla and .cfg pair for ${name} under ${folder}`,
      });
    }
  }
  if (!pairs.length) return [];
  if (!(java ?? javaAvailable())) {
    out.push({
      file: pairs[0]!,
      line: 1,
      severity: "warn",
      rule: "tlc-unchecked",
      message: `${pairs.length} model(s) unchecked because Java 11+ is unavailable`,
    });
    return pairs.map((file) => ({ file, status: "unchecked" }));
  }
  return pairs.map((file): ModelResult => {
    const name = basename(file, ".tla");
    const flow = flows.get(file.slice(folder.length + 1, -4));
    const work = mkdtempSync(join(tmpdir(), "agentdoc-tlc-"));
    let states: number | undefined;
    const fail = (message: string, rule = "tlc"): ModelResult => {
      out.push({ file, line: 1, severity: "error", rule, message });
      return { file, status: "failed", states };
    };
    try {
      if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name)) return fail("invalid TLA+ module name");
      // Isolate TLC's state files and traces. Copy sibling modules used by EXTENDS.
      for (const src of files) {
        if (
          dirname(src) === dirname(file) &&
          (src.endsWith(".tla") || src === file.slice(0, -4) + ".cfg")
        )
          copyFileSync(join(repo.root, src), join(work, basename(src)));
      }
      // Check the original model first so a documentation gap cannot mask a violation.
      const model = verify(work, name);
      if ("error" in model) return fail(model.error);
      states = model.states;
      const predicates = flow ? [...flow.predicates] : [];
      if (!predicates.length)
        return fail(
          `none of ${states} reachable states has a handler or skip reason. Document model ${name} in a flow fence`,
          "flow-uncovered",
        );
      const coverage = predicates.join(" \\/ ");
      const config = readFileSync(join(work, name + ".cfg"), "utf8");
      if (/^\s*(VIEW|SYMMETRY)\b/m.test(config))
        return fail("state coverage requires a configuration without VIEW or SYMMETRY");
      let wrapper = name + "AgentDocCoverage";
      while (files.has(join(dirname(file), wrapper + ".tla"))) wrapper += "_";
      writeFileSync(
        join(work, wrapper + ".tla"),
        `---- MODULE ${wrapper} ----\nEXTENDS ${name}\nAgentDocCovered == ${coverage}\n====\n`,
      );
      writeFileSync(join(work, wrapper + ".cfg"), config + "\nINVARIANT AgentDocCovered\n");
      const checked = verify(work, wrapper);
      if ("error" in checked) {
        if (checked.uncovered)
          return fail(
            `reachable state has no handler or skip reason in a flow fence for ${name}\n${checked.error}`,
            "flow-uncovered",
          );
        return fail(`check the predicates for ${name}: ${checked.error}`, "flow-predicate");
      }
      if (checked.states !== states)
        return fail("coverage and baseline runs explored different state counts");
      return { file, states, status: "passed" };
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
}
