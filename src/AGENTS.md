# src

TypeScript CLI. Parses markdown and HTML docs, runs the structural rules, and sends claim fences to the Lean checker. Read `docs/architecture.md` (Structural checks and Formal surface) and records D1 and D3 in `docs/design.md`. Before editing the HTML rules, read `docs/src-check-pipeline.html` (pipeline, html-rules) and record D4.

## Layout

- `src/cli.ts`: commands and flags
- `src/check.ts`: structural rules, then the claim check
- `src/claim.ts`: fence parser, `at` code pointers and the Lean process
- `src/scaffold.ts`: init, add, intake, index
- `src/md.ts`: markdown headings, links, code spans and fences
- `src/html.ts`: HTML ids, `data-ref` targets, links and `<code>` paths
- `src/refs.ts`: paths, section citations, HTML citations, decision records
- `src/walk.ts`: route token budget
- `src/map.ts`: doc-to-code map and file coverage

## Rules

- The v1 structural rules stay (D1). A tree with no claim fence does not start the Lean checker.
- This module parses and displays findings. It does not decide entailment (D3).
- HTML content is free-form. A new HTML rule reads what a page cites or declares, never its layout (D4).
