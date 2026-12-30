# Design decisions

Each record states the context, the decision, the alternatives considered and the consequences. `docs/architecture.md` shows how the pieces fit together. To change a decision, edit its record and say what replaced what. `agentdoc index` rebuilds the table below from the records.

| ID | Decision | Instead of |
| --- | --- | --- |
| D1 | Structural checks stay | dropping the v1 layout rules |
| D2 | Coherence is a proved Horn checker | an LLM doc judge |
| D3 | Lean reads claims from claim fences | judging prose |
| D4 | HTML docs are free-form and routed from markdown | a required HTML skeleton, or HTML rendered from markdown |
| D5 | Check reachable states against documented handlers | a checklist of state names |
| D6 | Transfer reviewed traits with local bindings | Copying source decisions and their evidence |

## D1. Structural checks stay

Context: the v1 CLI already checks links, anchors, paths, Makefile targets, section citations, decision citations, the decision index, language mirrors, entry size, pointer files, module entries, date lines, unfilled markers, and the walk budget.

Decision: those checks stay. A claim fence is an additional input, not a replacement for them.

Alternatives:

- dropping the v1 layout rules: a Horn clause does not say whether a link resolves or an `AGENTS.md` is over 60 lines.

Consequences: `agentdoc check` still reports the structural rules. A tree with no claim fence does not start the Lean checker.

```claim
decision D1
  infer structural_checks(kept)
  at src/check.ts "export function check("
```

## D2. Coherence is a proved Horn checker

Context: a citation can resolve and still be the wrong claim. Doc A can depend on decision B, and B can state something that contradicts the section that cites it.

Decision: coherence is a ground Horn theory. The Lean executable decides it, and the proof is part of that executable. The CLI does not call an LLM.

Alternatives:

- an LLM doc judge: the verdict would not be a proof, and the CLI would be calling a model.

Consequences: predicates are whatever the fences declare. `require` is an obligation and is not itself a rule. `conclude` must follow from the named live decisions plus the section's `given` lines. A section's own `fact` lines do not discharge its `conclude`. `forbid` names an atom that must not follow. `fun` makes the last argument a value, so two values for the same keys conflict. `replaces` removes the target decision from the live theory.

```claim
fun checker() -> impl
decision D2
  infer checker(horn)
  forbid checker(llm)
  at AgentDoc/Kernel.lean "theorem saturate_iff"
  at src/claim.ts "function runLean"
```

## D3. Lean reads claims from claim fences

Context: two readers can take the same paragraph two ways. A checker cannot see that disagreement unless the claim is written as clauses.

Decision: Lean receives clauses from fences whose first info token is `claim`. Record D5 adds a separate input for state coverage. Prose, including this paragraph, is not judged. `AGENTS.md` stays a router. Decision records and architecture sections carry the fences.

Alternatives:

- judging prose: that needs a model, and the same sentence can be read two ways.

Consequences: templates and the project skill use a `text` fence for examples, so an `init` tree is not checked against the example. An unclosed claim fence is a syntax error and its body is dropped. An `at` line points a claim at code; TypeScript checks it by path and literal text, and it is not part of the theory.

```claim
decision D3
  infer formal_surface(claim_fence)
  forbid formal_surface(prose)
  at src/claim.ts "export function parseClaims"
```

## D4. HTML docs are free-form and routed from markdown

Context: markdown cannot show a UI layout or a diagram with real geometry. An HTML file can, but an agent cannot load part of one by heading, and a page that no doc points at is never read.

Decision: a file ending in `.html` under `docs/` is a doc. Its content is free-form. Markdown stays the router: every HTML doc must be reachable from a markdown doc. An element that has an `id` and a `data-ref` attribute is a reference target, and other docs cite it as `file.html#id`. HTML is checked structurally only and is never sent to the Lean checker.

Alternatives:

- a required HTML skeleton, or HTML rendered from markdown: a skeleton limits what a mockup or a diagram may contain, and a render step limits the page to what markdown can express.

Consequences: `src/html.ts` reads ids, `data-ref` targets, `href` and `src` values, `<code>` paths and visible text, and nothing else. Check reports a page nothing routes to, a link or fragment that does not resolve, a `data-ref` element with no `id`, and a target id used twice. A citation of an id without `data-ref`, a script or stylesheet loaded from a URL, and a dead fragment inside the same page are warnings. A walk counts a cited target as that element's source. `agentdoc read file.html#id` prints that source. HTML outside `docs/` is application code and is not parsed. HTML docs have no language mirrors.

```claim
decision D4
  infer html_docs(structural)
  forbid html_docs(formal)
  at src/html.ts "export function parseHtml"
  at src/check.ts "// HTML docs: content is free-form"
```

## D5. Check reachable states against documented handlers

A list of state names can stay unchanged when a new transition makes an undocumented situation reachable.

AgentDoc runs TLC on each configured model, then asks whether every reachable state satisfies at least one documented predicate. A `flow` fence links each predicate to a handler or gives a reason for skipping it. This extends D3 while keeping the Lean theory independent of the TLA+ model.

A checklist would catch spelling mistakes but could miss a new combination of variables. TLC can show the steps that reach that combination. The result depends on the configured transitions and bounds. [Replay tests](testing.md#model-replay) compare the CLI with its model.

```claim
decision D5
  infer state_coverage(tlc)
  at src/tlc.ts "function checkModels"
  at src/flow.ts "function collectFlows"
```

## D6. Transfer reviewed traits with local bindings

A source decision can mix a transferable rule with local choices. The booking fixture assigns one writer and separately selects a database. A recipient can keep the ownership rule and choose a different store.

Discovery collects passages and evidence for review. A maintainer or coding agent writes a trait fence to specify applicability, costs, typed inputs and verification. Exporting a reviewed trait preserves its source. Copying the original decision would carry over local IDs, facts and paths that have no authority in the receiving project.

Adoption binds the selected traits to local names and evidence, then checks proposed documents in memory. A plan records the target snapshot. Reapplying an unchanged transfer leaves the files alone. Changed bindings, imported content or adopted sections require review.

```claim
decision D6
  infer transfer(local_bindings)
  at src/trait.ts "function collectTraits"
  at src/adopt.ts "function makePlan"
  at src/adoption.ts "function renderAdoption"
```
