# src

TypeScript CLI. Parses markdown, runs the structural rules, and sends claim fences to the Lean checker. Read `docs/architecture.md` (Structural checks and Formal surface) and records D1 and D3 in `docs/design.md`.

## Layout

- `src/cli.ts`: commands and flags
- `src/check.ts`: structural rules, then the claim check
- `src/claim.ts`: fence parser, `at` code pointers and the Lean process
- `src/scaffold.ts`: init, add, intake, index
- `src/refs.ts`: paths, section citations, decision records
- `src/walk.ts`: route token budget
- `src/map.ts`: doc-to-code map and file coverage

## Rules

- The v1 structural rules stay (D1). A tree with no claim fence does not start the Lean checker.
- This module parses and displays findings. It does not decide entailment (D3).
