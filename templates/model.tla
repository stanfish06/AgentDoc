---- MODULE {{name}} ----
VARIABLE phase

Queued == phase = "queued"
Running == phase = "running"
Done == phase = "done"

Init == Queued
Start == /\ Queued
         /\ phase' = "running"
Finish == /\ Running
          /\ phase' = "done"

\* A completed job is an intentional terminal state.
Next == Start \/ Finish \/ (Done /\ UNCHANGED phase)

ValidPhase == phase \in {"queued", "running", "done"}
====
