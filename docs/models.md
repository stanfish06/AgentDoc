# Documenting reachable states

Run `agentdoc add model JobFlow` in a project with an architecture doc. AgentDoc creates the module and configuration in `docs/models/` and appends a `flow` fence to `docs/architecture.md`. It leaves an existing pair or partial pair untouched. If the architecture doc is missing, the command prints the fence to paste into a Markdown doc.

## From a model to a handler

The starter moves from `Queued` to `Running` to `Done`. Run `agentdoc check` now. It should report three pending rows. Replace them with links to your worker code and a reason for skipping the terminal state. For example, if your worker defines `start` and `execute` in a TypeScript file, the fence could read

````markdown
```flow
model JobFlow
handled Queued at src/worker.ts "function start"
handled Running at src/worker.ts "function execute"
skipped Done "The worker released the lock and no further action is required."
```
````

- A handler names an existing source file. An optional quoted string must occur literally in that file. The pointer identifies where to inspect the behavior. It does not prove the function works.
- A skip requires a quoted reason. It leaves the state in the model and preserves every invariant, deadlock and temporal check.
- A pending row fails until it is resolved. Multiple predicates can cover the same state. Each predicate needs only one disposition per model.
- `agentdoc map` lists handler locations and skip reasons. In a translated tree, keep the executable fence in the primary doc.

Run `agentdoc check` again. With the files and functions above, TLC should report three distinct states and no coverage gap.

## Discover a missing case

Try changing only the model. In `Finish`, allow the worker either to finish or to disconnect. Add the new value to `ValidPhase` and give it a terminal action for this experiment. Replace the starter definitions from `Finish` through `ValidPhase` with

```tla
Finish == /\ Running
          /\ phase' \in {"done", "disconnected"}
Disconnected == phase = "disconnected"
Next == Start \/ Finish \/ ((Done \/ Disconnected) /\ UNCHANGED phase)
ValidPhase == phase \in {"queued", "running", "done", "disconnected"}
```

Run `agentdoc check`. The trace should show `queued`, `running`, then `disconnected`. Document the new case with a row such as `handled Disconnected at src/worker.ts "function reconnect"` once the handler exists, or explain why no handler is needed. If the worker can recover, model that transition too.

## Reading failures

Run `agentdoc check --json`. The `models` array reports each discovered module, its status and the number of distinct states when available. The `findings` array includes errors and traces. Without `--json`, the CLI prints them as text.

AgentDoc first checks the original configuration. It then builds a temporary module extending the original and checks the disjunction of the documented predicates as an invariant. An uncovered state produces a trace. After fixing the first gap, rerun the command to find the next one.

For example, removing the `AddModel` handler from [AgentDoc’s own flow](architecture.md#cli-state-model) produces `flow-uncovered`. The trace starts with the `addModel` request, advances through the Java probe and dispatch, then reaches execution without a disposition.

| Rule | What to check |
| --- | --- |
| `flow-model` | The named model needs a matching module and configuration. |
| `flow-doc` | Check pending entries, duplicates, handler paths, literal anchors and skip reasons. |
| `flow-predicate` | Check the predicate names and expressions in the coverage run. |
| `flow-uncovered` | Inspect the reported state and add a handler or skip reason. |
| `tlc` | Inspect the model, configuration or checker failure. |
| `tlc-unchecked` | Install Java 11+ or fail CI by setting the rule to `error`. |

## Scope and limits

AgentDoc checks same-basename `.tla` and `.cfg` pairs under the configured docs directory’s `models/` folder. For a nested pair, use a name such as `model workers/JobFlow`. A sibling TLA+ module without a configuration can supply definitions via `EXTENDS`. Standalone config files do not start a check.

Use finite configurations and trusted models. The runner copies sibling modules and the configuration to a temporary directory. This keeps traces and state files out of the source tree but does not sandbox model execution. Each run uses one worker, a 512 MiB Java heap and a 60-second timeout. The coverage run rejects `VIEW` and `SYMMETRY` because they can merge states with different handlers.

A pass covers the reachable states of the configured model. [The replay test](testing.md#model-replay) checks a separate question, whether the real CLI behaves as that model predicts.
