# Architecture

How the parts of agentdoc fit together. The reasons are records in `docs/design.md`.

## Layout

`src/` is the TypeScript CLI, run with bun. `AgentDoc/` is the Lean 4 checker. `docs/` is this layout, and the CLI checks it. `skill/` and `templates/` are what `init` writes. `test/claim.test.ts` covers the Lean findings.

`src/cli.ts` dispatches commands and `src/help.ts` formats help. `src/check.ts` runs the structural rules, checks claims through `src/claim.ts` and checks model pairs through `src/tlc.ts`. `src/flow.ts` collects state links for both check and map. `src/md.ts` parses markdown and `src/html.ts` parses HTML docs. `src/map.ts` lists the code files each decision, section and `AGENTS.md` points at, and warns for module folders where fewer than `mapMinPinned` (default 0.5) of the files are pinned by a file path or `at` line. A file under a cited folder only is routed. `agentdoc map` always exits 0. `AgentDoc/Check.lean` reads a theory on stdin and writes findings. `lakefile.toml` builds the checker. `agentdoc.json` names the two modules.

`skip` in `agentdoc.json` replaces the default directory list, so this repo repeats that list and adds `golden` and `fixtures`. `test/golden/` is `init` output and still contains unfilled markers. `test/fixtures/` is a separate tree; its relative `docs/` citations would otherwise resolve to this file.

## Verification stages

```claim
section "Verification stages"
  depends D7
  depends D8
  conclude call_graph(source)
  conclude proofs(project_lean)
  at src/check.ts "function checkReport"
```

[Critical call stacks](callstacks.md) trace the checks through the CLI modules. `src/algorithm.ts` reads the anchors and citations for check and map. `src/source.ts` follows local JavaScript and TypeScript calls. `src/callstack.ts` sends the edges and the documented constraints to `AgentDoc/Callstack.lean` through the bundled checker.

[Algorithm proofs](proofs.md) use a separate Lean process. `src/math.ts` checks the declarations made in each block and the axioms its theorems use. The CLI reports proofs and call stacks separately from claim and model findings.

## Structural checks

```claim
section "Structural checks"
  depends D1
  conclude structural_checks(kept)
  at src/check.ts
```

The structural rules are links, anchors, paths, Makefile targets, section citations, decision citations, the decision index, language mirrors, entry size, pointer files, module entries, date lines, unfilled markers, and the walk budget. HTML docs add reference targets and remote assets (D4). The orphan rule covers every doc under `docs/`, markdown or HTML: it must be reachable from a markdown file outside `docs/` or from `docs/AGENTS.md`, directly or through other docs. A language mirror follows its primary file.

A finding is silenced in two ways. `rules` in `agentdoc.json` maps a rule name to `off`, `warn` or `error` for the whole tree. A comment holding `agentdoc-ignore <rule>` silences that rule on its own line and the next line, and `agentdoc-ignore-file <rule>` silences it for the file. Both name the rule, so a comment never hides a different finding. `agentdoc check --json` prints the findings as one JSON document. `make docs` runs the walk after the Lean build.

## HTML docs

```claim
section "HTML docs"
  depends D4
  conclude html_docs(structural)
  at src/refs.ts "export function docCites"
```

A `.html` file under `docs/` is a doc with free-form content. `docs/src-check-pipeline.html` (pipeline, html-rules, citing) draws where it enters the check and lists the rules and the citation forms.

An element with an `id` and a `data-ref` attribute is a reference target. The `id` is the address. The `data-ref` value is an optional label that `agentdoc map` prints, and it is never an address. A markdown doc cites a target three ways: a link to `file.html#id`, a backticked `file.html#id`, or the section list form with ids in the parentheses. `src/refs.ts` collects those citations for check, walk and map.

Every HTML doc must be reachable from a markdown doc, directly or through another HTML doc's `href` or `src`. `agentdoc read file.html#id` prints the target element's source, and a walk counts that source toward the route budget. `agentdoc map` lists each target with the docs that cite it.

## Coherence

```claim
section "Coherence"
  depends D2
  conclude checker(horn)
  at AgentDoc/Check.lean "def runCheck"
```

When a file contains a claim fence, `src/claim.ts` sends the parsed theory to the Lean executable and prints the findings it returns. An explicit `AGENTDOC_LEAN_EXE` takes precedence. A missing override produces a `claim-lean` error. Otherwise the CLI looks for the Lake build, a checker in the local tarball, then the platform package installed by npm. If none is available, `claim-unchecked` warns once and the claims stay undecided.

`src/cli.ts` probes Java on every invocation. An unavailable Java 11+ runtime produces one stderr warning outside the findings report. With no usable Java runtime, `agentdoc check` still checks claims and labels model pairs unchecked. See the CLI state model below.

Clauses are range-restricted Horn. `given` is an axiom for both obligations and conclusions. A section `fact` counts for obligations only. `infer` on a live decision derives. `replaces` drops the named decision from the live theory. `fun` declares that the last argument is a value.

## Formal surface

```claim
section "Formal surface"
  depends D3
  conclude formal_surface(claim_fence)
  at src/claim.ts "unclosed claim fence"
```

A Horn statement belongs in a fence whose first token is `claim`. A fence tagged `claiming` is prose. An unclosed claim fence is a syntax error and its body is excluded from the theory. Use the exact tags `callstack` for critical paths and `lean math` for Lean proofs.

## Claims

One statement per line. A `--` comment sits outside quotes. Body atoms are separated by ` and `. The arrow is `=>`.

```text
fun checker() -> impl
decision D2
  infer checker(horn)
  forbid checker(llm)
section "Coherence"
  depends D2
  conclude checker(horn)
```

The block above is a `text` fence, so check does not treat it as a claim. The live fences are in the sections above and in `docs/design.md`.

Keywords are `decision`, `section`, `depends`, `fact`, `given`, `infer`, `require`, `forbid`, `conclude`, `replaces`, `fun`, and `at`. A variable is `?name`. A bare word or a quoted string is a constant.

`at path` or `at path "text"` inside a decision or section points it at code. The path resolves like a backticked path in prose. Check reports `claim-at` when the path is missing or the file does not contain the text literally. A replaced decision's `at` lines are skipped. Lean never sees them, so a pointer adds no fact to the theory.

## Trait transfer

```claim
section "Trait transfer"
  depends D6
  conclude transfer(local_bindings)
  at src/distill.ts "function distill"
  at src/discover.ts "function discover"
```

[Sharing traits](traits.md) describes the catalog, local bindings and review process. Candidate discovery reads source passages. Export validates authored traits and follows their dependencies. A plan embeds only selected traits and their prerequisites. The renderer builds local decisions and sections in memory. The normal check and walk run against those documents before apply. Source evidence and project tests remain separate from local solver results.

## CLI state model

```claim
section "CLI state model"
  depends D5
  conclude state_coverage(tlc)
  at test/self-model.test.ts "function outcomes"
```

See [Documenting reachable states](models.md) for the fence syntax and how to read a counterexample.

[AgentDocCLI](models/AgentDocCLI.tla) and [its configuration](models/AgentDocCLI.cfg) model one invocation. The input is a command scenario and whether Java is usable. The model tracks claim checks, call graph checks, trusted proofs and TLC launches separately. It assumes each operation returns and that the process can advance. TLC checks termination under weak fairness, backend selection, warnings and exit codes.

```flow
model AgentDocCLI
handled Probe at src/tlc.ts "function javaAvailable"
handled Dispatch at src/cli.ts "function main"
handled ShowHelp at src/cli.ts "printHelp(pos)"
handled Scaffold at src/scaffold.ts "function init"
handled CheckDocs at src/check.ts "function checkReport"
handled RunLean at src/claim.ts "function runLean"
handled AfterClaims at src/check.ts "checkAlgorithms(repo"
handled RunGraph at src/callstack.ts "function checkStack"
handled AfterStacks at src/callstack.ts "checkMath(repo"
handled RunProof at src/math.ts "spawnSync("
skipped SkipProof "Without --math, validate anchors and report math-unchecked."
handled AfterProofs at src/check.ts "checkModels(repo"
handled RunTLC at src/tlc.ts "verify(work, name)"
handled CheckCoverage at src/tlc.ts "verify(work, wrapper)"
skipped SkipTLC "Without Java, record tlc-unchecked and retain the document and Lean findings."
handled Report at src/cli.ts "printFindings(findings)"
handled CountTokens at src/walk.ts "function walk"
handled Distill at src/distill.ts "function distill"
handled Discover at src/discover.ts "function discover"
handled Adopt at src/trait.ts "function decodeCatalog"
handled AdoptApply at src/adopt.ts "function adopt"
handled MapCode at src/map.ts "function docMap"
handled AddModule at src/scaffold.ts "function addModule"
handled AddDecision at src/scaffold.ts "function addDecision"
handled AddDoc at src/scaffold.ts "function addDoc"
handled AddModel at src/scaffold.ts "function addModel"
handled ReadDoc at src/cli.ts "function readPart"
handled Intake at src/scaffold.ts "function intake"
handled Index at src/scaffold.ts "function index"
handled ShowSkill at src/cli.ts "process.stdout.write(skill)"
handled InstallSkill at src/scaffold.ts "function installSkill"
handled RejectInput at src/cli.ts "process.exitCode = 2"
handled Exited at src/cli.ts "process.exitCode = main()"
```
