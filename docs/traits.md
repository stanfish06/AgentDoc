# Sharing traits

A trait packages one practice another project can adopt independently. The examples below are live exports from this repository. Each includes a way to challenge the transferred rule.

## Discover and export

Run these commands in the source project.

```sh
agentdoc distill --discover
agentdoc distill --discover --json
agentdoc distill
agentdoc distill --select storage/single-writer --json > traits.json
agentdoc distill --schema > traits.schema.json
```

Discovery surfaces active decisions with their claims and anchors, documented model dispositions, testing sections and module rules. It does not run a solver or decide which ideas generalize. To promote a candidate, add one JSON object in a `trait` fence beside the decision or in a routed guide like this one. Keep the fence in the primary language. Run `agentdoc check` to catch invalid fields, missing evidence, duplicate IDs and unresolved or cyclic requirements.

Plain `distill` writes Markdown for reading. Use `--json` for transfer. Both export reviewed traits only. Repeat `--select` to include more traits. Required IDs come first. Review the text and evidence paths before sharing. The catalog includes the project name, revision, source paths and line numbers. A dirty revision means local changes affect the selected evidence. No code files are embedded.

## Adopt in another project

Start in the receiving repository. If necessary run `agentdoc init` first. To try a preview on AgentDoc itself, use the exported catalog in this checkout.

```sh
agentdoc adopt traits.json
agentdoc adopt traits.json --select storage/single-writer --json > plan.json
```

Fill in the empty strings in the selected entry's bindings. The plan embeds the selected catalog. Use the following command to generate the same plan with inputs filled in.

```sh
agentdoc adopt traits.json --select storage/single-writer \
  --bind resource=inventory --bind owner=stock_service --bind writer=writer \
  --json > plan.json
agentdoc adopt --plan plan.json
```

Review the proposed changes. Only apply in the project where the decision belongs.

```sh
agentdoc adopt --plan plan.json --apply
agentdoc check --walk
```

Use `--bind ID:INPUT=VALUE` when two selected traits share an input name. Plan paths and catalog paths are relative to the shell's current directory. Preview shows the resolved target root. To apply, run from that root or pass its exact path with `--dir`. An invocation inside a subdirectory cannot silently write to its parent project. Run the plan again with `--json` to see complete before and after text.

The preview allocates fresh decision IDs, adds the decisions to the index and appends architecture sections named after the traits. Language mirrors receive the same prose for local translation. Only primary documents carry live claims. A changed target requires a fresh plan. Keep `agentdoc.adoptions.json` in version control for the source version, digests and local mappings. Repeating an identical adoption makes no edits. Changed source content, bindings or local sections require manual reconciliation.

## Authoring

Use a stable lowercase ID and a positive integer version. Increment the version when you change the contract. The catalog schema describes the portable object. In a source fence, evidence is optional because export always adds the fence location. Additional evidence can name a project-relative file, line, decision or section. Keep prose on single lines and place paths in evidence. Use `requires` for other trait IDs that must be adopted together. List incidental references under evidence instead.

- A `documentation` check records a practice with no solver obligation.
- A `project-test` check needs a `localReference` to a file in the destination. Run the test separately. Imported text never executes.
- A `flow` check binds both model inputs to the same local model name, such as `AgentDocCLI`. Supply its own model pair and [flow dispositions](models.md) before adopting. TLC must verify coverage.
- A `claim` check binds predicate names and constants. Declarations describe functional keys and their final value. Atoms name the predicate input and an ordered list of argument inputs. Use `infer` for decision rules and `conclude` for section obligations. Optional `forbid` lists forbidden atoms. Optional `require` lists implications with an array of premises in `body` and an atom in `head`. See [claim semantics](architecture.md#coherence).

## One write owner

The booking fixture separates write ownership from the database choice. In the inventory example, add a second section fact declaring another writer for inventory to trigger a Lean conflict. A database permissions test must separately establish who can actually write.

```trait
{
  "id": "storage/single-writer",
  "version": 1,
  "title": "Give each resource one write owner",
  "appliesWhen": "Several clients change the same data and must enforce the same rules.",
  "rule": "Route changes to each protected resource through its designated owner.",
  "cost": "Direct bulk imports must go through the owner. Independent offline writers need a reconciliation design.",
  "inputs": {
    "resource": "constant",
    "owner": "constant",
    "writer": "predicate"
  },
  "requires": [],
  "adoption": [
    "Choose the scope of ownership and the service responsible for validation.",
    "List each mutation path, including jobs and bulk imports.",
    "Route each path through the owner and test that non-owners cannot write directly."
  ],
  "check": {
    "kind": "claim",
    "declarations": [
      {
        "predicateInput": "writer",
        "keys": [
          "resource"
        ],
        "value": "owner"
      }
    ],
    "infer": [
      {
        "predicateInput": "writer",
        "argsFrom": [
          "resource",
          "owner"
        ]
      }
    ],
    "conclude": [
      {
        "predicateInput": "writer",
        "argsFrom": [
          "resource",
          "owner"
        ]
      }
    ]
  },
  "counterexample": {
    "change": "Declare a second distinct writer for the same resource.",
    "expect": "conflict"
  },
  "evidence": [
    {
      "path": "test/fixtures/mini/docs/design.md",
      "decision": "D1"
    },
    {
      "path": "test/fixtures/mini/docs/architecture.md",
      "section": "Storage"
    }
  ]
}
```

## Command coverage

```trait
{
  "id": "cli/command-coverage",
  "version": 1,
  "title": "Exercise each advertised command",
  "appliesWhen": "A CLI publishes a command inventory and has integration tests.",
  "rule": "Each advertised command needs a concrete invocation that exercises it beyond help.",
  "cost": "Tests for commands with side effects need isolated fixtures.",
  "inputs": {
    "commandInventory": "localReference",
    "invocationCases": "localReference"
  },
  "requires": [],
  "adoption": [
    "Use the advertised command inventory as the expected set.",
    "Map each scenario to its command and arguments, excluding help-only calls.",
    "Fail the coverage test for any missing command. Exercise the cases in isolated projects."
  ],
  "check": {
    "kind": "project-test"
  },
  "counterexample": {
    "change": "Advertise a new command with only a help invocation.",
    "expect": "The local coverage test identifies the missing command."
  },
  "evidence": [
    {
      "path": "test/self-model.test.ts"
    },
    {
      "path": "docs/testing.md",
      "section": "Model replay"
    }
  ]
}
```

## State coverage

```trait
{
  "id": "workflow/reachable-coverage",
  "version": 1,
  "title": "Account for each reachable state",
  "appliesWhen": "The team maintains a bounded TLA+ model with named state predicates.",
  "rule": "Every reachable state must satisfy a predicate with a local handler or an explicit reason to skip handling.",
  "cost": "Coverage depends on model fidelity and bounds. Broad predicates can hide missing cases.",
  "inputs": {
    "model": "localModelPair",
    "dispositions": "localFlowEntries"
  },
  "requires": [],
  "adoption": [
    "Identify reachable situations that call for different behavior.",
    "Bind each predicate to a local handler or justify its exception.",
    "Check the model and compare representative traces to the running system."
  ],
  "check": {
    "kind": "flow"
  },
  "counterexample": {
    "change": "Remove the only disposition covering a reachable state.",
    "expect": "flow-uncovered"
  },
  "evidence": [
    {
      "path": "docs/design.md",
      "decision": "D5"
    },
    {
      "path": "docs/architecture.md",
      "section": "CLI state model"
    },
    {
      "path": "src/tlc.ts",
      "line": 83
    }
  ]
}
```

## Keep JSON parseable

```trait
{
  "id": "cli/machine-readable-output",
  "version": 1,
  "title": "Keep diagnostics out of structured output",
  "appliesWhen": "Scripts consume a command's JSON report, including when the command finds errors.",
  "rule": "Write one complete JSON document to standard output and send runtime diagnostics to standard error.",
  "cost": "Callers that need diagnostics must capture a second stream.",
  "inputs": {"reportTest": "localReference"},
  "requires": [],
  "adoption": [
    "Capture the two streams and process exit status independently.",
    "Parse all of standard output in both passing and failing cases.",
    "Assert the expected diagnostic and report fields separately."
  ],
  "check": {"kind": "project-test"},
  "counterexample": {
    "change": "Print a dependency warning to standard output before the report.",
    "expect": "The consumer test fails to parse the report."
  },
  "evidence": [{"path": "test/cli.test.ts"}, {"path": "src/cli.ts"}]
}
```

## Replay CLI behavior

This recipe combines a command inventory with a state model. Select just command coverage to use the inventory check alone.

```trait
{
  "id": "verification/cli-model-replay",
  "version": 1,
  "title": "Compare real CLI outcomes with the state model",
  "appliesWhen": "Each command scenario can run against an isolated fixture and has a predicted outcome.",
  "rule": "Replay each modeled terminal outcome and compare observable effects with the model's prediction.",
  "cost": "The team maintains fixtures and a model. Replay time grows with the scenario count.",
  "inputs": {"replaySuite": "localReference"},
  "requires": ["cli/command-coverage", "workflow/reachable-coverage"],
  "adoption": [
    "Enumerate terminal outcomes and give each input scenario a concrete invocation.",
    "Check that every expected scenario and environment combination occurs exactly once.",
    "Run each case in isolation and compare exit status, warnings and invoked backends."
  ],
  "check": {"kind": "project-test"},
  "counterexample": {
    "change": "Return success from a failing command without changing its modeled exit status.",
    "expect": "Replay reports the scenario and mismatched exit status."
  },
  "evidence": [{"path": "test/self-model.test.ts"}, {"path": "docs/testing.md", "section": "Model replay"}]
}
```

## Optional backends

```trait
{
  "id": "verification/graceful-degradation",
  "version": 1,
  "title": "Distinguish unavailable checks from passing checks",
  "appliesWhen": "Several checks run independently and one depends on an optional runtime.",
  "rule": "Retain results from available checks and explicitly identify each check that could not run.",
  "cost": "Consumers must decide whether an unchecked result is acceptable for their release.",
  "inputs": {"fallbackTest": "localReference"},
  "requires": [],
  "adoption": [
    "Run a fixture with and without the optional runtime.",
    "Compare the unaffected results and assert that the unavailable check is marked unchecked."
  ],
  "check": {"kind": "project-test"},
  "counterexample": {
    "change": "Remove the optional runtime and report success for its check.",
    "expect": "The missing-runtime case rejects the false success."
  },
  "evidence": [{"path": "docs/architecture.md", "section": "Coherence"}, {"path": "test/flow.test.ts"}]
}
```

## Route module reading

```trait
{
  "id": "documentation/routed-reading",
  "version": 1,
  "title": "Route module readers to the decisions they need",
  "appliesWhen": "Engineers or coding agents frequently change one module within a larger repository.",
  "rule": "Keep a short module entry with links to the relevant architecture sections and decision records.",
  "cost": "Moving a section or splitting a module also requires updating its reading list.",
  "inputs": {},
  "requires": [],
  "adoption": [
    "Choose a representative change and identify the decisions that constrain it.",
    "Link those sections from the module entry.",
    "Check the route budget and replace broad references with narrower ones."
  ],
  "check": {"kind": "documentation"},
  "counterexample": {
    "change": "Replace the focused reading list with references to every full design document.",
    "expect": "Review flags irrelevant sections or the route exceeds its budget."
  },
  "evidence": [{"path": "src/AGENTS.md"}, {"path": "src/walk.ts"}]
}
```
