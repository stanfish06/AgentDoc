---- MODULE Job ----
VARIABLE phase

Init == phase = "queued"
Next == \/ /\ phase = "queued"
           /\ phase' = "running"
        \/ /\ phase = "running"
           /\ phase' = "done"
        \/ /\ phase = "done"
           /\ UNCHANGED phase

ValidPhase == phase \in {"queued", "running", "done"}
NeverDone == phase # "done"
====
