#!/usr/bin/env bash
set -euo pipefail

if ! command -v node >/dev/null 2>&1 || ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 13) ? 0 : 1)'; then
  printf '%s\n' '卸载需要 Node.js 22.13 或更高版本。' >&2
  exit 1
fi

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
exec node scripts/uninstall.mjs "$@"
