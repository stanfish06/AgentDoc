/-
Ground Horn saturation.

`require` clauses are not members of the clause list: a requirement whose body is
derived and whose head is not is a failed obligation, not a rule that adds the head.
-/

namespace AgentDoc.Kernel

structure Atom where
  pred : String
  args : List String
  deriving DecidableEq, Repr, BEq, ReflBEq, LawfulBEq, Inhabited

structure Clause where
  body : List Atom
  head : Atom
  deriving DecidableEq, Repr, BEq, ReflBEq, LawfulBEq, Inhabited

/-- `c` is used, and every body atom is already derived. An empty body is a fact. -/
inductive Derives (cs : List Clause) : Atom → Prop where
  | mp (c : Clause) (hc : c ∈ cs) (hb : ∀ a ∈ c.body, Derives cs a) : Derives cs c.head

def hasAtom : List Atom → Atom → Bool
  | [], _ => false
  | x :: xs, a => x == a || hasAtom xs a

theorem hasAtom_iff {fs : List Atom} {a : Atom} : hasAtom fs a = true ↔ a ∈ fs := by
  induction fs with
  | nil => simp [hasAtom]
  | cons x xs ih =>
    simp only [hasAtom, List.mem_cons, Bool.or_eq_true, beq_iff_eq, ih]
    exact or_congr eq_comm Iff.rfl

theorem hasAtom_false_iff {fs : List Atom} {a : Atom} : hasAtom fs a = false ↔ a ∉ fs := by
  constructor
  · intro hf hm
    have ht : hasAtom fs a = true := hasAtom_iff.mpr hm
    simp [hf] at ht
  · intro hm
    cases hf : hasAtom fs a with
    | false => rfl
    | true => exact absurd (hasAtom_iff.mp hf) hm

def allHave (fs : List Atom) : List Atom → Bool
  | [] => true
  | a :: as => hasAtom fs a && allHave fs as

theorem allHave_iff {fs body : List Atom} :
    allHave fs body = true ↔ ∀ a ∈ body, hasAtom fs a = true := by
  induction body with
  | nil => simp [allHave]
  | cons a as ih =>
    simp only [allHave, Bool.and_eq_true, List.mem_cons, ih]
    constructor
    · intro h b hb
      cases hb with
      | inl hb =>
        subst hb
        exact h.1
      | inr hb => exact h.2 b hb
    · intro h
      exact ⟨h a (by simp), fun b hb => h b (by simp [hb])⟩

def bodyHolds (fs : List Atom) (c : Clause) : Bool :=
  allHave fs c.body

def fires (fs : List Atom) (c : Clause) : Bool :=
  bodyHolds fs c && !hasAtom fs c.head

theorem fires_true_iff {fs : List Atom} {c : Clause} :
    fires fs c = true ↔ bodyHolds fs c = true ∧ hasAtom fs c.head = false := by
  simp [fires]

theorem fires_false_iff {fs : List Atom} {c : Clause} :
    fires fs c = false ↔ bodyHolds fs c = false ∨ hasAtom fs c.head = true := by
  cases hb : bodyHolds fs c <;> cases hh : hasAtom fs c.head <;> simp [fires, hb, hh]

/-- One left-to-right pass. A head is appended only when its body is already present. -/
def addAll : List Clause → List Atom → List Atom
  | [], fs => fs
  | c :: rest, fs =>
    if fires fs c then addAll rest (fs ++ [c.head]) else addAll rest fs

theorem addAll_prefix (cs : List Clause) (fs : List Atom) :
    ∃ extra, addAll cs fs = fs ++ extra := by
  induction cs generalizing fs with
  | nil =>
    exact ⟨[], by simp [addAll]⟩
  | cons c rest ih =>
    unfold addAll
    split
    · rename_i hfire
      obtain ⟨extra, he⟩ := ih (fs ++ [c.head])
      refine ⟨c.head :: extra, ?_⟩
      simpa [List.append_assoc] using he
    · exact ih fs

theorem addAll_eq_of_length_eq {cs : List Clause} {fs : List Atom}
    (h : (addAll cs fs).length = fs.length) : addAll cs fs = fs := by
  obtain ⟨extra, he⟩ := addAll_prefix cs fs
  have hlen : (fs ++ extra).length = fs.length := by
    rw [← he]
    exact h
  have hextra : extra.length = 0 := by
    simp only [List.length_append] at hlen
    omega
  have hempty : extra = [] := List.eq_nil_of_length_eq_zero hextra
  simpa [hempty] using he

theorem addAll_ge (cs : List Clause) (fs : List Atom) : fs.length ≤ (addAll cs fs).length := by
  obtain ⟨extra, he⟩ := addAll_prefix cs fs
  rw [he, List.length_append]
  omega

theorem length_pos_of_ne_nil {α : Type} {l : List α} (h : l ≠ []) : 0 < l.length := by
  cases l with
  | nil => exact absurd rfl h
  | cons _ _ => simp

theorem addAll_gt_of_ne {cs : List Clause} {fs : List Atom} (h : addAll cs fs ≠ fs) :
    fs.length < (addAll cs fs).length := by
  obtain ⟨extra, he⟩ := addAll_prefix cs fs
  have hne : extra ≠ [] := by
    intro hempty
    apply h
    simpa [hempty] using he
  have hpos : 0 < extra.length := length_pos_of_ne_nil hne
  have hlt : fs.length < fs.length + extra.length := Nat.lt_add_of_pos_right hpos
  simpa [he, List.length_append] using hlt

theorem length_pos_of_mem {α : Type} {a : α} {l : List α} (h : a ∈ l) : 0 < l.length := by
  cases l with
  | nil => cases h
  | cons _ _ => simp

theorem nodup_snoc {a : Atom} {fs : List Atom} (hn : fs.Nodup) (h : a ∉ fs) :
    (fs ++ [a]).Nodup := by
  rw [List.nodup_append]
  refine ⟨hn, by simp, ?_⟩
  intro x hx b hb heq
  simp only [List.mem_singleton] at hb
  subst hb
  exact h (heq ▸ hx)

theorem addAll_nodup {cs : List Clause} {fs : List Atom} (hn : fs.Nodup) : (addAll cs fs).Nodup := by
  induction cs generalizing fs with
  | nil => simpa [addAll] using hn
  | cons c rest ih =>
    unfold addAll
    split
    · rename_i hfire
      have hhead : hasAtom fs c.head = false := (fires_true_iff.mp hfire).2
      have hnotin : c.head ∉ fs := (hasAtom_false_iff.mp hhead)
      exact ih (nodup_snoc hn hnotin)
    · exact ih hn

theorem addAll_witness {cs₀ cs : List Clause} {fs : List Atom}
    (hsub : ∀ c ∈ cs, c ∈ cs₀) (hw : ∀ a ∈ fs, ∃ c ∈ cs₀, c.head = a) :
    ∀ a ∈ addAll cs fs, ∃ c ∈ cs₀, c.head = a := by
  induction cs generalizing fs with
  | nil => simpa [addAll] using hw
  | cons c rest ih =>
    intro a ha
    unfold addAll at ha
    split at ha
    · rename_i _hfire
      have hsub' : ∀ c' ∈ rest, c' ∈ cs₀ := fun c' hc' =>
        hsub c' (List.mem_cons_of_mem c hc')
      have hw' : ∀ x ∈ fs ++ [c.head], ∃ c ∈ cs₀, c.head = x := by
        intro x hx
        simp only [List.mem_append, List.mem_singleton] at hx
        cases hx with
        | inl hx => exact hw x hx
        | inr hx =>
          cases hx
          exact ⟨c, hsub c List.mem_cons_self, rfl⟩
      exact ih hsub' hw' a ha
    · have hsub' : ∀ c' ∈ rest, c' ∈ cs₀ := fun c' hc' =>
        hsub c' (List.mem_cons_of_mem c hc')
      exact ih hsub' hw a ha

theorem nodup_heads_length {cs : List Clause} {fs : List Atom} (hn : fs.Nodup)
    (hw : ∀ a ∈ fs, ∃ c ∈ cs, c.head = a) : fs.length ≤ cs.length := by
  induction fs generalizing cs with
  | nil => simp
  | cons a as ih =>
    obtain ⟨c, hcmem, hch⟩ := hw a List.mem_cons_self
    have hpair := List.nodup_cons.mp hn
    have hnotin : a ∉ as := hpair.1
    have has : as.Nodup := hpair.2
    have hw' : ∀ b ∈ as, ∃ c' ∈ cs.erase c, c'.head = b := by
      intro b hb
      obtain ⟨c', hc'mem, hc'h⟩ := hw b (List.mem_cons_of_mem a hb)
      have hne : c' ≠ c := by
        intro heq
        apply hnotin
        have hbEq : b = a := by rw [← hc'h, heq, hch]
        exact hbEq ▸ hb
      exact ⟨c', (List.mem_erase_of_ne hne).mpr hc'mem, hc'h⟩
    have ih' := ih (cs := cs.erase c) has hw'
    have hlen : (cs.erase c).length + 1 = cs.length := by
      rw [List.length_erase]
      simp only [ite_eq_left hcmem]
      have hpos : 0 < cs.length := length_pos_of_mem hcmem
      omega
    have hcons : (a :: as).length = as.length + 1 := by simp
    omega

theorem closed_of_fix {cs : List Clause} {fs : List Atom} (h : addAll cs fs = fs) :
    ∀ c ∈ cs, (∀ a ∈ c.body, hasAtom fs a = true) → hasAtom fs c.head = true := by
  induction cs generalizing fs with
  | nil =>
    intro c hc
    cases hc
  | cons c rest ih =>
    cases hf : fires fs c with
    | false =>
      have hrest : addAll rest fs = fs := by
        simpa [addAll, hf] using h
      intro c' hc' hbody
      cases hc' with
      | head =>
        have hb : bodyHolds fs c = true := by
          simpa [bodyHolds, allHave_iff] using hbody
        cases (fires_false_iff.mp hf) with
        | inl hno => simp [hno] at hb
        | inr hyes => exact hyes
      | tail _ hmem =>
        exact ih hrest c' hmem hbody
    | true =>
      have hrest : addAll rest (fs ++ [c.head]) = fs := by
        simpa [addAll, hf] using h
      obtain ⟨extra, he⟩ := addAll_prefix rest (fs ++ [c.head])
      exfalso
      have hlen : fs.length = ((fs ++ [c.head]) ++ extra).length := by
        rw [← he, hrest]
      simp only [List.length_append, List.length_singleton] at hlen
      omega

/-- Repeat the pass until a fixpoint. Each incomplete round adds at least one fresh head. -/
def go (cs : List Clause) : Nat → List Atom → List Atom
  | 0, fs => fs
  | n + 1, fs =>
    if addAll cs fs = fs then fs else go cs n (addAll cs fs)

theorem go_closed {cs : List Clause} {fuel : Nat} {fs : List Atom}
    (hlen : cs.length ≤ fs.length + fuel) (hn : fs.Nodup)
    (hw : ∀ a ∈ fs, ∃ c ∈ cs, c.head = a) :
    addAll cs (go cs fuel fs) = go cs fuel fs := by
  induction fuel generalizing fs with
  | zero =>
    simp only [go]
    have hle : fs.length ≤ cs.length := nodup_heads_length hn hw
    have _heq : fs.length = cs.length := by omega
    by_cases hfix : addAll cs fs = fs
    · exact hfix
    · have hgt := addAll_gt_of_ne hfix
      have hn' := addAll_nodup (cs := cs) (fs := fs) hn
      have hw' := addAll_witness (cs₀ := cs) (cs := cs) (fs := fs) (fun c hc => hc) hw
      have hres := nodup_heads_length hn' hw'
      omega
  | succ n ih =>
    by_cases hfix : addAll cs fs = fs
    · have hgo : go cs (n + 1) fs = fs := by
        simp only [go]
        split
        · rfl
        · rename_i hne
          exact absurd hfix hne
      simpa [hgo] using hfix
    · have hgo : go cs (n + 1) fs = go cs n (addAll cs fs) := by
        simp only [go]
        split
        · rename_i heq
          exact absurd heq hfix
        · rfl
      have hgt := addAll_gt_of_ne hfix
      have hn' := addAll_nodup (cs := cs) (fs := fs) hn
      have hw' := addAll_witness (cs₀ := cs) (cs := cs) (fs := fs) (fun c hc => hc) hw
      have hlen' : cs.length ≤ (addAll cs fs).length + n := by omega
      rw [hgo]
      exact ih hlen' hn' hw'

def saturate (cs : List Clause) : List Atom :=
  go cs cs.length []

theorem saturate_closed (cs : List Clause) : addAll cs (saturate cs) = saturate cs := by
  simpa [saturate] using
    go_closed (cs := cs) (fuel := cs.length) (fs := []) (by simp) (by simp) (by intro a ha; cases ha)

theorem saturate_closure (cs : List Clause) (c : Clause) (hc : c ∈ cs)
    (hb : ∀ a ∈ c.body, a ∈ saturate cs) : c.head ∈ saturate cs := by
  have hfix := saturate_closed cs
  have hbody : ∀ a ∈ c.body, hasAtom (saturate cs) a = true :=
    fun a ha => hasAtom_iff.mpr (hb a ha)
  have hh := closed_of_fix hfix c hc hbody
  exact hasAtom_iff.mp hh

theorem mem_of_derives {cs : List Clause} {a : Atom} (h : Derives cs a) : a ∈ saturate cs := by
  induction h with
  | mp c hc hb ih =>
    exact saturate_closure cs c hc ih

theorem addAll_deriv {cs₀ cs : List Clause} {fs : List Atom}
    (hfs : ∀ a ∈ fs, Derives cs₀ a) (hsub : ∀ c ∈ cs, c ∈ cs₀) :
    ∀ a ∈ addAll cs fs, Derives cs₀ a := by
  induction cs generalizing fs with
  | nil => simpa [addAll] using hfs
  | cons c rest ih =>
    intro a ha
    unfold addAll at ha
    split at ha
    · rename_i hfire
      have hfs' : ∀ x ∈ fs ++ [c.head], Derives cs₀ x := by
        intro x hx
        simp only [List.mem_append, List.mem_singleton] at hx
        cases hx with
        | inl hx => exact hfs x hx
        | inr hx =>
          cases hx
          refine Derives.mp c (hsub c List.mem_cons_self) ?_
          intro b hb
          have hbod : bodyHolds fs c = true := (fires_true_iff.mp hfire).1
          have hele : hasAtom fs b = true :=
            (allHave_iff.mp (by simpa [bodyHolds] using hbod)) b hb
          exact hfs b (hasAtom_iff.mp hele)
      have hsub' : ∀ c' ∈ rest, c' ∈ cs₀ := fun c' hc' =>
        hsub c' (List.mem_cons_of_mem c hc')
      exact ih hfs' hsub' a ha
    · have hsub' : ∀ c' ∈ rest, c' ∈ cs₀ := fun c' hc' =>
        hsub c' (List.mem_cons_of_mem c hc')
      exact ih hfs hsub' a ha

theorem go_sound {cs : List Clause} {fuel : Nat} {fs : List Atom}
    (hfs : ∀ a ∈ fs, Derives cs a) : ∀ a ∈ go cs fuel fs, Derives cs a := by
  induction fuel generalizing fs with
  | zero =>
    intro a ha
    simpa [go] using hfs a ha
  | succ n ih =>
    intro a ha
    by_cases hfix : addAll cs fs = fs
    · have hgo : go cs (n + 1) fs = fs := by
        simp only [go]
        split
        · rfl
        · rename_i hne
          exact absurd hfix hne
      exact hfs a (by simpa [hgo] using ha)
    · have hgo : go cs (n + 1) fs = go cs n (addAll cs fs) := by
        simp only [go]
        split
        · rename_i heq
          exact absurd heq hfix
        · rfl
      exact ih (addAll_deriv hfs (fun c hc => hc)) a (by simpa [hgo] using ha)

theorem derives_of_mem {cs : List Clause} {a : Atom} (h : a ∈ saturate cs) : Derives cs a :=
  go_sound (cs := cs) (fuel := cs.length) (fs := []) (by intro x hx; cases hx) a h

theorem saturate_iff (cs : List Clause) (a : Atom) : a ∈ saturate cs ↔ Derives cs a :=
  ⟨derives_of_mem, mem_of_derives⟩

end AgentDoc.Kernel
