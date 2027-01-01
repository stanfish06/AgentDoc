# AgentDoc

Lean 4 checker. It checks ground Horn theories and extracted call graphs and prints findings as JSON. Read `docs/architecture.md` (Coherence, Verification stages) and records D2 and D7 in `docs/design.md`.

## Layout

- `AgentDoc/Kernel.lean`: saturation and the closure proof
- `AgentDoc/Instantiate.lean`: Herbrand universe and substitution
- `AgentDoc/Callstack.lean`: reachability and required intermediates
- `AgentDoc/Check.lean`: JSON in, findings out
- `AgentDoc/Main.lean`: stdin entry

## Rules

- Keep the bundled checker independent of Mathlib. No `sorry`.
- Verify documented calls against the separately extracted graph (D7).
- A `require` clause is an obligation. It is not an inference rule.
