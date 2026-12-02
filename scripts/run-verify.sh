#!/usr/bin/env bash
# 分袋收种场景验收：用 frontend 自带的 esbuild 打包 TS 验收脚本后用 Node 运行。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
ESBUILD="$ROOT/frontend/node_modules/.bin/esbuild"
OUT="$SCRIPT_DIR/.build/verify-bag-receipt.mjs"

if [ ! -x "$ESBUILD" ]; then
  echo "缺少 $ESBUILD，请先在 frontend 目录执行 npm ci" >&2
  exit 1
fi

mkdir -p "$SCRIPT_DIR/.build"
"$ESBUILD" "$SCRIPT_DIR/verify-bag-receipt.ts" \
  --bundle \
  --platform=node \
  --format=esm \
  --target=node20 \
  --log-level=warning \
  --outfile="$OUT"

node "$OUT" "$@"
