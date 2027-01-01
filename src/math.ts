import { spawnSync } from "node:child_process";
import { Schema } from "effect";
import { problem, type Proof } from "./algorithm.ts";
import type { Repo } from "./repo.ts";

const Diagnostic = Schema.Struct({
  severity: Schema.String,
  data: Schema.String,
  pos: Schema.Struct({ line: Schema.Number }),
  kind: Schema.optional(Schema.String),
});
const isDiagnostic = Schema.is(Diagnostic);

const prelude = ["import Lean.Elab.Command", "import Lean.Util.CollectAxioms"];
// Inspect declarations added by this block, including transitive axioms of imported lemmas.
// A successful process alone could mean the file contained only imports or stopped early.
const audit = `open Lean in
run_cmd do
  -- Anonymous examples leave no declaration. Check their parsed tokens even
  -- when the document suppresses Lean's usual warning about placeholders.
  Elab.Command.addModuleLinter {
    name := \`agentdoc
    run := fun commands => do
      for cmd in commands do
        if let some hole := cmd.find? (fun s => s.isToken "sorry" || s.isToken "admit") then
          logErrorAt hole "unexpected proof placeholder"
  }
  let env ← getEnv
  let mut proved := false
  for (name, info) in env.constants.map₂ do
    if info.type.hasSorry || (info.value? true).any (·.hasSorry) then
      throwError "{name} contains an admitted proof"
    if let .axiomInfo _ := info then
      throwError "explicit axiom {name} in proof"
    if let .thmInfo _ := info then
      for ax in ← collectAxioms name do
        unless #[\`\`propext, \`\`Classical.choice, \`\`Quot.sound].contains ax do
          throwError "{name} depends on {ax}"
      -- Compiler-generated lemmas for structures and inductives have no source range.
      if (← findDeclarationRangesCore? name).isSome then proved := true
  unless proved do throwError "expected at least one named theorem"
  logInfo "agentdoc: proof checked"`;

/** Only an explicit check --math may run code from the repository and its Lake project. */
export function checkMath(repo: Repo, proof: Proof, enabled: boolean) {
  if (!enabled) {
    problem(
      proof,
      proof.line,
      "unchecked",
      "run check --math to compile Lean in a trusted project",
      "warn",
    );
    return;
  }
  const lake = repo.exists("lakefile.toml") || repo.exists("lakefile.lean");
  const args = ["--stdin", "--json", "-j2"];
  const input = [...prelude, ...proof.code.map((r) => r.text), audit, ""].join("\n");
  const proc = spawnSync(lake ? "lake" : "lean", lake ? ["env", "lean", ...args] : args, {
    cwd: repo.root,
    input,
    encoding: "utf8",
    timeout: 120_000,
    killSignal: "SIGKILL",
    maxBuffer: 4 << 20,
  });
  if (proc.error) {
    const missing = "code" in proc.error && proc.error.code === "ENOENT";
    problem(proof, proof.line, missing ? "unchecked" : "lean", proc.error.message);
    return;
  }

  let checked = false;
  const end = prelude.length + proof.code.length;
  for (const row of proc.stdout.split("\n")) {
    let diagnostic: unknown;
    try {
      diagnostic = JSON.parse(row);
    } catch {
      continue; // Lake progress and user output need not be JSON.
    }
    if (!isDiagnostic(diagnostic)) continue;
    const { data, kind, severity, pos } = diagnostic;
    if (severity === "information" && pos.line > end && data === "agentdoc: proof checked")
      checked = true;
    if (kind !== "hasSorry" && severity !== "error") continue;
    // Lean may insert a synthetic sorry after a tactic error. Prefer the original diagnostic.
    if (pos.line > end && proof.findings.length) continue;
    const line = proof.code[pos.line - prelude.length - 1]?.line ?? proof.line;
    problem(proof, line, "lean", data.slice(0, 8192));
  }
  if (!proof.findings.length && (proc.status !== 0 || !checked)) {
    const details = (proc.stderr.trim() || proc.stdout.trim()).slice(0, 2048);
    problem(
      proof,
      proof.line,
      "lean",
      `proof audit did not finish (${proc.status ?? proc.signal}): ${details}`,
    );
  }
}
