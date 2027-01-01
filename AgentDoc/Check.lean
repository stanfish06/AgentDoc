import AgentDoc.Callstack
import AgentDoc.Instantiate
import AgentDoc.Kernel
import Lean.Data.Json

/-
Check a JSON claim theory or a call graph. A graph request keeps extracted edges
separate from the calls and path constraints the documentation asserts.

`require` is checked against the saturated global theory and is not itself a rule.
`conclude` is checked against the named decisions' `infer` clauses plus the section's
`given` premises, so a section cannot discharge its own conclusion with its own facts.
-/

namespace AgentDoc.Check

open AgentDoc.Instantiate
open AgentDoc.Kernel
open Lean hiding Term

structure Issue where
  file : String
  line : Nat
  rule : String
  message : String
  deriving Repr

structure LocAtom where
  atom : AtomT
  file : String
  line : Nat

structure LocClause where
  clause : ClauseT
  file : String
  line : Nat

structure Depend where
  id : String
  line : Nat

structure Repl where
  id : String
  file : String
  line : Nat

structure Decision where
  id : String
  file : String
  line : Nat
  replaces : List Repl
  infer : List LocClause
  require : List LocClause
  forbid : List LocAtom

/-- A documented section. `section` is a Lean keyword, so the type is `DocSection`. -/
structure DocSection where
  title : String
  file : String
  line : Nat
  depends : List Depend
  given : List LocAtom
  fact : List LocAtom
  conclude : List LocAtom

structure FunDecl where
  pred : String
  key : Nat
  file : String
  line : Nat

structure Input where
  decisions : List Decision
  sections : List DocSection
  funs : List FunDecl

structure GClause where
  clause : Clause
  file : String
  line : Nat

structure Prepared where
  clauses : List GClause
  issues : List Issue
  over : Bool

def joinSep (xs : List String) (sep : String) : String :=
  match xs with
  | [] => ""
  | x :: xs => xs.foldl (fun acc y => acc ++ sep ++ y) x

def has {α : Type} [BEq α] (a : α) (xs : List α) : Bool :=
  xs.any (· == a)

def isBare (s : String) : Bool :=
  !s.isEmpty && s.all fun c =>
    c.isAlpha || c.isDigit || c == '_' || c == '.' || c == '/' || c == ':' || c == '-'

def renderConst (s : String) : String :=
  if isBare s then s else "\"" ++ s ++ "\""

def renderAtom (a : Atom) : String :=
  if a.args.isEmpty then a.pred
  else a.pred ++ "(" ++ joinSep (a.args.map renderConst) ", " ++ ")"

def issueJson (i : Issue) : Json :=
  Json.mkObj [
    ("file", toJson i.file),
    ("line", toJson i.line),
    ("rule", toJson i.rule),
    ("message", toJson i.message)
  ]

def groundAtom? (la : LocAtom) : Sum Issue Atom :=
  if !(atomVars la.atom).isEmpty then .inl ⟨la.file, la.line, "claim-rule", "not ground"⟩
  else
    match applyAtom [] la.atom with
    | some a => .inr a
    | none => .inl ⟨la.file, la.line, "claim-rule", "not ground"⟩

def takeGround (items : List LocAtom) : List Issue × List (Atom × LocAtom) :=
  items.foldl (fun acc la =>
    match groundAtom? la with
    | .inl e => (acc.1 ++ [e], acc.2)
    | .inr a => (acc.1, acc.2 ++ [(a, la)])) ([], [])

def prepare (items : List LocClause) (consts : List String) : Prepared :=
  let rec go (rest : List LocClause) (clauses : List GClause) (issues : List Issue)
      (total : Nat) : Prepared :=
    match rest with
    | [] => ⟨clauses, issues, false⟩
    | lc :: rest =>
      if !rangeRestricted lc.clause then
        let v := (firstUnrestricted lc.clause).getD "?"
        go rest clauses
          (issues ++ [⟨lc.file, lc.line, "claim-rule", s!"not range-restricted: ?{v}"⟩]) total
      else
        let nVars := (bodyVars lc.clause).length
        match countCap nVars consts.length 20000 with
        | none =>
          ⟨clauses,
            issues ++ [⟨lc.file, lc.line, "claim-instances", "instantiation exceeds 20000"⟩], true⟩
        | some n =>
          if total + n > 20000 then
            ⟨clauses,
              issues ++ [⟨lc.file, lc.line, "claim-instances", "instantiation exceeds 20000"⟩], true⟩
          else
            match groundClauses lc.clause consts with
            | none =>
              go rest clauses
                (issues ++ [⟨lc.file, lc.line, "claim-rule", "failed to instantiate"⟩]) (total + n)
            | some gs =>
              let tagged := gs.map fun g => ⟨g, lc.file, lc.line⟩
              go rest (clauses ++ tagged) issues (total + n)
  go items [] [] 0

def deadIds (ds : List Decision) : List String :=
  (ds.flatMap fun d => d.replaces.map fun r => r.id).eraseDups

def live (ds : List Decision) : List Decision :=
  let gone := deadIds ds
  ds.filter fun d => !has d.id gone

def known (ds : List Decision) (id : String) : Bool :=
  ds.any fun d => d.id == id

def replacedBy (ds : List Decision) (id : String) : List String :=
  let gone := deadIds ds
  let ids := ds.filterMap fun d =>
    if has id (d.replaces.map fun r => r.id) && !has d.id gone then some d.id else none
  ids.mergeSort

def depIssue (ds : List Decision) (sec : DocSection) (dep : Depend) : Option Issue :=
  if !known ds dep.id then
    some ⟨sec.file, dep.line, "superseded", s!"depends on {dep.id}, unknown"⟩
  else if has dep.id (deadIds ds) then
    let rs := replacedBy ds dep.id
    let msg :=
      if rs.isEmpty then s!"depends on {dep.id}, superseded"
      else s!"depends on {dep.id}, replaced by {joinSep rs " and "}"
    some ⟨sec.file, dep.line, "superseded", msg⟩
  else none

def replacesOf (ds : List Decision) (id : String) : List Repl :=
  match ds.find? fun d => d.id == id with
  | some d => d.replaces
  | none => []

inductive Task where
  | enter : List String → List String → String → Task
  | edges : List String → List String → String → List Repl → Task

/-- Fuel-bounded search. The stack is root-first and does not yet contain `node`. -/
def step (ds : List Decision) (fuel : Nat) (tasks : List Task) : Option (List String) :=
  match fuel, tasks with
  | 0, _ => none
  | _, [] => none
  | fuel + 1, .enter stack seen node :: rest =>
    if has node stack then some ((stack.dropWhile (· != node)) ++ [node])
    else if has node seen then step ds fuel rest
    else step ds fuel (.edges stack seen node (replacesOf ds node) :: rest)
  | fuel + 1, .edges stack seen node es :: rest =>
    match es with
    | [] => step ds fuel rest
    | e :: es =>
      step ds fuel
        (.enter (stack ++ [node]) (node :: seen) e.id :: .edges stack seen node es :: rest)

def strLt (x y : String) : Bool :=
  compare x y == Ordering.lt

def minString (xs : List String) : Option String :=
  xs.foldl (fun acc x =>
    match acc with
    | none => some x
    | some y => if strLt x y then some x else some y) none

def rotateTo (target : String) : List String → List String
  | [] => []
  | xs =>
    let rec go (n : Nat) (ys : List String) : List String :=
      match n, ys with
      | _, [] => []
      | 0, ys => ys
      | n + 1, y :: ys => if y == target then y :: ys else go n (ys ++ [y])
    go xs.length xs

def closeCycle (cyc : List String) : List String :=
  let body := cyc.dropLast
  match minString body with
  | none => cyc
  | some m =>
    let spun := rotateTo m body
    spun ++ [m]

def cycleIssue (ds : List Decision) (cyc : List String) : Option Issue :=
  match cyc with
  | a :: b :: _ =>
    let msg := s!"replaces cycle: {joinSep cyc " -> "}"
    match (replacesOf ds a).find? fun r => r.id == b with
    | some r => some ⟨r.file, r.line, "superseded", msg⟩
    | none => none
  | _ => none

def cycleIssues (ds : List Decision) : List Issue :=
  ds.foldl (fun acc d =>
    match step ds 20000 [.enter [] [] d.id] with
    | none => acc
    | some raw =>
      match cycleIssue ds (closeCycle raw) with
      | none => acc
      | some i => if acc.any fun j => j.message == i.message then acc else acc ++ [i]) []

def funArityIssues (funs : List FunDecl) : List Issue :=
  funs.foldl (fun acc fn =>
    let clash := funs.any fun g => g.pred == fn.pred && g.key != fn.key
    let seen := acc.any fun i => i.file == fn.file && i.line == fn.line
    if clash && !seen then
      acc ++ [⟨fn.file, fn.line, "claim-fun",
        s!"duplicate fun {fn.pred} with a different key arity"⟩]
    else acc) []

def constsOfAtoms (as : List AtomT) : List String :=
  as.flatMap constsOfAtom

def globalConsts (ds : List Decision) (secs : List DocSection) : List String :=
  let liveDs := live ds
  let clauses :=
    (liveDs.flatMap fun d => (d.infer ++ d.require).map fun c => c.clause)
  let atoms :=
    (liveDs.flatMap fun d => d.forbid.map fun a => a.atom) ++
      (secs.flatMap fun s => (s.given ++ s.fact ++ s.conclude).map fun a => a.atom)
  (clauses.flatMap constsOfClause ++ constsOfAtoms atoms).eraseDups

def unitOf (a : Atom) (file : String) (line : Nat) : GClause :=
  ⟨⟨[], a⟩, file, line⟩

def derivedOf (cs : List GClause) : List Atom :=
  saturate (cs.map fun g => g.clause)

def factLoc (secs : List DocSection) (body : List Atom) : Option (String × Nat) :=
  secs.findSome? fun s =>
    s.fact.findSome? fun la =>
      match applyAtom [] la.atom with
      | some a => if has a body then some (la.file, la.line) else none
      | none => none

def atomLoc (secs : List DocSection) (a : Atom) (fallback : LocAtom) : String × Nat :=
  match secs.findSome? fun s =>
      s.fact.findSome? fun la =>
        match applyAtom [] la.atom with
        | some b => if b == a then some (la.file, la.line) else none
        | none => none with
  | some loc => loc
  | none => (fallback.file, fallback.line)

def requireIssues (derived : List Atom) (secs : List DocSection) (gs : List GClause) : List Issue :=
  gs.filterMap fun g =>
    let bodyOk := g.clause.body.all fun a => has a derived
    if bodyOk && !has g.clause.head derived then
      let loc := (factLoc secs g.clause.body).getD (g.file, g.line)
      some ⟨loc.1, loc.2, "require", s!"missing premise: {renderAtom g.clause.head}"⟩
    else none

def forbidIssues (derived : List Atom) (secs : List DocSection) (items : List LocAtom) : List Issue :=
  items.filterMap fun la =>
    match groundAtom? la with
    | .inl _ => none
    | .inr a =>
      if has a derived then
        let loc := atomLoc secs a la
        some ⟨loc.1, loc.2, "forbid", s!"forbidden: {renderAtom a}"⟩
      else none

def valueOf (key : Nat) (args : List String) : String :=
  (args.drop key).headD ""

def conflictIssues (funs : List FunDecl) (derived : List Atom) : List Issue :=
  funs.filterMap fun fn =>
    let atoms := derived.filter fun a => a.pred == fn.pred && a.args.length == fn.key + 1
    let keys := (atoms.map fun a => a.args.take fn.key).eraseDups
    keys.findSome? fun k =>
      let vals :=
        (atoms.filter fun a => a.args.take fn.key == k).map fun a => valueOf fn.key a.args
      let vs := vals.eraseDups
      if vs.length ≥ 2 then
        let shown :=
          if k.isEmpty then fn.pred ++ "()"
          else fn.pred ++ "(" ++ joinSep k ", " ++ ")"
        some ⟨fn.file, fn.line, "conflict",
          s!"conflict: {shown} has values {joinSep vs " and "}"⟩
      else none

def sectionConsts (infers : List LocClause) (sec : DocSection) : List String :=
  let atoms := (sec.given ++ sec.conclude).map fun a => a.atom
  ((infers.map fun c => c.clause).flatMap constsOfClause ++ constsOfAtoms atoms).eraseDups

def sectionIssues (ds : List Decision) (sec : DocSection) : List Issue :=
  let bads := sec.depends.filterMap (depIssue ds sec)
  if !bads.isEmpty then bads
  else
    let named := sec.depends.filterMap fun dep => ds.find? fun d => d.id == dep.id
    let infers := named.flatMap fun d => d.infer
    let consts := sectionConsts infers sec
    let prep := prepare infers consts
    let grounds := takeGround sec.given
    if prep.over then prep.issues ++ grounds.1
    else
      let givens := grounds.2.map fun p => unitOf p.1 p.2.file p.2.line
      let derived := derivedOf (prep.clauses ++ givens)
      let entailed := sec.conclude.filterMap fun la =>
        match groundAtom? la with
        | .inl e => some e
        | .inr a =>
          if has a derived then none
          else some ⟨la.file, la.line, "entailment", s!"not entailed: {renderAtom a}"⟩
      prep.issues ++ grounds.1 ++ entailed

def runCheck (inp : Input) : List Issue :=
  let cycles := cycleIssues inp.decisions
  let arities := funArityIssues inp.funs
  let liveDs := live inp.decisions
  let consts := globalConsts inp.decisions inp.sections
  let inferPrep := prepare (liveDs.flatMap fun d => d.infer) consts
  let requirePrep := prepare (liveDs.flatMap fun d => d.require) consts
  let factGround := takeGround (inp.sections.flatMap fun s => s.fact)
  let givenGround := takeGround (inp.sections.flatMap fun s => s.given)
  let forbidGround := takeGround (liveDs.flatMap fun d => d.forbid)
  let over := inferPrep.over || requirePrep.over
  let base := cycles ++ arities ++ inferPrep.issues ++ requirePrep.issues ++
    factGround.1 ++ givenGround.1 ++ forbidGround.1
  let saturated :=
    if over then []
    else
      let facts := (factGround.2 ++ givenGround.2).map fun p => unitOf p.1 p.2.file p.2.line
      let derived := derivedOf (inferPrep.clauses ++ facts)
      requireIssues derived inp.sections requirePrep.clauses ++
        forbidIssues derived inp.sections (liveDs.flatMap fun d => d.forbid) ++
        conflictIssues inp.funs derived
  let secs := inp.sections.flatMap (sectionIssues inp.decisions)
  base ++ saturated ++ secs

def field (j : Json) (k : String) : Except String Json :=
  j.getObjVal? k |>.mapError fun e => s!"{k}: {e}"

def fieldStr (j : Json) (k : String) : Except String String := do
  (← field j k).getStr?

def fieldNat (j : Json) (k : String) : Except String Nat := do
  (← field j k).getNat?

def fieldArr (j : Json) (k : String) : Except String (List Json) := do
  let a ← (← field j k).getArr?
  return a.toList

def parseTerm (j : Json) : Except String Term := do
  match j.getObjVal? "v" with
  | .ok v => return .var (← v.getStr?)
  | .error _ =>
    match j.getObjVal? "c" with
    | .ok c => return .const (← c.getStr?)
    | .error e => throw s!"term: {e}"

def parseAtom (j : Json) : Except String AtomT := do
  let pred ← fieldStr j "pred"
  let args ← (← fieldArr j "args").mapM parseTerm
  return ⟨pred, args⟩

def parseLocAtom (j : Json) : Except String LocAtom := do
  let atom ← parseAtom j
  return ⟨atom, ← fieldStr j "file", ← fieldNat j "line"⟩

def parseClause (j : Json) : Except String ClauseT := do
  let body ← (← fieldArr j "body").mapM parseAtom
  let head ← parseAtom (← field j "head")
  return ⟨body, head⟩

def parseLocClause (j : Json) : Except String LocClause := do
  let clause ← parseClause j
  return ⟨clause, ← fieldStr j "file", ← fieldNat j "line"⟩

def parseDepend (j : Json) : Except String Depend := do
  return ⟨← fieldStr j "id", ← fieldNat j "line"⟩

def parseRepl (j : Json) : Except String Repl := do
  return ⟨← fieldStr j "id", ← fieldStr j "file", ← fieldNat j "line"⟩

def parseDecision (j : Json) : Except String Decision := do
  return {
    id := ← fieldStr j "id"
    file := ← fieldStr j "file"
    line := ← fieldNat j "line"
    replaces := ← (← fieldArr j "replaces").mapM parseRepl
    infer := ← (← fieldArr j "infer").mapM parseLocClause
    require := ← (← fieldArr j "require").mapM parseLocClause
    forbid := ← (← fieldArr j "forbid").mapM parseLocAtom
  }

def parseSection (j : Json) : Except String DocSection := do
  return {
    title := ← fieldStr j "title"
    file := ← fieldStr j "file"
    line := ← fieldNat j "line"
    depends := ← (← fieldArr j "depends").mapM parseDepend
    given := ← (← fieldArr j "given").mapM parseLocAtom
    fact := ← (← fieldArr j "fact").mapM parseLocAtom
    conclude := ← (← fieldArr j "conclude").mapM parseLocAtom
  }

def parseFun (j : Json) : Except String FunDecl := do
  return {
    pred := ← fieldStr j "pred"
    key := ← fieldNat j "key"
    file := ← fieldStr j "file"
    line := ← fieldNat j "line"
  }

def parseInput (j : Json) : Except String Input := do
  return {
    decisions := ← (← fieldArr j "decisions").mapM parseDecision
    sections := ← (← fieldArr j "sections").mapM parseSection
    funs := ← (← fieldArr j "funs").mapM parseFun
  }

private def parseEdge (j : Json) : Except String Callstack.Edge := do
  return (← fieldStr j "from", ← fieldStr j "to")

private def stackIssues (j : Json) : Except String (List Issue) := do
  let entry ← fieldStr j "entry"
  let edges ← (← fieldArr j "edges").mapM parseEdge
  let adj := Callstack.index edges
  let fromEntry := Callstack.reachable edges entry
  let mut issues := []
  for call in ← fieldArr j "calls" do
    let (src, dst) ← parseEdge call
    let file ← fieldStr call "file"
    let line ← fieldNat call "line"
    if dst ∉ adj.getD src [] then
      issues := ⟨file, line, "callstack-edge", s!"{src} does not directly call {dst}"⟩ :: issues
    else if src != entry && src ∉ fromEntry then
      issues := ⟨file, line, "callstack-unreachable", s!"{src} is unreachable from {entry}"⟩ :: issues
  for c in ← fieldArr j "constraints" do
    let (src, dst) ← parseEdge c
    let file ← fieldStr c "file"
    let line ← fieldNat c "line"
    let via ← match c.getObjVal? "via" with
      | .ok v => some <$> v.getStr?
      | .error _ => pure none
    let targets := if src == entry then fromEntry else Callstack.reachable edges src
    match ← fieldStr c "kind" with
    | "forbid" =>
      if via.isSome then throw "forbid does not take a via node"
      if dst ∈ targets then
        issues := ⟨file, line, "callstack-forbid", s!"forbidden path from {src} to {dst}"⟩ :: issues
    | "require" =>
      if via == some src || via == some dst then throw "via must be an intermediate node"
      if dst ∉ targets then
        issues := ⟨file, line, "callstack-require", s!"no path from {src} to {dst}"⟩ :: issues
      else if let some mid := via then
        if dst ∈ Callstack.reachable (Callstack.without edges mid) src then
          issues := ⟨file, line, "callstack-require", s!"path from {src} to {dst} bypasses {mid}"⟩ :: issues
    | kind => throw s!"unknown callstack constraint: {kind}"
  return issues.reverse

private def checkRequest (j : Json) : Except String Json := do
  if let .ok stack := j.getObjVal? "callstack" then
    let issues ← stackIssues stack
    return Json.mkObj [("checked", .str "callstack"), ("issues", .arr (issues.map issueJson).toArray)]
  let issues := runCheck (← parseInput j)
  return Json.mkObj [("issues", .arr (issues.map issueJson).toArray)]

def mainIO : IO UInt32 := do
  let stdin ← IO.getStdin
  let text ← stdin.readToEnd
  match Json.parse text >>= checkRequest with
  | .error e =>
    IO.eprintln e
    return 2
  | .ok out =>
    IO.println out.compress
    return 0

end AgentDoc.Check
