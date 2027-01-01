---
name: agentdoc
description: Keeps agent docs in the agentdoc layout. Use when adding modules, decisions, call stacks, Lean proofs or TLA+ models, taking in a spec or PRD, editing AGENTS.md or docs, and before committing doc changes.
---

# agentdoc

The CLI owns structure: file names, decision IDs, the decision table, pointer files. You own content. Run it from the repo root; `agentdoc --help` lists every flag.

## By task

- **New module.** Run `agentdoc add module <path> --stack "<stack>"`. Fill the module's `AGENTS.md`: one sentence of purpose, the reading list, Layout, Rules. Write the reading list as sections and record IDs, never whole files:

  ```
  Read `docs/architecture.md` (Storage, Flows) and records D2 to D5 in `docs/design.md`.
  ```

- **New decision.** Run `agentdoc add decision "<title>" --instead-of "<main alternative>"`, then fill Context, Decision, Alternatives and Consequences. To change a decision, edit its record and say what replaced what, then run `agentdoc index`. The table at the top of the design doc is generated; edit records, not the table.
- **New doc.** Run `agentdoc add doc <module>-<topic>`, then add a routing line to the module's `AGENTS.md` naming the sections to read.
- **New HTML doc.** For a UI design or a diagram that markdown cannot show, run `agentdoc add doc <module>-<topic> --html`. The content is free-form. Put an `id` and a `data-ref` attribute on each part another doc should cite; the `data-ref` value is an optional label, and citations use the `id`. Route to it from markdown, since check reports an HTML doc nothing routes to:

  ```
  Read `docs/web-settings.html` (sidebar, toolbar).
  ```

  A link or a backticked `docs/<name>.html#<id>` cites one target. `agentdoc read docs/<name>.html#<id>` prints that element only; read a target this way instead of loading the whole page. Keep scripts, styles and images local so the page opens offline.
- **Incoming spec or PRD.** Run `agentdoc intake <path>`. Fill the conflicts file it creates: what the docs say, what the spec says, the proposed change. Ask the owner to confirm each item. A confirmed item goes into the design and architecture docs and leaves the conflicts file.

## Sharing traits

Run `agentdoc distill --discover` to gather source passages and anchors. Check the implementation before generalizing a candidate. Identify the conditions that make the rule useful, one cost, the local inputs a recipient must supply and a change that would violate it. Separate independently useful decisions. Preserve source evidence in the catalog and leave local facts and exceptions to the receiving project.

Author one JSON object per `trait` fence in a primary doc. Use `agentdoc distill --schema` for the fields of each catalog entry. The fence itself supplies the first evidence location. Use stable IDs, positive integer versions and explicit required IDs. Check the source, then review both `agentdoc distill` and `agentdoc distill --json` before sharing.

In the target, inspect `agentdoc adopt traits.json`. Write `agentdoc adopt traits.json --select ID --json > plan.json` and fill each selected binding with local evidence. Preview `agentdoc adopt --plan plan.json` and review the diff before using `--apply`. Keep the adoption ledger. Translate mirror prose as needed. Run the local checks and exercise each counterexample in an isolated project. A linked test still needs to run separately.

## State models

Run `agentdoc add model JobFlow`. Replace the sample transitions and invariant in the generated TLA+ pair. In the primary architecture doc, keep the `flow` fence and replace its pending rows with entries like these.

```text
model JobFlow
handled Queued at src/worker.ts "function start"
handled Running at src/worker.ts "function execute"
skipped Done "The worker has released the lock."
```

Use named state predicates from the module. Each handler must point to an existing file and any quoted text must occur in it. Run `agentdoc check` with Java 11+ and follow any uncovered trace. A skipped state still participates in invariant checks. An unchecked model needs a Java runtime before coverage can be verified. Use `agentdoc map` to review handlers and reasons.

## Critical call stacks and proofs

Run `agentdoc add doc callstacks`. Link the page from the relevant architecture section. Replace the example with a `callstack` fence. Give each caller its direct callees, indented two spaces further. Use the declaration name in its source file.

```text
stack Batch
  depends D1
  architecture architecture.md#flows
  entry src/batch.ts "batch"
    call src/size.ts "half"
      call src/size.ts "divide"
  require batch -> divide via half
  forbid divide -> batch
```

Run `agentdoc check` to check anchors and statically resolved JavaScript and TypeScript calls. Other languages report unchecked edges. Use one `lean math` fence per algorithm. Anchor to the entry even if a helper implements the arithmetic.

```text
algorithm BatchSize
  at src/batch.ts "batch"
  callstack Batch

  theorem bound (n : Nat) : n / 2 ≤ n := by omega
```

Keep live fences in the primary language. Build local Lean imports first. Run `agentdoc check --math` only after reviewing the project and proof code. It executes Lean in the project's environment, including Mathlib if configured. Check both `proofs` and `callstacks` in the JSON report. An anchor alone cannot establish that a non-Lean implementation satisfies a theorem.

## Claim fences

The Horn checker reads claim fences. Put them in decision records and in the architecture sections they support. Keep examples in this skill and in templates inside `text` fences.

```text
fun install(agent, path) -> method
decision D2
  require install(?a, ?p, copy) => agent_rewrites(?a, ?p)
section "Install targets"
  depends D2
  fact install("cursor", "cli-config.json", copy)
  fact agent_rewrites("cursor", "cli-config.json")
  conclude install("cursor", "cli-config.json", copy)
  at src/install.ts "function installCursor"
```

`require` is an obligation: the head must already follow, and the clause is not itself a rule. `conclude` must follow from the named decisions and the section's `given` lines, not from the section's own `fact` lines. `forbid` names an atom that must not follow. `fun` declares that the last argument is a value, so two values for the same keys conflict. `at path "text"` points a decision or section at code: check fails when the path is gone or the file no longer contains the text. Add one `at` line per place a decision is implemented. `agentdoc map --json` lists which module files no doc pins; pin the ones a reader needs.

## Done when

A finding that is right gets fixed in the doc. Only a false positive gets a comment naming the rule: `agentdoc-ignore <rule>` covers its own line and the next line, `agentdoc-ignore-file <rule>` the whole file. `agentdoc check --json` prints findings as JSON.

`agentdoc check` reports 0 errors and `agentdoc check --walk` shows every module route under budget. A route over budget cites a whole file; narrow it to sections. Every `TODO(fill)` marker is replaced with content or its section is deleted.
