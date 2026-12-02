#!/usr/bin/env bash
# 分袋收种场景 · 真实浏览器 E2E 验收。
# 前提：前端 dev server 已在 http://127.0.0.1:5173 运行（cd frontend && npm run dev）。
#
# 本容器是 ARM64 Debian 且缺少 Chromium 运行库，Playwright 浏览器与本地解包的
# 系统库位于 /workspace/.e2e-tools（一次性准备，见 README「验收脚本」）。
# 在标准桌面/CI 环境装好 Playwright 浏览器与系统依赖后，可直接：
#   node /workspace/scripts/e2e-bag-receipt.mjs
set -euo pipefail

export BAG_E2E_EXECUTABLE="${BAG_E2E_EXECUTABLE:-$HOME/.cache/ms-playwright/chromium_headless_shell-1187/chrome-linux/headless_shell}"
export BAG_E2E_LIB_DIRS="${BAG_E2E_LIB_DIRS:-/workspace/.e2e-tools/sysroot/usr/lib/aarch64-linux-gnu:/workspace/.e2e-tools/sysroot/lib/aarch64-linux-gnu}"

# Playwright 包装在独立工具目录，脚本内用绝对路径导入，这里无需 NODE_PATH。
exec node /workspace/scripts/e2e-bag-receipt.mjs "$@"
