#!/usr/bin/env bash
# Exercise both the standalone host tarball and the two packages used by npm releases.
set -euo pipefail
cd "$(dirname "$0")/.."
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
  [ "$("$agentdoc" --version 2>java.log)" = "$version" ]
  test ! -s java.log || { cat java.log >&2; exit 1; }
  "$agentdoc" init --dir "$prefix/new" --name demo --summary "Demo app" --module web=React --lang en --yes >/dev/null
  (cd mini && "$agentdoc" check && "$agentdoc" read docs/web-booking.html#room-list >/dev/null)

  # No Java, Lean, Lake or Bun. The warning must leave JSON on stdout intact.
  PATH="$work/node-only" "$agentdoc" check valid --json > valid.json 2> warning.log
  grep 'Java 11+ unavailable' warning.log
  node -e 'const r = require("./valid.json"); if (r.errors || r.warnings) throw Error(JSON.stringify(r))'
  code=0
  PATH="$work/node-only" "$agentdoc" check broken --json > broken.json 2> warning.log || code=$?
  test "$code" = 1
  node -e 'const r = require("./broken.json"); if (r.errors !== 1 || r.findings[0].rule !== "forbid") throw Error(JSON.stringify(r))'
  echo "ok      installed Lean checker accepted the valid claim and rejected the contradiction"

  cd tlc
  "$agentdoc" tlc -workers 1 -config Job.cfg Job.tla > valid.log
  grep '3 distinct states' valid.log
  if "$agentdoc" tlc -workers 1 -config Fail.cfg Job.tla > invalid.log; then
    echo "expected a counterexample" >&2
    exit 1
  fi
  grep 'Invariant NeverDone is violated' invalid.log
)
check_install standalone "$work/$host"
check_install paired "$work/registry/$cli" "$work/registry/$native"

# Preserve only tested tarballs for release jobs.
if [[ -n "${ARTIFACT_DIR:-}" ]]; then
  mkdir -p "$ARTIFACT_DIR"
  cp "$work/registry/$native" "$ARTIFACT_DIR/$platform.tgz"
  cp "$work/registry/$cli" "$ARTIFACT_DIR/cli.tgz"
fi
