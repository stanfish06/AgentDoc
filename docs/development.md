# Development

Toolchain and commands for this repo. `make check` is the command that runs them together.

## Toolchain

Install Bun, Node 22+ with npm, Java 11+ and elan to run the full suite. The CLI is TypeScript on Bun. The repo includes the TLC JAR under `vendor/tla/`. The checker is Lean 4.37.1, installed with elan. elan was installed with `--no-modify-path`, so a shell that does not already have it needs `~/.elan/bin` on `PATH`. The `Makefile` prepends that directory for its recipes. `lean-toolchain` pins that Lean version. The bundled checker needs no Mathlib. The optional [Mathlib example](proofs.md#mathlib) has its own pinned Lake environment.

`bun install` installs the TypeScript dependencies from `bun.lock`. `lake build` writes the `agentdoc-check` executable. The CLI uses that executable when `AGENTDOC_LEAN_EXE` is unset. If the variable is set and the path is missing, check reports one error and does not decide the theory itself.

## Commands

From the repo root:

```bash
make help
make docs
make check
make check-mathlib
make pack
```

`make docs` runs `lake build`, then `bun src/cli.ts check --walk --math`. `make check` runs docs, then `bun test`, `bun run typecheck`, `bun run lint`, and `bun run fmt:check`.

`make check-mathlib` builds only the example's imported Mathlib module and its dependencies. The initial build requires network access. CI runs this target once on Linux after `make check`. Local `make check` leaves the example's Lake environment alone.

The bundled CLI uses the TypeScript compiler API to resolve JavaScript and TypeScript call sites. `typescript-api` supplies that API separately from the TypeScript 7 command-line type checker. The compiler loads only when a source anchor needs it.

`make pack` runs `scripts/pack-smoke.sh` with Node 22+, npm and Java 11+. It installs both package layouts offline, verifies Lean with only Node on `PATH`, then tests model scaffolding, state coverage and invariant failures through `check`. Both installations also check this repository.

`bun run fmt` rewrites TypeScript. `UPDATE_GOLDEN=1 bun test` rewrites `test/golden/` after a template or skill change; review that diff.

## Install

`scripts/install.sh` builds `dist/agentdoc` and the Lean executable, then writes a wrapper into `BIN_DIR` (`~/.local/bin` by default). The wrapper defaults `AGENTDOC_LEAN_EXE` to this checkout's executable and adds elan to the search path for trusted proofs. If `agentdoc` in that directory is already a symlink to somewhere outside this checkout, the script exits and leaves the link in place. `AGENTDOC_INSTALL_FORCE=1` replaces it.

## npm package

Run `npm pack` to build one local tarball for your machine. The prepack step bundles the Node CLI, checks the SHA-256 digest of the vendored TLA+ JAR and uses Lake to build the Lean checker. `scripts/package.ts` includes the checker sources, licenses and relinking instructions alongside the executable.

Registry releases split that tarball into the CLI with TLC and a native package for each supported platform. By default, the CLI pins the four optional packages to its own version. npm selects one by operating system and CPU. The `make pack` smoke test can save the tested pair by setting `ARTIFACT_DIR`.

Before the first registry release, configure npm trusted publishing for `@stanfish06/agentdoc` and its four native packages with suffixes `-darwin-arm64`, `-darwin-x64`, `-linux-arm64` and `-linux-x64`. Each must trust this repository and `release.yml`. Set the same new version in `package.json` and `lakefile.toml`, merge, then push the matching version tag.

`.github/workflows/ci.yml` tests the packages on all four platforms with Node 22 and 24. On a version tag, `.github/workflows/release.yml` builds and tests each pair, then publishes the native tarballs before the CLI. Publishing from the checkout root is disabled because that tarball contains only the build machine's checker.

To finish a partial release, run the release workflow again with the same `tag`. It publishes missing versions in native-first order. A native version already on npm must match the rebuilt tarball's integrity digest. A published CLI keeps its original dependency pins.

For a CLI-only release, run the release workflow manually with the existing `tag` and a published `native_version`. Each runner installs the CLI with that exact pin, compares the installed checker byte for byte with the tagged build and runs `agentdoc check --walk --math`. Only the CLI is published, and only after all four runners pass.

## GitHub Packages

After npm accepts a release, the mirror job downloads its tarballs from npm and publishes them to [GitHub Packages](https://github.com/stanfish06/AgentDoc/packages) with the job's `GITHUB_TOKEN`. It copies the four pinned checkers before the CLI and includes same-version checkers for full releases. It compares each GitHub download with npm's SHA-512 digest, including versions already on GitHub, then installs the CLI and checks the selected native dependency.

To retry only the mirror, run `gh workflow run release.yml --ref master -f tag=v0.6.0 -f mirror_only=true` with the release tag. For a CLI-only release, supply the original `native_version` too. This mode leaves npm untouched.

The public install stays `npm install -g @stanfish06/agentdoc`. Installing from GitHub requires [GitHub Packages authentication](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-npm-registry) and read access. Use `npm install -g @stanfish06/agentdoc --registry=https://npm.pkg.github.com` for that install.

## Templates

Template sources use `{{fill}}`. `src/scaffold.ts` expands that token to `TODO(fill)` when it writes a new tree. A bare `TODO(fill)` in prose is an error; the same marker inside backticks is not.

`agentdoc.json` sets `skip`. A configured `skip` replaces the defaults, so the file repeats `node_modules`, `vendor`, `vendors`, `third_party`, `dist`, `build`, `target`, `.git`, `.lake` and `.venv`, then adds `golden` and `fixtures`. `test/golden/` is init output and still contains the expanded marker. `test/fixtures/` is its own document tree.
