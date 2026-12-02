.PHONY: install frontend build typecheck verify-bags e2e-bags

install:
	cd frontend && npm ci

frontend:
	cd frontend && npm run dev

build:
	cd frontend && npm run build

typecheck:
	cd frontend && npm run typecheck

# 分袋收种场景的领域层验收（34 项不变量断言，纯 Node + esbuild，无需浏览器）
verify-bags:
	bash scripts/run-verify.sh

# 分袋收种场景的真实浏览器 E2E（需先启动 frontend dev server，并已准备 Playwright）
e2e-bags:
	bash scripts/run-e2e.sh
