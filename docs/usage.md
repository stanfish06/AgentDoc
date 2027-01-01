# CLI examples

Run `agentdoc --help` to list commands. Use `agentdoc add model --help` for the model syntax. Commands use the nearest project configuration or Git root. Pass `--dir` to select a directory.

## Scaffold a project

```bash
agentdoc init --name demo --summary "Booking service" --module api=Go --lang en --yes
agentdoc add module web --stack React
agentdoc add decision "Use PostgreSQL" --instead-of MySQL
agentdoc add doc api-booking
```

Fill in the generated markers and route new docs from the relevant module entry. Run `agentdoc index` after editing decision headings. Use `agentdoc skill install` to refresh the local skill.

## Check a change

```bash
agentdoc check --walk
agentdoc check --walk --json
agentdoc walk --json
agentdoc map --json
```

`check` exits 1 for errors or a route over budget. `--walk` includes route token counts. Each route covers the root entry, a module entry and the cited sections or records. Prefer a section reference when a whole file would exceed the budget.

The JSON report contains `errors`, `warnings` and `findings`. Projects with call stacks, math blocks or model pairs also receive `callstacks`, `proofs` or `models` respectively. The walk option adds `budget` and `routes`. Java availability warnings go to stderr.

`map` groups code references by decision, section, entry file, stack, algorithm and state predicate. A file is pinned when a pointer names it directly, routed when only a parent folder is named, and untracked by docs otherwise. Folder coverage warnings are advisory.

## Link a claim to code

Place a `claim` fence in a design record. This excerpt from [the checker decision](design.md) forbids a model judge and checks that the referenced implementation still exists.

```text
decision D2
  infer checker(horn)
  forbid checker(llm)
  at AgentDoc/Kernel.lean "theorem saturate_iff"
  at src/claim.ts "function runLean"
```

See [claim syntax](architecture.md#claims) and [state coverage](models.md) for these checks.

## Check an algorithm

Create [a call stack](callstacks.md#writing-a-stack) with `agentdoc add doc callstacks`. Run `agentdoc check` to check the links and the calls. Anchor [a math block](proofs.md) to the same entry. Run `agentdoc check --math` to compile it after reviewing the project's Lean code and Lake configuration.

## Read part of a document

```bash
agentdoc read docs/architecture.md#claims
agentdoc read docs/src-check-pipeline.html#citing
```

Run `agentdoc add doc web-settings --html` to create a page for a web module. Route it from Markdown. Give each reference target an `id` and `data-ref`, then link to the ID.

```html
<section id="sidebar" data-ref="Sidebar layout">...</section>
```

A walk counts the target’s source when the route specifies a fragment.

## Configure findings

To fail CI when verification is skipped, merge these rules into the project configuration.

```json
{
  "rules": {
    "claim-unchecked": "error",
    "callstack-unchecked": "error",
    "math-unchecked": "error",
    "tlc-unchecked": "error"
  }
}
```

Adoption previews and writes validate proof anchors and report skipped proofs as warnings even under this CI configuration. They never run project proof code. Run `agentdoc check --math` separately in a trusted project.

For a false positive, `agentdoc-ignore <rule>` covers its line and the next. `agentdoc-ignore-file <rule>` applies to the whole file.

```markdown
<!-- agentdoc-ignore path -->
The old layout kept handlers in `src/handlers/`.
```
