# src

TypeScript CLI. Read `docs/architecture.md` (Structural checks, Formal surface, Trait transfer, CLI state model, Verification stages) and records D1, D3 and D5 to D8 in `docs/design.md`. Before editing the HTML rules, read `docs/src-check-pipeline.html` (pipeline, html-rules) and record D4.

## Layout

- `src/cli.ts`: commands and flags
- `src/help.ts`: command usage, flags, examples and terminal formatting
- `src/check.ts`: structural rules, claims and model results
- `src/flow.ts`: state predicates, handler pointers and skip reasons
- `src/tlc.ts`: Java detection, model discovery and TLC runs
- `src/claim.ts`: fence parser, `at` code pointers and the Lean process
- `src/algorithm.ts`: call stack and math fences, design and architecture links
- `src/source.ts`, `src/callstack.ts`: source graph, anchors and Lean path checks
- `src/math.ts`: trusted proof execution, declaration checks and source diagnostics
- `src/scaffold.ts`: init, add, intake, index
- `src/md.ts`: markdown headings, links, code spans and fences
- `src/html.ts`: HTML ids, `data-ref` targets, links and `<code>` paths
- `src/refs.ts`: paths, section citations, HTML citations, decision records
- `src/walk.ts`: route token budget
- `src/discover.ts`, `src/distill.ts`: candidates and reviewed catalogs
- `src/trait.ts`: trait fences, schema, evidence and dependencies
- `src/adopt.ts`, `src/adoption.ts`: plans, local rendering, verification and apply
- `src/map.ts`: doc-to-code map and file coverage

## Rules

- When a route changes, update `docs/models/AgentDocCLI.tla`, the architecture flow and `test/self-model.test.ts` together.
- The v1 structural rules stay (D1). Only claims and call stacks start the bundled Lean checker. Only `check --math` runs proof code.
- This module parses and displays findings. It does not decide entailment (D3).
- HTML content is free-form. A new HTML rule reads what a page cites or declares, never its layout (D4).
