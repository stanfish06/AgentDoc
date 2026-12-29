# agentdoc

CLI that checks doc structure, Lean claims and TLA+ state coverage. It never calls an LLM. Read `docs/architecture.md` (Layout and Claims) and records D1 to D5 in `docs/design.md`.

## Modules

Read a module's `AGENTS.md` before editing in it.

- `src/`: TypeScript, bun. Parses docs and claim fences.
- `AgentDoc/`: Lean 4. Decides the claim theory.

## Tasks

Run tasks through the `Makefile` from the repo root: `make help` lists the targets. Run `make check` before each commit.

The skill source is `skill/SKILL.md`. Prefer that copy over a global skill of the same name.

## Commits and pull requests

Commits use Git's configured author and committer identities, with no `Co-authored-by:` trailers for AI agents or models. Pull request descriptions do not end with a `Generated with ...` line for AI agents or models.
