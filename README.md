# agentdoc

[![npm](https://img.shields.io/npm/v/%40stanfish06%2Fagentdoc)](https://www.npmjs.com/package/@stanfish06/agentdoc)

CLI that checks the structure of agent docs, and checks claim fences with a proved Horn solver. Prose stays unjudged, and a repository with no claim fence never starts the solver.

---

### Installation

From npm, with Node 22 or later, on macOS or Linux:

```bash
npm install -g @stanfish06/agentdoc
agentdoc --help
```

`npx @stanfish06/agentdoc check` runs it without installing. The npm package is one JavaScript file and does not include the Lean checker. Every structural rule and every `at` pointer is checked; a tree with a claim fence gets one `claim-unchecked` warning and its fences are left undecided. `"rules": { "claim-unchecked": "error" }` in `agentdoc.json` turns that into a failure.

From a checkout, with the Lean checker, on macOS or Linux:

```bash
scripts/install.sh
```

This builds both parts and writes a wrapper at `~/.local/bin/agentdoc`. A link that already points outside this checkout is left in place. To use the checker with the npm install, set `AGENTDOC_LEAN_EXE` to the `.lake/build/bin/agentdoc-check` file a checkout builds.

### Usage

The outputs below are from this repository. `agentdoc --help` lists every command.

**Scaffold a tree.** `init` writes the entry files, the docs, the project skill and a `Makefile`.

```console
$ agentdoc init --name demo --summary "Demo app" --module api=Go --lang en --yes
wrote   agentdoc.json
wrote   AGENTS.md
wrote   CLAUDE.md
wrote   docs/AGENTS.md
wrote   docs/CLAUDE.md
wrote   docs/architecture.md
wrote   docs/design.md
wrote   docs/testing.md
wrote   api/AGENTS.md
wrote   api/CLAUDE.md
wrote   .agents/skills/agentdoc/SKILL.md
wrote   .claude/skills/agentdoc
wrote   Makefile
```

**Check the docs.** `check` runs the structural rules, verifies `at` code pointers, and sends claim fences to the Lean checker. Any error exits 1. These five findings came from four edits: `src/` renamed to `srcs/` in `AGENTS.md`, a renamed function in an `at` line, a decision that infers what it forbids, and a section that concludes something its decision does not give.

```console
$ agentdoc check
AGENTS.md:9  error  path  path not found: srcs/
docs/architecture.md:42  error  entailment  not entailed: formal_surface(prose)
docs/design.md:42  error  conflict  conflict: checker() has values horn and llm
docs/design.md:45  error  forbid  forbidden: checker(llm)
docs/design.md:48  error  claim-at  text not found in src/claim.ts: "function runLeanChecker"
5 errors, 0 warnings
```

**Count route tokens.** `--walk` (or `walk`) adds up what an agent reads for each module: the root `AGENTS.md`, the module's `AGENTS.md`, and the sections and records it cites.

```console
$ agentdoc check --walk
0 errors, 0 warnings
ok    AgentDoc/AGENTS.md  784 tokens (budget 8000)
           273  docs/design.md records D2
           213  AGENTS.md
           158  docs/architecture.md § Coherence
           140  AgentDoc/AGENTS.md
ok    src/AGENTS.md  1015 tokens (budget 8000)
           424  docs/design.md records D1 D3
           213  AGENTS.md
           195  src/AGENTS.md
           104  docs/architecture.md § Structural checks
            79  docs/architecture.md § Formal surface
```

**Map docs to code.** `map` lists the code each decision, section and `AGENTS.md` points at. It then marks every file in a module as `pinned` (named by a file path or an `at` line), `routed` (only a folder above it is named, with how many levels up), or `none`. A folder below `mapMinPinned` in `agentdoc.json` (default 0.5) gets a warning. `map` always exits 0. This run used `mapMinPinned: 0.8`; lines marked `...` are cut.

```console
$ agentdoc map
Docs to code

  D1  docs/design.md:11
    at    src/check.ts
  D2  docs/design.md:29
    at    AgentDoc/Kernel.lean
    at    src/claim.ts
  ...
  src/AGENTS.md  src/AGENTS.md:1
    path  src/cli.ts
    path  src/check.ts
    ...

Code coverage

  src/  TypeScript, bun  7 pinned  4 routed  0 none  of 11
    pinned  check.ts     D1, docs/architecture.md § Layout, src/AGENTS.md, ...
    routed  config.ts    src/ (1 up) from AGENTS.md, docs/testing.md § Layers, ...
    ...

  AgentDoc/  Lean 4  4 pinned  0 routed  0 none  of 4
    pinned  Kernel.lean       D2, AgentDoc/AGENTS.md
    ...

warn  map-coverage  src/: 7 of 11 files pinned (64%, below 80%)
1 warnings
```

`--json` prints the same data for agents: `items` (owner, file, line, targets), `modules` (counts and one entry per file) and `warnings`.

```console
$ agentdoc map --json
{
  "minPinned": 0.5,
  "items": [
    {
      "owner": "D2",
      "file": "docs/design.md",
      "line": 29,
      "targets": [
        { "path": "AgentDoc/Kernel.lean", "dir": false, "kind": "at", "line": 46 },
        ...
  "modules": [
    {
      "path": "src",
      "stack": "TypeScript, bun",
      "counts": { "pinned": 7, "routed": 4, "none": 0 },
      "files": [
        { "path": "src/config.ts", "level": "routed", "depth": 1, "dir": "src",
          "via": ["AGENTS.md", "docs/architecture.md § Layout", "docs/testing.md § Layers"] },
        ...
  "warnings": []
}
```

**Silence a finding.** Fix the doc when the finding is right. When it is a false positive, name the rule in a comment: `agentdoc-ignore <rule>` covers its own line and the next line, and `agentdoc-ignore-file <rule>` covers the file. The comment syntax is the file's own, so it works in markdown, HTML and a `Makefile`.

```markdown
<!-- agentdoc-ignore path -->
The old layout kept handlers in `src/handlers/`.
```

`rules` in `agentdoc.json` sets a rule to `off`, `warn` or `error` for the whole tree:

```json
{ "rules": { "remote-asset": "off", "ref": "error" } }
```

**Read findings as JSON.** `check --json` prints one document with the counts and the findings; with `--walk` it adds the routes. The exit code is the same as without `--json`.

```console
$ agentdoc check --json
{
  "errors": 1,
  "warnings": 0,
  "findings": [
    {
      "file": "backend/AGENTS.md",
      "line": 11,
      "rule": "link",
      "severity": "error",
      "message": "link target not found: ../docs/tests.md"
    }
  ]
}
```

**Add an HTML doc.** Markdown routes; an `.html` file under `docs/` holds what markdown cannot show, such as a UI design. The content is free-form. `add doc --html` writes a starter page, and `check` reports it until a markdown doc routes to it.

```console
$ agentdoc add doc web-settings --html
wrote   docs/web-settings.html
note    cite docs/web-settings.html from a markdown doc; check reports an HTML doc nothing routes to
$ agentdoc check
docs/web-settings.html:1  error  orphan  no markdown doc routes to this file
docs/web-settings.html:18  error  todo  unfilled TODO(fill) marker
docs/web-settings.html:24  error  todo  unfilled TODO(fill) marker
```

An element with an `id` and a `data-ref` attribute is a reference target. Markdown cites it as `docs/web-settings.html#sidebar`, as a link, or in a section list such as "Read `docs/web-settings.html` (sidebar, toolbar)". The `data-ref` value is an optional label; citations use the `id`. `check` reports a citation whose target is gone. `read` prints one target without the rest of the page, and `--walk` counts only that element. `map` lists each target with the docs that cite it:

```console
$ agentdoc read docs/src-check-pipeline.html#citing
<section id="citing" data-ref="Citing">
      <h2>Citing</h2>
      <p>
        A reference target is any element with an id and a data-ref attribute. The id is the
        address. The data-ref value is an optional label and is never an address.
      </p>
      <pre>&lt;section id="sidebar" data-ref="Sidebar layout"&gt; ... &lt;/section&gt;</pre>
      <p>Markdown cites it by id: in a section list, as one path, or as a link.</p>
      <pre>
Read `docs/web-settings.html` (sidebar, toolbar).
The panel is `docs/web-settings.html#sidebar`.
See [the sidebar](web-settings.html#sidebar).</pre>
      <p>An agent loads one target without the rest of the page.</p>
      <pre>agentdoc read docs/web-settings.html#sidebar</pre>
    </section>
$ agentdoc map
...
HTML references

  docs/src-check-pipeline.html
    #pipeline    Pipeline    cited by docs/architecture.md, src/AGENTS.md
    #html-rules  HTML rules  cited by docs/architecture.md, src/AGENTS.md
    #citing      Citing      cited by docs/architecture.md
...
```

**Point a claim at code.** Add `at path` or `at path "text"` inside a decision or section. `check` fails when the path is gone or the file no longer contains the text.

```text
decision D2
  infer checker(horn)
  forbid checker(llm)
  at AgentDoc/Kernel.lean "theorem saturate_iff"
  at src/claim.ts "function runLean"
```

### Development

- [Development](docs/development.md)
