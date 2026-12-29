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
| docs | agentdoc, lake | links, records, claim fences, route budget | `make docs` |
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
| Java unavailable | each invocation warns once on stderr, JSON stays parseable and only `tlc` requires Java |
| TLA+ | TLC visits three distinct job states and reports a counterexample with the second configuration |
| missing premise | a `require` whose head is not derived is reported on the section fact |
| entailment | a `conclude` that does not follow from the named decisions is reported |
| no fence | a tree with no claim fence does not start the Lean checker |
| HTML doc | a page no markdown doc routes to, and a citation of a target that is gone, are each reported |

## Environment

`make pack` needs Bun, Node 22 or later, npm, the pinned Lean toolchain and Java 11+. `make check` needs bun, and Lean 4.37.1 on `PATH` via elan (`~/.elan/bin`). The docs target builds the Lean executable before `bun src/cli.ts check --walk`. Unit tests spawn that executable. Details are in `docs/development.md`.

## Rules

- A bug fix comes with a test that fails before the fix.
- Assertions state what a requirement, contract or domain rule requires, with inputs from fixtures. A test that copies the implementation's current output proves nothing.
- Tests that change state run against throwaway databases and services.
- A flaky test gets fixed or removed in the change that finds it; retries stay at 0.
- Generated code is tested through the code that uses it.
- A UI change is handed over with screenshots of each affected screen.
