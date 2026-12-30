# agentdoc

[![npm](https://img.shields.io/npm/v/%40stanfish06%2Fagentdoc)](https://www.npmjs.com/package/@stanfish06/agentdoc)

`agentdoc check` validates links to code and checks documentation claims with Lean. For TLA+ models, it uses TLC to find reachable states that lack a documented handler or skip reason.

### Installation

With Node.js 22+ on macOS or Linux (arm64 or x64), install [AgentDoc from npm](https://www.npmjs.com/package/@stanfish06/agentdoc).

```bash
npm install -g @stanfish06/agentdoc@0.5.0
```

Version 0.5.0 bundles the Lean checker and TLC. Java 11+ is required for TLC. Without it, every invocation warns on stderr and model checks are marked unchecked. See [development](docs/development.md#install) to install from source.

### Quick start

```bash
agentdoc check --walk
agentdoc map
agentdoc add model JobFlow
```

`add model` creates a TLA+ pair under `docs/models/` and adds pending states to the architecture doc. [Link each state to code or explain why it is skipped](docs/models.md). Run `agentdoc check` again to see whether every reachable state is covered.

### Share project practices

Run `agentdoc distill --discover` to review candidates. Use `agentdoc distill --json > traits.json` to export the reviewed traits. In a receiving project, `agentdoc adopt traits.json` lists available choices. [Preview a transfer and verify it locally](docs/traits.md).

### Guides

- [CLI examples](docs/usage.md) cover scaffolding, JSON output and HTML references.
- [AgentDoc’s own CLI model](docs/architecture.md#cli-state-model) links commands to their handlers.
- [Development](docs/development.md) and [testing](docs/testing.md) cover building, packaging and replaying the model.
