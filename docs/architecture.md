# Architecture

How the parts of agentdoc fit together. The reasons are records in `docs/design.md`.

## Layout

`src/` is the TypeScript CLI, run with bun. `AgentDoc/` is the Lean 4 checker. `docs/` is this layout, and the CLI checks it. `skill/` and `templates/` are what `init` writes. `test/claim.test.ts` covers the Lean findings.

`src/cli.ts` reads the command. `src/check.ts` runs the structural rules and then `src/claim.ts`. `src/map.ts` lists the code files each decision, section and `AGENTS.md` points at, and warns for module folders where fewer than `mapMinPinned` (default 0.5) of the files are pinned by a file path or `at` line. A file under a cited folder only is routed. `agentdoc map` always exits 0. `AgentDoc/Check.lean` reads a theory on stdin and writes findings. `lakefile.toml` builds the checker. `agentdoc.json` names the two modules.

`skip` in `agentdoc.json` replaces the default directory list, so this repo repeats that list and adds `golden` and `fixtures`. `test/golden/` is `init` output and still contains unfilled markers. `test/fixtures/` is a separate tree; its relative `docs/` citations would otherwise resolve to this file.

## Structural checks

```claim
section "Structural checks"
  depends D1
  conclude structural_checks(kept)
  at src/check.ts
```

The structural rules are links, anchors, paths, Makefile targets, section citations, decision citations, the decision index, language mirrors, entry size, pointer files, module entries, date lines, unfilled markers, and the walk budget. `make docs` runs the walk after the Lean build.

## Coherence

```claim
section "Coherence"
  depends D2
  conclude checker(horn)
  at AgentDoc/Check.lean "def runCheck"
```

When a file contains a claim fence, `src/claim.ts` sends the parsed theory to the Lean executable and prints the findings it returns. A missing executable is one error. This module does not invent a verdict in TypeScript.

Clauses are range-restricted Horn. `given` is an axiom for both obligations and conclusions. A section `fact` counts for obligations only. `infer` on a live decision derives. `replaces` drops the named decision from the live theory. `fun` declares that the last argument is a value.

## Formal surface

```claim
section "Formal surface"
  depends D3
  conclude formal_surface(claim_fence)
  at src/claim.ts "unclosed claim fence"
```

The info string's first token must be `claim`. A fence tagged `claiming` is prose. An unclosed claim fence is a syntax error and its body is not part of the theory.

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
