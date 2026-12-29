# Architecture

How the parts of agentdoc fit together. The reasons are records in `docs/design.md`.

## Layout

`src/` is the TypeScript CLI, run with bun. `AgentDoc/` is the Lean 4 checker. `docs/` is this layout, and the CLI checks it. `skill/` and `templates/` are what `init` writes. `test/claim.test.ts` covers the Lean findings.

`src/cli.ts` reads the command. `src/check.ts` runs the structural rules and then `src/claim.ts`. `src/md.ts` parses markdown and `src/html.ts` parses HTML docs. `src/map.ts` lists the code files each decision, section and `AGENTS.md` points at, and warns for module folders where fewer than `mapMinPinned` (default 0.5) of the files are pinned by a file path or `at` line. A file under a cited folder only is routed. `agentdoc map` always exits 0. `AgentDoc/Check.lean` reads a theory on stdin and writes findings. `lakefile.toml` builds the checker. `agentdoc.json` names the two modules.

`skip` in `agentdoc.json` replaces the default directory list, so this repo repeats that list and adds `golden` and `fixtures`. `test/golden/` is `init` output and still contains unfilled markers. `test/fixtures/` is a separate tree; its relative `docs/` citations would otherwise resolve to this file.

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

`src/cli.ts` probes Java on every invocation. An unavailable Java 11+ runtime produces one stderr warning outside the findings report. Only `agentdoc tlc` runs the bundled TLA+ checker. It forwards arguments and the working directory to TLC and returns its exit status, or exits 2 if Java is unavailable.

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
