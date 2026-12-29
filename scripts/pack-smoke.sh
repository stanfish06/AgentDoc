#!/usr/bin/env bash
# Build the npm tarball, install it into a throwaway prefix and run the installed CLI under node.
# The package ships no Lean checker, so a claim fence must give one warning and exit 0.
set -euo pipefail
cd "$(dirname "$0")/.."
repo="$PWD"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
unset AGENTDOC_LEAN_EXE

# prepack builds dist/cli.js and prints to stdout; the tarball name is the last line
tarball=$(npm pack --silent --pack-destination "$work" | tail -1)
(cd "$work" && npm install --silent --no-audit --no-fund --prefix "$work/prefix" "$work/$tarball")
agentdoc="$work/prefix/node_modules/.bin/agentdoc"

echo "packed  $tarball ($(du -k "$work/$tarball" | cut -f1) KiB)"
echo "node    $(node --version)"
[ "$("$agentdoc" --version)" = "$(node -p "require('$repo/package.json').version")" ]

# a scaffolded tree and the fixture both check clean with the installed binary
"$agentdoc" init --dir "$work/new" --name demo --summary "Demo app" --module web=React --lang en --yes >/dev/null
cp -R test/fixtures/mini "$work/mini"
(cd "$work/mini" && "$agentdoc" check)
(cd "$work/mini" && "$agentdoc" read docs/web-booking.html#room-list >/dev/null)

# a claim fence without the Lean checker: one claim-unchecked warning, exit 0
printf '\n```claim\ndecision D2\n  infer store(postgres)\n```\n' >> "$work/mini/docs/design.md"
out=$(cd "$work/mini" && "$agentdoc" check)
echo "$out"
echo "$out" | grep -q "warn   claim-unchecked"
echo "$out" | grep -q "^0 errors, 1 warnings$"
echo "ok      installed package runs under node"

# Run TLC in the fixture directory so it resolves relative paths outside the package.
cp -R test/fixtures/tlc "$work/tlc"
(
  cd "$work/tlc"
  "$agentdoc" tlc -workers 1 -config Job.cfg Job.tla > valid.log
  grep '3 distinct states' valid.log
  if "$agentdoc" tlc -workers 1 -config Fail.cfg Job.tla > invalid.log; then
    echo "expected a counterexample" >&2
    exit 1
  fi
  grep 'Invariant NeverDone is violated' invalid.log
)
