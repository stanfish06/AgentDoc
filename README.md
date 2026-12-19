# agentdoc

CLI that checks the structure of agent docs, and checks claim fences with a proved Horn solver. Prose stays unjudged, and a repository with no claim fence never starts the solver.

---

### Installation

macOS or Linux, from a checkout:

```bash
scripts/install.sh
```

This writes a wrapper at `~/.local/bin/agentdoc`. A link that already points outside this checkout is left in place.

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
