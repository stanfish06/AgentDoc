#!/usr/bin/env bash
# Build the CLI and the Lean checker, then install a wrapper into BIN_DIR (default ~/.local/bin).
# A symlink that points outside this repo is left in place unless AGENTDOC_INSTALL_FORCE=1.
set -euo pipefail
cd "$(dirname "$0")/.."

bin_dir="${BIN_DIR:-$HOME/.local/bin}"
target="$bin_dir/agentdoc"

if [[ -L "$target" ]]; then
  link=$(readlink "$target")
  if [[ "$link" != /* ]]; then
    link="$(cd "$bin_dir" && cd "$(dirname "$link")" && pwd)/$(basename "$link")"
  fi
  case "$link" in
    "$PWD"/*) ;;
    *)
      if [[ "${AGENTDOC_INSTALL_FORCE:-}" != 1 ]]; then
        echo "refusing to replace $target -> $link (outside $PWD); set AGENTDOC_INSTALL_FORCE=1 to overwrite" >&2
        exit 1
      fi
      ;;
  esac
fi

command -v bun >/dev/null || { echo "bun not found; install it first (https://bun.com)" >&2; exit 1; }
if ! command -v lake >/dev/null; then
  export PATH="$HOME/.elan/bin:$PATH"
fi
command -v lake >/dev/null || { echo "lake not found; install elan and leanprover/lean4:v4.37.1" >&2; exit 1; }

bun install --frozen-lockfile
bun run build
lake build
mkdir -p "$bin_dir"
rm -f "$target"
cat > "$target" <<EOF
#!/bin/sh
export AGENTDOC_LEAN_EXE="\${AGENTDOC_LEAN_EXE-$PWD/.lake/build/bin/agentdoc-check}"
export PATH="\$PATH:\$HOME/.elan/bin"
exec "$PWD/dist/agentdoc" "\$@"
EOF
chmod +x "$target"
echo "installed $target (wrapper -> $PWD/dist/agentdoc)"
case ":$PATH:" in *":$bin_dir:"*) ;; *) echo "note: $bin_dir is not on PATH" ;; esac
