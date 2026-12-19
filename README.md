# agentdoc

CLI that checks the structure of agent docs, and checks claim fences with a proved Horn solver. Prose stays unjudged, and a repository with no claim fence never starts the solver.

---

### Installation

macOS or Linux, from a checkout:

```bash
scripts/install.sh
```

This writes a wrapper at `~/.local/bin/agentdoc`. A link that already points outside this checkout is left in place.

### Development

- [Development](docs/development.md)
