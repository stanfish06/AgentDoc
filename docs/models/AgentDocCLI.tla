---- MODULE AgentDocCLI ----
\* One process, from the Java probe to the observable exit status.
VARIABLES request, java, warned, phase, code, lean, graph, math, tlc
vars == <<request, java, warned, phase, code, lean, graph, math, tlc>>

Checks == {"check", "checkDocsError", "checkLean", "checkConflict",
           "checkStack", "checkBadEdge", "checkProof", "checkBadProof", "checkUntrusted", "checkCombined",
           "checkModels", "checkViolation", "checkGap", "checkOver", "adoptApply"}
WithClaims == {"checkLean", "checkConflict", "checkModels", "adoptApply", "checkCombined"}
WithStacks == {"checkStack", "checkBadEdge", "checkCombined"}
WithMath == {"checkProof", "checkBadProof", "checkCombined"}
WithModels == {"checkModels", "checkViolation", "checkGap"}
Writes == {"init", "addModule", "addDecision", "addDoc", "addHtml",
           "addModel", "addCallstacks", "intake", "index", "installSkill"}
Misuse == {"missingDoc", "duplicateModule", "badModel", "missingSpec", "badAdd", "badCatalog"}
Requests == Checks \cup Writes \cup Misuse \cup
            {"help", "version", "bare", "unknown", "walk", "walkOver",
             "map", "distill", "discover", "adopt", "read", "readHtml", "skill"}

Init == /\ request \in Requests
        /\ java \in BOOLEAN
        /\ phase = "probe"
        /\ code = 0
        /\ warned = FALSE
        /\ lean = FALSE
        /\ graph = FALSE
        /\ math = FALSE
        /\ tlc = FALSE

\* State predicates are the names linked to handlers in architecture.md.
Probe == phase = "probe"
Dispatch == phase = "dispatch"
Execute == phase = "execute"
ShowHelp == Execute /\ request \in {"help", "version", "bare", "unknown"}
Scaffold == Execute /\ request = "init"
CheckDocs == Execute /\ request \in Checks /\ request # "adoptApply"
AdoptApply == Execute /\ request = "adoptApply"
Distill == Execute /\ request = "distill"
Discover == Execute /\ request = "discover"
Adopt == Execute /\ request = "adopt"
RunLean == phase = "lean"
RunGraph == phase = "graph"
RunProof == phase = "proof"
SkipProof == phase = "skipProof"
RunTLC == phase = "model"
CheckCoverage == phase = "coverage"
SkipTLC == phase = "unchecked"
CountTokens == Execute /\ request \in {"walk", "walkOver"}
MapCode == Execute /\ request = "map"
AddModule == Execute /\ request = "addModule"
AddDecision == Execute /\ request = "addDecision"
AddDoc == Execute /\ request \in {"addDoc", "addHtml", "addCallstacks"}
AddModel == Execute /\ request = "addModel"
ReadDoc == Execute /\ request \in {"read", "readHtml"}
Intake == Execute /\ request = "intake"
Index == Execute /\ request = "index"
ShowSkill == Execute /\ request = "skill"
InstallSkill == Execute /\ request = "installSkill"
RejectInput == Execute /\ request \in Misuse
Exited == phase = "exit"

Move(to, result) == /\ phase' = to
                    /\ code' = result
                    /\ UNCHANGED <<request, java, warned, lean, graph, math, tlc>>

BeginChecks == /\ (CheckDocs \/ AdoptApply)
               /\ Move(IF request \in WithClaims THEN "lean" ELSE "afterClaims",
                       IF request = "checkDocsError" THEN 1 ELSE 0)
AfterClaims == phase = "afterClaims"
AfterStacks == phase = "afterStacks"
AfterProofs == phase = "afterProofs"
SelectModel == /\ AfterProofs
               /\ Move(IF request \notin WithModels THEN "report"
                       ELSE IF java THEN "model" ELSE "unchecked", code)
Report == phase = "report"

Next ==
  \/ /\ Probe
     /\ warned' = ~java
     /\ phase' = "dispatch"
     /\ UNCHANGED <<request, java, lean, graph, math, tlc, code>>
  \/ Dispatch /\ Move("execute", code)
  \/ BeginChecks
  \/ /\ RunLean
     /\ lean' = TRUE
     /\ phase' = "afterClaims"
     /\ code' = IF request = "checkConflict" THEN 1 ELSE code
     /\ UNCHANGED <<request, java, warned, graph, math, tlc>>
  \/ AfterClaims /\ Move(IF request \in WithStacks THEN "graph" ELSE "afterStacks", code)
  \/ /\ RunGraph
     /\ graph' = TRUE
     /\ phase' = "afterStacks"
     /\ code' = IF request = "checkBadEdge" THEN 1 ELSE code
     /\ UNCHANGED <<request, java, warned, lean, math, tlc>>
  \/ AfterStacks /\ Move(IF request \in WithMath THEN "proof"
                         ELSE IF request = "checkUntrusted" THEN "skipProof" ELSE "afterProofs", code)
  \/ /\ RunProof
     /\ math' = TRUE
     /\ phase' = "afterProofs"
     /\ code' = IF request = "checkBadProof" THEN 1 ELSE code
     /\ UNCHANGED <<request, java, warned, lean, graph, tlc>>
  \/ SkipProof /\ Move("afterProofs", code)
  \/ SelectModel
  \/ /\ RunTLC
     /\ tlc' = TRUE
     /\ phase' = IF request = "checkViolation" THEN "report" ELSE "coverage"
     /\ code' = IF request = "checkViolation" THEN 1 ELSE code
     /\ UNCHANGED <<request, java, warned, lean, graph, math>>
  \/ CheckCoverage /\ Move("report", IF request = "checkGap" THEN 1 ELSE code)
  \/ SkipTLC /\ Move("report", code)
  \/ Report /\ Move("exit", IF request = "checkOver" THEN 1 ELSE code)
  \/ /\ Execute /\ request \notin Checks
     /\ Move("exit", CASE request \in Misuse -> 2
                        [] request \in {"bare", "unknown", "walkOver"} -> 1
                        [] OTHER -> 0)
  \/ Exited /\ UNCHANGED vars

Spec == Init /\ [][Next]_vars /\ WF_vars(Next)
Terminates == <>Exited
WarningMatchesRuntime == ~Probe => (warned = ~java)
OnlyChecksRunSolvers == (lean \/ graph \/ math \/ tlc) => request \in Checks
CorrectBackends == Exited =>
    /\ (lean = (request \in WithClaims))
    /\ (graph = (request \in WithStacks))
    /\ (math = (request \in WithMath))
    /\ (tlc = (java /\ request \in WithModels))
RejectViolations == Exited /\
    (request \in {"checkConflict", "checkBadEdge", "checkBadProof", "checkDocsError", "checkOver", "walkOver"} \/
     (java /\ request \in {"checkGap", "checkViolation"})) => code = 1
AdvisoryMap == Exited /\ request = "map" => code = 0
====
