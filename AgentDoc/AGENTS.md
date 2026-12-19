# AgentDoc

Lean 4 checker. It saturates a ground Horn theory and prints findings as JSON. Read `docs/architecture.md` (Coherence) and record D2 in `docs/design.md`.

## Layout

- `AgentDoc/Kernel.lean`: saturation and the closure proof
- `AgentDoc/Instantiate.lean`: Herbrand universe and substitution
- `AgentDoc/Check.lean`: JSON in, findings out
- `AgentDoc/Main.lean`: stdin entry

## Rules

- The checker is a proved Horn saturation, not a model call (D2). No Mathlib and no `sorry`.
- A `require` clause is an obligation. It is not an inference rule.
