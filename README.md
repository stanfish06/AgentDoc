# agentdoc

[![npm](https://img.shields.io/npm/v/%40stanfish06%2Fagentdoc)](https://www.npmjs.com/package/@stanfish06/agentdoc)

`agentdoc check` validates links to code and checks documentation claims with Lean. For TLA+ models, it uses TLC to find reachable states that lack a documented handler or skip reason.

### Installation

For the current CLI on macOS or Linux, [install the build tools](docs/development.md#toolchain) and run these commands from the checkout.

```bash
scripts/install.sh
export PATH="$HOME/.local/bin:$PATH"
```

The [npm release](https://www.npmjs.com/package/@stanfish06/agentdoc) at 0.3.1 predates the bundled checkers. Java 11+ is required for TLC. Without it, every invocation warns on stderr and model checks are marked unchecked.

### Quick start

```bash
agentdoc check --walk
agentdoc map
agentdoc add model JobFlow
```

`add model` creates a TLA+ pair under `docs/models/` and adds pending states to the architecture doc. [Link each state to code or explain why it is skipped](docs/models.md). Run `agentdoc check` again to see whether every reachable state is covered.

### Guides

- [CLI examples](docs/usage.md) cover scaffolding, JSON output and HTML references.
- [AgentDoc’s own CLI model](docs/architecture.md#cli-state-model) links commands to their handlers.
- [Development](docs/development.md) and [testing](docs/testing.md) cover building, packaging and replaying the model.
