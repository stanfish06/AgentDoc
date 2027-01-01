# Testing

The testing standard for every module. Commands are `Makefile` targets run from the repo root, or the `package.json` scripts those targets call.

## Workflow

```mermaid
flowchart LR
    commit["git commit"] -->|"pre-commit hook"| staged["format and lint staged files"]
    staged --> check["make check"]
    check --> done["share the change"]
```

## Layers

| Layer | Tool | Covers | Command |
| --- | --- | --- | --- |
| docs | agentdoc, lake | links, records, claims, call stacks, proofs, TLA+ coverage, route budget | `make docs` |
| optional Mathlib | Lake, agentdoc | Mathlib theorem and a cross-file call | `make check-mathlib` |
| unit | bun test | parser, Lean findings, scaffold, CLI | `bun test` |
| types | tsc | `src/` and `test/` | `bun run typecheck` |
| lint | oxlint | `src/` and `test/` | `bun run lint` |
| format | oxfmt | `src/` and `test/` | `bun run fmt:check` |
| package | npm, node | host and registry tarballs run Lean and TLC | `make pack` |

## End-to-end flows

| Flow | Passes when |
| --- | --- |
| self-check | `make check` exits 0 on this repo |
| npm install | with only Node on `PATH`, a valid claim passes and a contradiction returns a `forbid` finding with exit 1 |
| Java unavailable | each invocation warns once on stderr, JSON stays parseable and `check` marks models unchecked while still evaluating claims |
| TLA+ | `check` rejects pending states, accepts the three documented job states and reports a counterexample for a violated invariant |
| trait transfer | a selected trait reaches the target only after preview and apply, a second application makes no changes and a conflicting writer blocks the first write |
| missing premise | a `require` whose head is not derived is reported on the section fact |
| entailment | a `conclude` that does not follow from the named decisions is reported |
| call stacks | a moved call fails at its frame, and routing around a required function through another helper fails the path constraint |
| proofs | a helper used as an entry, a proof with an admitted step, or an incorrect theorem fails with a Markdown location |
| no fence | a tree without claim, call stack or math fences starts neither Lean process |
| HTML doc | a page no markdown doc routes to, and a citation of a target that is gone, are each reported |

## Check this checkout

Run `make docs` to verify [both call stacks](callstacks.md) and [both proofs](proofs.md). The kernel proof imports the compiled `AgentDoc.Kernel` module. The file coverage proof must point to the entry of the CodeCoverage stack. `test/algorithm.test.ts` exercises incorrect anchors, missing calls, bypasses and invalid proofs in isolated projects.

## Model replay

[AgentDocCLI](models/AgentDocCLI.tla) models 44 command scenarios with and without Java. TLC explores 504 distinct states. For each of the 88 terminal outcomes, `test/self-model.test.ts` runs the real CLI against a disposable fixture and compares its exit code, Java warning and launches of the claim, graph, proof and model checkers with the prediction. This covers the modeled scenarios, not every input or filesystem error.

Run `make check` from the checkout. To replay against an installed CLI after the build, run

```bash
PATH="$HOME/.elan/bin:$PATH" AGENTDOC_TEST_CLI="$(command -v agentdoc)" bun test test/self-model.test.ts
```

When adding a command, add a scenario and transition to the model, document its predicate in the [flow fence](architecture.md#cli-state-model) and provide a concrete invocation in the test. A missing disposition should fail `agentdoc check` with `flow-uncovered`. A missing test case should fail replay.

## Environment

`make pack` needs Bun, Node 22 or later, npm, the pinned Lean toolchain and Java 11+. For all tests, `make check` needs Bun, Node, Java 11+ and Lean 4.37.1 on `PATH` via elan (`~/.elan/bin`). The docs target builds the Lean executable before `bun src/cli.ts check --walk --math`. Unit tests spawn that executable. Details are in `docs/development.md`.

## Rules

- A bug fix comes with a test that fails before the fix.
- Assertions state what a requirement, contract or domain rule requires, with inputs from fixtures. A test that copies the implementation's current output proves nothing.
- Tests that change state run against throwaway databases and services.
- A flaky test gets fixed or removed in the change that finds it; retries stay at 0.
- Generated code is tested through the code that uses it.
- A UI change is handed over with screenshots of each affected screen.
