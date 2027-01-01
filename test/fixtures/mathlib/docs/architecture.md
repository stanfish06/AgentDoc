# Architecture

## Halving

For an odd input, doubling the integer half recovers one less than the input.

```lean math
algorithm OddHalf
  at src/halve.ts "function halve"
  callstack Halving

  import Mathlib.Data.Nat.Init

  theorem odd_half (n : ℕ) (odd : n % 2 = 1) :
      2 * (n / 2) = n - 1 := by
    exact Nat.two_mul_odd_div_two odd
```
