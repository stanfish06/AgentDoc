import AgentDoc.Kernel

/-
Variable instantiation for range-restricted Horn clauses.

A variable is assigned every constant in the problem's Herbrand universe. An empty
universe and a nonempty variable list yield no instances, which is the right vacuous case.
-/

namespace AgentDoc.Instantiate

open AgentDoc.Kernel

inductive Term where
  | var : String → Term
  | const : String → Term
  deriving DecidableEq, Repr, BEq, ReflBEq, LawfulBEq, Inhabited

structure AtomT where
  pred : String
  args : List Term
  deriving DecidableEq, Repr, BEq, Inhabited

structure ClauseT where
  body : List AtomT
  head : AtomT
  deriving DecidableEq, Repr, BEq, Inhabited

def termVars : Term → List String
  | .var v => [v]
  | .const _ => []

def atomVars (a : AtomT) : List String :=
  a.args.flatMap termVars

def bodyVars (c : ClauseT) : List String :=
  (c.body.flatMap atomVars).eraseDups

def headVars (c : ClauseT) : List String :=
  c.head.args.flatMap termVars

def hasString : List String → String → Bool
  | [], _ => false
  | x :: xs, s => x == s || hasString xs s

/-- Every variable in the head already occurs in the body. A fact with a variable fails this. -/
def rangeRestricted (c : ClauseT) : Bool :=
  (headVars c).all fun v => hasString (bodyVars c) v

def firstUnrestricted (c : ClauseT) : Option String :=
  (headVars c).find? fun v => !hasString (bodyVars c) v

def assignments (vars consts : List String) : List (List (String × String)) :=
  match vars with
  | [] => [[]]
  | v :: vs =>
    (assignments vs consts).flatMap fun asn => consts.map fun c => (v, c) :: asn

theorem assignments_sound {vars consts : List String} {asn : List (String × String)}
    (h : asn ∈ assignments vars consts) :
    asn.map Prod.fst = vars ∧ ∀ p ∈ asn, p.snd ∈ consts := by
  induction vars generalizing asn with
  | nil =>
    simp only [assignments, List.mem_singleton] at h
    subst h
    simp
  | cons v vs ih =>
    simp only [assignments, List.mem_flatMap, List.mem_map] at h
    obtain ⟨rest, hrest, c, hc, hcons⟩ := h
    have ih' := ih hrest
    cases asn with
    | nil => simp at hcons
    | cons p ps =>
      simp only [List.cons.injEq] at hcons
      obtain ⟨hp, hps⟩ := hcons
      cases p with
      | mk k val =>
        simp only [Prod.mk.injEq] at hp
        obtain ⟨hk, hv⟩ := hp
        subst hk
        subst hv
        subst hps
        refine ⟨?_, ?_⟩
        · simp [ih'.1]
        · intro q hq
          simp only [List.mem_cons] at hq
          cases hq with
          | inl hq =>
            subst hq
            exact hc
          | inr hq => exact ih'.2 q hq

theorem assignments_complete {vars consts : List String} {asn : List (String × String)}
    (hkeys : asn.map Prod.fst = vars) (hvals : ∀ p ∈ asn, p.snd ∈ consts) :
    asn ∈ assignments vars consts := by
  induction vars generalizing asn with
  | nil =>
    cases asn with
    | nil => simp [assignments]
    | cons => simp at hkeys
  | cons v vs ih =>
    cases asn with
    | nil => simp at hkeys
    | cons p rest =>
      cases p with
      | mk k val =>
        simp only [List.map, List.cons.injEq] at hkeys
        obtain ⟨hk, hrestk⟩ := hkeys
        have hc : val ∈ consts := hvals (k, val) List.mem_cons_self
        subst hk
        have hrest : rest ∈ assignments vs consts := by
          apply ih
          · exact hrestk
          · intro q hq
            exact hvals q (List.mem_cons_of_mem _ hq)
        simp only [assignments, List.mem_flatMap, List.mem_map]
        exact ⟨rest, hrest, val, hc, rfl⟩

def lookup (σ : List (String × String)) (v : String) : Option String :=
  List.lookup v σ

def applyTerm (σ : List (String × String)) : Term → Option String
  | .const s => some s
  | .var v => lookup σ v

def applyArgs (σ : List (String × String)) : List Term → Option (List String)
  | [] => some []
  | t :: ts => do
    let a ← applyTerm σ t
    let rest ← applyArgs σ ts
    pure (a :: rest)

def applyAtom (σ : List (String × String)) (a : AtomT) : Option Atom := do
  let args ← applyArgs σ a.args
  pure ⟨a.pred, args⟩

def applyClause (σ : List (String × String)) (c : ClauseT) : Option Clause := do
  let body ← c.body.mapM (applyAtom σ)
  let head ← applyAtom σ c.head
  pure ⟨body, head⟩

theorem mem_lookup {β : Type} {k : String} {v : β} {l : List (String × β)}
    (h : List.lookup k l = some v) : (k, v) ∈ l := by
  induction l with
  | nil => simp [List.lookup] at h
  | cons p ps ih =>
    cases p with
    | mk pk pv =>
      simp only [List.lookup] at h
      split at h
      · rename_i heq
        cases h
        have hk : k = pk := beq_iff_eq.mp heq
        subst hk
        exact List.mem_cons_self
      · exact List.mem_cons_of_mem (pk, pv) (ih h)

/-- A variable's substitute is one of the assignment's values, hence a member of the universe. -/
theorem applyTerm_var_mem {σ : List (String × String)} {consts : List String} {v s : String}
    (hσ : ∀ p ∈ σ, p.snd ∈ consts) (h : applyTerm σ (Term.var v) = some s) : s ∈ consts := by
  simp only [applyTerm, lookup] at h
  exact hσ (v, s) (mem_lookup h)

/-- Stop multiplying once the product would pass `cap`. Returns `none` when it does. -/
def countCap : Nat → Nat → Nat → Option Nat
  | 0, _, _ => some 1
  | n + 1, nConsts, cap => do
    let p ← countCap n nConsts cap
    let r := p * nConsts
    if r > cap then none else some r

def constsOfTerm : Term → List String
  | .var _ => []
  | .const s => [s]

def constsOfAtom (a : AtomT) : List String :=
  a.args.flatMap constsOfTerm

def constsOfClause (c : ClauseT) : List String :=
  constsOfAtom c.head ++ c.body.flatMap constsOfAtom

def groundClauses (c : ClauseT) (consts : List String) : Option (List Clause) :=
  (assignments (bodyVars c) consts).mapM (applyClause · c)

end AgentDoc.Instantiate
