# agentdoc

[![npm](https://img.shields.io/npm/v/%40stanfish06%2Fagentdoc)](https://www.npmjs.com/package/@stanfish06/agentdoc)

AgentDoc checks links from design decisions and architecture docs to source code. Lean verifies claims, call paths and mathematical proofs, while TLC finds reachable states without a documented handler or skip reason.

### Installation

Install with Node.js 22+ on macOS or Linux (arm64 or x64).

```bash
npm install -g @stanfish06/agentdoc
```

The package includes the Lean checker for claims and call stacks, plus TLC. TLC needs Java 11+. Proofs use your local Lean toolchain.

### Check a project

```bash
agentdoc check --walk
agentdoc map
```

[Critical call stacks](docs/callstacks.md) link design decisions to architecture sections and JavaScript or TypeScript calls. In a trusted project, `agentdoc check --math` also compiles [anchored Lean proofs](docs/proofs.md) with the project's Lean environment and optional Mathlib.

### Guides

- [CLI examples](docs/usage.md) and [sharing project practices](docs/traits.md)
- [State coverage](docs/models.md) and [AgentDoc's own model](docs/architecture.md#cli-state-model)
- [Development](docs/development.md) and [testing](docs/testing.md)
