import Std.Data.HashMap.Lemmas
import Std.Data.HashSet.Lemmas

/- Reachability over the edges extracted from source, independent of documented calls. -/

namespace AgentDoc.Callstack

open Std

abbrev Edge := String × String
abbrev Index := HashMap String (List String)
abbrev Nodes := HashSet String

/-- The list records the intermediate frames in call order, excluding the endpoints. -/
inductive Chain (edges : List Edge) (start : String) : String → List String → Prop where
  | direct {y} : (start, y) ∈ edges → Chain edges start y []
  | step {x y xs} : Chain edges start x xs → (x, y) ∈ edges → Chain edges start y (xs ++ [x])

/-- A path contains at least one call. A path from a node to itself witnesses recursion. -/
def Path (edges : List Edge) (start y : String) : Prop :=
  ∃ xs, Chain edges start y xs

def index (edges : List Edge) : Index :=
  edges.foldr (fun e m => m.insert e.1 (e.2 :: m.getD e.1 [])) ∅

theorem adjacent_iff {edges : List Edge} {x y : String} :
    y ∈ (index edges).getD x [] ↔ (x, y) ∈ edges := by
  induction edges with
  | nil => simp [index]
  | cons e edges ih =>
    obtain ⟨s, t⟩ := e
    by_cases h : s = x
    · subst s
      simp [index] at ih ⊢
      exact or_congr Iff.rfl ih
    · simpa [index, HashMap.getD_insert, h, Ne.symm h] using ih

private def visit (adj : Index) : Nat → Nodes → List String → Nodes
  | _, seen, [] | 0, seen, _ => seen
  | n + 1, seen, x :: todo =>
    if x ∈ seen then visit adj n seen todo
    else visit adj n (seen.insert x) (adj.getD x [] ++ todo)

/-- Each edge can enqueue one callee, when its caller is visited for the first time. -/
private def remaining (edges : List Edge) (seen : Nodes) : Nat :=
  edges.countP fun e => decide (e.1 ∉ seen)

private theorem spend {seen : Nodes} {x : String} (edges : List Edge) (h : x ∉ seen) :
    remaining edges (seen.insert x) + ((index edges).getD x []).length =
    remaining edges seen := by
  induction edges with
  | nil => simp [remaining, index]
  | cons e edges ih =>
    obtain ⟨s, t⟩ := e
    by_cases hs : s = x
    · subst s
      simp [remaining, index, h] at ih ⊢
      omega
    · simp [remaining, index, List.countP_cons, HashMap.getD_insert, HashSet.mem_insert,
        hs, Ne.symm hs] at ih ⊢
      omega

private theorem visit_iff {edges : List Edge} {start : String} {fuel : Nat}
    {seen : Nodes} {todo : List String}
    (bound : remaining edges seen + todo.length ≤ fuel)
    (sound : ∀ x, x ∈ seen ∨ x ∈ todo → Path edges start x)
    (init : ∀ y, (start, y) ∈ edges → y ∈ seen ∨ y ∈ todo)
    (closed : ∀ x ∈ seen, ∀ y, (x, y) ∈ edges → y ∈ seen ∨ y ∈ todo) :
    ∀ y, y ∈ visit (index edges) fuel seen todo ↔ Path edges start y := by
  cases todo with
  | nil =>
    simp only [visit, List.not_mem_nil, or_false] at *
    intro y
    refine ⟨sound y, ?_⟩
    rintro ⟨_, hy⟩
    induction hy with
    | direct h => exact init _ h
    | step _ h ih => exact closed _ ih _ h
  | cons x todo =>
    simp only [List.mem_cons, List.length_cons] at *
    cases fuel with
    | zero => omega
    | succ n =>
      simp only [visit]
      split
      · apply visit_iff (fuel := n) (by omega) <;> grind
      · rename_i fresh
        have hx := sound x (by simp)
        apply visit_iff (fuel := n)
        · have := spend edges fresh
          rw [List.length_append]
          omega
        · intro y hy
          simp only [HashSet.mem_insert, beq_iff_eq, List.mem_append, adjacent_iff] at hy
          rcases hy with (rfl | h) | (h | h)
          · exact hx
          · exact sound _ (.inl h)
          · obtain ⟨_, chain⟩ := hx
            exact ⟨_, .step chain h⟩
          · exact sound _ (.inr (.inr h))
        · simp only [HashSet.mem_insert, beq_iff_eq, List.mem_append]
          grind
        · simp only [HashSet.mem_insert, beq_iff_eq, List.mem_append, adjacent_iff]
          grind
termination_by fuel

def reachable (edges : List Edge) (start : String) : Nodes :=
  let adj := index edges
  let todo := adj.getD start []
  visit adj (edges.length + todo.length) ∅ todo

theorem reachable_iff {edges : List Edge} {start y : String} :
    y ∈ reachable edges start ↔ Path edges start y := by
  unfold reachable
  apply visit_iff
  · simp [remaining]
  · simp only [HashSet.not_mem_empty, false_or, adjacent_iff]
    exact fun _ h => ⟨[], .direct h⟩
  · simp [adjacent_iff]
  · simp

def without (edges : List Edge) (mid : String) : List Edge :=
  edges.filter fun e => e.1 != mid && e.2 != mid

/-- Removing a frame detects a bypass precisely when some call chain omits it. -/
theorem bypass_iff {edges : List Edge} {src dst mid : String}
    (hs : src ≠ mid) (ht : dst ≠ mid) :
    dst ∈ reachable (without edges mid) src ↔
      ∃ xs, Chain edges src dst xs ∧ mid ∉ xs := by
  rw [reachable_iff]
  constructor
  · rintro ⟨xs, chain⟩
    induction chain with
    | direct h => exact ⟨[], .direct (List.mem_filter.mp h).1, by simp⟩
    | @step x y _ _ h ih =>
      simp [without] at h
      obtain ⟨xs, prev, absent⟩ := ih h.2.1
      exact ⟨_, .step prev h.1, by simp [absent, Ne.symm h.2.1]⟩
  · rintro ⟨xs, chain, absent⟩
    induction chain with
    | direct h => exact ⟨[], .direct (by simp [without, hs, ht, h])⟩
    | @step x y _ _ h ih =>
      simp only [List.mem_append, List.mem_singleton, not_or] at absent
      obtain ⟨_, prev⟩ := ih (Ne.symm absent.2) absent.1
      exact ⟨_, .step prev (by simp [without, Ne.symm absent.2, ht, h])⟩

theorem required_iff {edges : List Edge} {src dst mid : String}
    (hs : src ≠ mid) (ht : dst ≠ mid) :
    dst ∈ reachable edges src ∧ dst ∉ reachable (without edges mid) src ↔
      Path edges src dst ∧ ∀ xs, Chain edges src dst xs → mid ∈ xs := by
  rw [reachable_iff, bypass_iff hs ht]
  simp [not_and]

end AgentDoc.Callstack
