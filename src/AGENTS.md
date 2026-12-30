# src

TypeScript CLI. Parses markdown and HTML docs, runs the structural rules, checks claims with Lean and runs TLC. Read `docs/architecture.md` (Structural checks, Formal surface, Trait transfer, CLI state model) and records D1, D3, D5 and D6 in `docs/design.md`. Before editing the HTML rules, read `docs/src-check-pipeline.html` (pipeline, html-rules) and record D4.

## Layout

- `src/cli.ts`: commands and flags
- `src/help.ts`: command usage, flags, examples and terminal formatting
- `src/check.ts`: structural rules, claims and model results
- `src/flow.ts`: state predicates, handler pointers and skip reasons
- `src/tlc.ts`: Java detection, model discovery and TLC runs
- `src/claim.ts`: fence parser, `at` code pointers and the Lean process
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
- The v1 structural rules stay (D1). A tree with no claim fence does not start the Lean checker.
- This module parses and displays findings. It does not decide entailment (D3).
- HTML content is free-form. A new HTML rule reads what a page cites or declares, never its layout (D4).
