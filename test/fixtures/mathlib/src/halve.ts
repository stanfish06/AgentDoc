import { quotient } from "./quotient.ts";

export function halve(n: bigint) {
  if (n < 0n) throw new RangeError("expected a natural number");
  return quotient(n, 2n);
}
