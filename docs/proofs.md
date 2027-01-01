# Algorithm proofs

## Horn saturation

Adding rules to a ground Horn theory preserves each fact it already derives. This proof imports the [checker implementation](../AgentDoc/Kernel.lean) and applies its equivalence between saturation and derivability.

```lean math
algorithm ExtendTheory
  depends D2
  at AgentDoc/Kernel.lean "def saturate ("

  import AgentDoc.Kernel
  open AgentDoc.Kernel

  theorem extraClauses (xs ys : List Clause) (a : Atom)
      (h : a ∈ saturate xs) : a ∈ saturate (xs ++ ys) := by
    rw [saturate_iff] at *
    induction h with
    | mp c hc _ ih => exact .mp c (List.mem_append_left ys hc) ih
```

## File coverage

At the default threshold of one half, a nonempty folder meets its target when the pinned files outnumber or tie the remaining files. The proof models the count comparison. The [call stack](callstacks.md#mapping-code-coverage) links it to the TypeScript implementation.

```lean math
algorithm CoverageThreshold
  depends D8
  at src/map.ts "function docMap"
  callstack CodeCoverage

  def meetsHalf (pinned total : Nat) := total ≤ 2 * pinned

  theorem half_iff (pinned routed missing : Nat) :
      meetsHalf pinned (pinned + routed + missing) ↔ routed + missing ≤ pinned := by
    unfold meetsHalf
    omega
```

## Running a proof

Use `agentdoc check --math` only for projects you trust. Lean elaborators, tactics and Lake files can run code with your permissions. Plain `agentdoc check` checks links, anchors and call stacks, then reports the proofs as `math-unchecked`. A requested run with no compiler reports an error.

Use a `lean math` fence so GitHub displays the proof as code. Start with a unique `algorithm` name. A bare `math` fence counts as a proof only when its first nonempty line begins with `algorithm`. Other math fences remain equations.

Include one `at` line naming the entry function. Repeat `depends` for applicable design records. If you include `callstack`, its entry and the proof anchor must resolve to the same declaration. JavaScript and TypeScript accept an exact symbol or unique declaration text. Other languages need a unique literal line. A link to a non-Lean function identifies what the author modeled. Equivalence to the implementation needs its own evidence.

After the metadata, write Lean imports, definitions and at least one named theorem. Blocks compile independently. The checker rejects failed tactics, admitted proofs, new axioms and theorems relying on axioms beyond `propext`, `Classical.choice` and `Quot.sound`. Diagnostics point back to Markdown lines.

## Mathlib

With a Lake project at its root, AgentDoc runs `lake env lean` there. Build imported modules first. In a repository without Lake configuration it runs `lean` directly. The packaged checker can verify claims and call graphs without a local Lean installation.

To use Mathlib, add a matching dependency to your project's Lake configuration and import the modules the proof needs. The [example configuration](../test/fixtures/mathlib/lakefile.toml) pins the version for Lean 4.37.1. [Halving an odd number](../test/fixtures/mathlib/docs/architecture.md#halving) uses `Mathlib.Data.Nat.Init` and anchors to a two-file TypeScript implementation. Run `make check-mathlib` from this checkout to build that module and check the example.
