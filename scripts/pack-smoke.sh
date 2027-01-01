#!/usr/bin/env bash
# Exercise both the standalone host tarball and the two packages used by npm releases.
set -euo pipefail
cd "$(dirname "$0")/.."
repo="$PWD"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
unset AGENTDOC_LEAN_EXE
platform=$(node -p 'process.platform + "-" + process.arch')
version=$(node -p 'require("./package.json").version')
mkdir "$work/node-only"
ln -s "$(command -v node)" "$work/node-only/node"

# prepack also stages the two registry packages. Use only local tarballs for installation.
host=$(npm pack --silent --pack-destination "$work" | tail -1)
mkdir "$work/registry"
native=$(cd "dist/native/$platform" && npm pack --silent --pack-destination "$work/registry")
cli=$(cd dist/registry && npm pack --silent --pack-destination "$work/registry")
echo "packed  $platform on Node $(node --version)"
du -h "$work/$host" "$work/registry/"*.tgz

cp -R test/fixtures/mini "$work/mini"
cp -R test/fixtures/tlc "$work/tlc"
cp -R "$work/mini" "$work/valid"
cp -R "$work/mini" "$work/broken"
cat >> "$work/valid/docs/design.md" <<'MD'

```claim
decision D2
  infer store(postgres)
```
MD
cat >> "$work/broken/docs/design.md" <<'MD'

```claim
decision D2
  infer store(postgres)
  forbid store(postgres)
```
MD

check_install() (
  cd "$work"
  prefix="$work/$1"
  shift
  npm install --offline --ignore-scripts --no-audit --no-fund --prefix "$prefix" "$@"
  agentdoc="$prefix/node_modules/.bin/agentdoc"
  cli_dist="$prefix/node_modules/@stanfish06/agentdoc/dist"
  test -s "$cli_dist/typescript/LICENSE.txt"
  test -s "$cli_dist/typescript/ThirdPartyNoticeText.txt"
  if grep -Fq "$repo/node_modules/" "$cli_dist/cli.js"; then
    echo "build-machine dependency path in CLI bundle" >&2
    exit 1
  fi
  [ "$("$agentdoc" --version 2>java.log)" = "$version" ]
  test ! -s java.log || { cat java.log >&2; exit 1; }
  "$agentdoc" init --dir "$prefix/new" --name demo --summary "Demo app" --module web=React --lang en --yes >/dev/null
  (cd mini && "$agentdoc" check && "$agentdoc" read docs/web-booking.html#room-list >/dev/null)

  # The installed CLI must verify the project that built it, including its own model.
  "$agentdoc" check "$repo" --walk --math --json > "$prefix/self.json"
  node -e '
    const r = require(process.argv[1]);
    for (const key of ["callstacks", "proofs", "models"]) {
      if (!r[key]?.length || r[key].some(item => item.status !== "passed")) throw Error(JSON.stringify(r));
    }
    if (r.warnings || !r.models.some(m => m.file === "docs/models/AgentDocCLI.tla")) throw Error(JSON.stringify(r));
  ' "$prefix/self.json"

  # No Java, Lean, Lake or Bun. The warning must leave JSON on stdout intact.
  # The example promotes unchecked proofs to an error, even without --math.
  code=0
  PATH="$work/node-only" "$agentdoc" check "$repo/test/fixtures/mathlib" --json > "$prefix/node-only.json" 2> warning.log || code=$?
  test "$code" = 1
  node -e '
    const r = require(process.argv[1]);
    if (r.errors !== 1 || r.findings[0].rule !== "math-unchecked" ||
        !r.callstacks?.length || r.callstacks.some(s => s.status !== "passed") ||
        !r.proofs?.length || r.proofs.some(p => p.status !== "unchecked")) throw Error(JSON.stringify(r));
  ' "$prefix/node-only.json"
  echo "ok      bundled call graph checker ran with only Node on PATH, proof execution stayed off"
  PATH="$work/node-only" "$agentdoc" check valid --json > valid.json 2> warning.log
  grep 'Java 11+ unavailable' warning.log
  node -e 'const r = require("./valid.json"); if (r.errors || r.warnings) throw Error(JSON.stringify(r))'
  code=0
  PATH="$work/node-only" "$agentdoc" check broken --json > broken.json 2> warning.log || code=$?
  test "$code" = 1
  node -e 'const r = require("./broken.json"); if (r.errors !== 1 || r.findings[0].rule !== "forbid") throw Error(JSON.stringify(r))'
  echo "ok      installed Lean checker accepted the valid claim and rejected the contradiction"

  cp -R valid "$prefix/project"
  cd "$prefix/project"
  "$agentdoc" add model Job
  # The scaffold must stay pending until its states have real dispositions.
  code=0
  "$agentdoc" check --json > "$prefix/pending.json" || code=$?
  test "$code" = 1
  grep -q '"flow-uncovered"' "$prefix/pending.json"
  node --input-type=module <<'JS'
import {readFileSync, writeFileSync} from "node:fs";
const doc = "docs/architecture.md";
writeFileSync(doc, readFileSync(doc, "utf8")
  .replace("pending Queued", 'handled Queued at backend/src/main/java/App.java "class App"')
  .replace("pending Running", 'skipped Running "Worker owns the running job"')
  .replace("pending Done", 'skipped Done "Terminal state"'));
JS
  "$agentdoc" check --walk --json > "$prefix/verified.json"
  node -e 'const r = require(process.argv[1]); if (r.warnings || r.models[0].status !== "passed" || r.models[0].states !== 3 || !r.routes.length) throw Error(JSON.stringify(r))' "$prefix/verified.json"
  cp "$work/tlc/Job.tla" docs/models/
  cp "$work/tlc/Fail.cfg" docs/models/Job.cfg
  code=0
  "$agentdoc" check --json > "$prefix/failed.json" || code=$?
  test "$code" = 1
  grep -q 'Invariant NeverDone is violated' "$prefix/failed.json"
  echo "ok      add model, pending coverage, check --walk and failing invariant"
)
check_install standalone "$work/$host"
check_install paired "$work/registry/$cli" "$work/registry/$native"

# Preserve only tested tarballs for release jobs.
if [[ -n "${ARTIFACT_DIR:-}" ]]; then
  mkdir -p "$ARTIFACT_DIR"
  cp "$work/registry/$native" "$ARTIFACT_DIR/$platform.tgz"
  cp "$work/registry/$cli" "$ARTIFACT_DIR/cli.tgz"
fi
