# Design decisions

Each record states the context, the decision, the alternatives considered and the consequences. `docs/architecture.md` shows how the pieces fit together. To change a decision, edit its record and say what replaced what. `agentdoc index` rebuilds the table below from the records.

| ID | Decision | Instead of |
| --- | --- | --- |
| D1 | Structural checks stay | dropping the v1 layout rules |
| D2 | Coherence is a proved Horn checker | an LLM doc judge |
| D3 | Claim fences are the only formal surface | judging prose |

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

Decision: coherence is a ground Horn theory. The Lean executable decides it, and the proof is part of that executable. The CLI does not call a model.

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

## D3. Claim fences are the only formal surface

Context: two readers can take the same paragraph two ways. A checker cannot see that disagreement unless the claim is written as clauses.

Decision: a fence is formal only when its info string is exactly `claim`. Prose, including this paragraph, is not judged. `AGENTS.md` stays a router. Decision records and architecture sections carry the fences.

Alternatives:

- judging prose: that needs a model, and the same sentence can be read two ways.

Consequences: templates and the project skill use a `text` fence for examples, so an `init` tree is not checked against the example. An unclosed claim fence is a syntax error and its body is dropped. An `at` line points a claim at code; TypeScript checks it by path and literal text, and it is not part of the theory.

```claim
decision D3
  infer formal_surface(claim_fence)
  forbid formal_surface(prose)
  at src/claim.ts "export function parseClaims"
```
