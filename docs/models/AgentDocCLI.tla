---- MODULE AgentDocCLI ----
\* One process, from the Java probe to the observable exit status.
VARIABLES request, java, warned, phase, code, lean, tlc
vars == <<request, java, warned, phase, code, lean, tlc>>

Checks == {"check", "checkDocsError", "checkLean", "checkConflict",
           "checkModels", "checkViolation", "checkGap", "checkOver", "adoptApply"}
WithClaims == {"checkLean", "checkConflict", "checkModels", "adoptApply"}
WithModels == {"checkModels", "checkViolation", "checkGap"}
Writes == {"init", "addModule", "addDecision", "addDoc", "addHtml",
           "addModel", "intake", "index", "installSkill"}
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
RunTLC == phase = "model"
CheckCoverage == phase = "coverage"
SkipTLC == phase = "unchecked"
CountTokens == Execute /\ request \in {"walk", "walkOver"}
MapCode == Execute /\ request = "map"
AddModule == Execute /\ request = "addModule"
AddDecision == Execute /\ request = "addDecision"
AddDoc == Execute /\ request \in {"addDoc", "addHtml"}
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
                    /\ UNCHANGED <<request, java, warned, lean, tlc>>

BeginChecks == /\ (CheckDocs \/ AdoptApply)
               /\ Move(IF request \in WithClaims THEN "lean" ELSE "afterClaims",
                       IF request = "checkDocsError" THEN 1 ELSE 0)
AfterClaims == phase = "afterClaims"
SelectModel == /\ AfterClaims
               /\ Move(IF request \notin WithModels THEN "report"
                       ELSE IF java THEN "model" ELSE "unchecked", code)
Report == phase = "report"

Next ==
  \/ /\ Probe
     /\ warned' = ~java
     /\ phase' = "dispatch"
     /\ UNCHANGED <<request, java, lean, tlc, code>>
  \/ Dispatch /\ Move("execute", code)
  \/ BeginChecks
  \/ /\ RunLean
     /\ lean' = TRUE
     /\ phase' = "afterClaims"
     /\ code' = IF request = "checkConflict" THEN 1 ELSE code
     /\ UNCHANGED <<request, java, warned, tlc>>
  \/ SelectModel
  \/ /\ RunTLC
     /\ tlc' = TRUE
     /\ phase' = IF request = "checkViolation" THEN "report" ELSE "coverage"
     /\ code' = IF request = "checkViolation" THEN 1 ELSE code
     /\ UNCHANGED <<request, java, warned, lean>>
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
OnlyChecksRunSolvers == (lean \/ tlc) => request \in Checks
CorrectBackends == Exited =>
    /\ (lean = (request \in WithClaims))
    /\ (tlc = (java /\ request \in WithModels))
RejectViolations == Exited /\
    (request \in {"checkConflict", "checkDocsError", "checkOver", "walkOver"} \/
     (java /\ request \in {"checkGap", "checkViolation"})) => code = 1
AdvisoryMap == Exited /\ request = "map" => code = 0
====
