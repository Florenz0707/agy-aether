#!/usr/bin/env bash
set -euo pipefail

if [[ "${1:-}" == '--help' && $# -eq 1 ]]; then
  printf '%s\n' '用法：./install.sh' '安装 Agy Aether。需要 Node.js 22.13 或更高版本及 pnpm。'
  exit 0
fi
if [[ $# -ne 0 ]]; then
  printf '未知参数：%s\n请使用 ./install.sh --help 查看用法。\n' "$1" >&2
  exit 2
fi

if ! command -v node >/dev/null 2>&1 || ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 13) ? 0 : 1)'; then
  printf '%s\n' '安装需要 Node.js 22.13 或更高版本。' >&2
  exit 1
fi
if ! command -v pnpm >/dev/null 2>&1; then
  printf '%s\n' '请先安装 pnpm。' >&2
  exit 1
fi

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
printf '%s\n' '正在安装 Agy Aether…'
pnpm run install:local
printf '%s\n' '安装完成。请重启 Antigravity。'
