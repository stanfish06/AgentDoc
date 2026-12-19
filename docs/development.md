# Development

Toolchain and commands for this repo. `make check` is the command that runs them together.

## Toolchain

The CLI is TypeScript on bun. The checker is Lean 4.37.1, installed with elan. elan was installed with `--no-modify-path`, so a shell that does not already have it needs `~/.elan/bin` on `PATH`. The `Makefile` prepends that directory for its recipes. `lean-toolchain` pins that Lean version. There is no Mathlib dependency.

`bun install` installs the TypeScript dependencies from `bun.lock`. `lake build` writes the `agentdoc-check` executable. The CLI uses that executable when `AGENTDOC_LEAN_EXE` is unset. If the variable is set and the path is missing, check reports one error and does not decide the theory itself.

## Commands

From the repo root:

```bash
make help
make docs
make check
```

`make docs` runs `lake build`, then `bun src/cli.ts check --walk`. `make check` runs docs, then `bun test`, `bun run typecheck`, `bun run lint`, and `bun run fmt:check`.

`bun run fmt` rewrites TypeScript. `UPDATE_GOLDEN=1 bun test` rewrites `test/golden/` after a template or skill change; review that diff.

## Install

`scripts/install.sh` builds `dist/agentdoc` and the Lean executable, then writes a wrapper into `BIN_DIR` (`~/.local/bin` by default). The wrapper sets `AGENTDOC_LEAN_EXE` to this checkout's executable. If `agentdoc` in that directory is already a symlink to somewhere outside this checkout, the script exits and leaves the link in place. `AGENTDOC_INSTALL_FORCE=1` replaces it.

## Templates

Template sources use `{{fill}}`. `src/scaffold.ts` expands that token to `TODO(fill)` when it writes a new tree. A bare `TODO(fill)` in prose is an error; the same marker inside backticks is not.

`agentdoc.json` sets `skip`. A configured `skip` replaces the defaults, so the file repeats `node_modules`, `vendor`, `vendors`, `third_party`, `dist`, `build`, `target`, `.git`, and `.venv`, then adds `golden` and `fixtures`. `test/golden/` is init output and still contains the expanded marker. `test/fixtures/` is its own document tree.
