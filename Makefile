# QAOA Max-Cut Live. Run every target from the repo root.
#
# Recipes use relative paths only: the checkout may live under a path with
# spaces, which make cannot quote.

NODE_STAMP   := frontend/node_modules/.package-lock.json
CONCURRENTLY := frontend/node_modules/.bin/concurrently

# `make record` arguments. RUN_ID follows the run-file naming, e.g. wan-12-p2-s7.
KIND   ?= wan
N      ?= 12
P      ?= 2
STEPS  ?= 200
INIT   ?= random
SEED   ?= 7
RUN_ID ?= $(KIND)-$(N)-p$(P)-s$(SEED)

.PHONY: help install hooks dev test test-backend test-frontend lint lint-backend \
        lint-frontend format record build clean

help: ## List targets
	@grep -E '^[a-z-]+:.*## ' Makefile | awk -F':.*## ' '{printf "  %-15s %s\n", $$1, $$2}'

install: $(NODE_STAMP) hooks ## Install backend (with the verify extra) and frontend dependencies
	uv sync --all-extras

# Reinstall node_modules whenever the lockfile changes, so a fresh clone can
# run `make dev` or `make test` directly.
$(NODE_STAMP): frontend/package-lock.json
	npm --prefix frontend ci --no-audit --no-fund
	@touch $@

hooks: ## Run `make lint` before every git commit
	@if git rev-parse --git-dir >/dev/null 2>&1; then \
		git config core.hooksPath .githooks && echo "git hooks: .githooks"; \
	fi

dev: $(NODE_STAMP) ## uvicorn on :8000 and Vite on :5173; Vite proxies /ws to the backend
	$(CONCURRENTLY) --kill-others --names api,web --prefix-colors cyan,yellow \
		"uv run uvicorn server.app:app --reload --reload-dir backend --host 127.0.0.1 --port 8000" \
		"npm --prefix frontend run dev"

test: test-backend test-frontend ## Both test suites

test-backend:
	uv run pytest backend/tests -q

test-frontend: $(NODE_STAMP)
	npm --prefix frontend test

lint: lint-backend lint-frontend ## ruff; eslint, prettier, tsc, and the no-JavaScript rule

lint-backend:
	uv run ruff check backend
	uv run ruff format --check backend

lint-frontend: $(NODE_STAMP)
	@stray=$$(find frontend -name node_modules -prune -o -name dist -prune -o -type f \
		\( -name '*.js' -o -name '*.jsx' -o -name '*.mjs' -o -name '*.cjs' \) -print); \
	if [ -n "$$stray" ]; then \
		echo "TypeScript only, these JavaScript files are not allowed:"; echo "$$stray"; exit 1; \
	fi
	npm --prefix frontend run lint
	npm --prefix frontend run typecheck

format: $(NODE_STAMP) ## Apply ruff and prettier fixes
	uv run ruff check --fix backend
	uv run ruff format backend
	npm --prefix frontend run format

record: ## Write a run file (Phase 2): make record KIND=wan N=12 P=2 SEED=7
	uv run qaoa run --kind $(KIND) --n $(N) --p $(P) --steps $(STEPS) --init $(INIT) \
		--seed $(SEED) --out frontend/public/runs/$(RUN_ID).json

build: $(NODE_STAMP) ## Production frontend build into frontend/dist
	npm --prefix frontend run build

clean: ## Remove build output and tool caches
	rm -rf frontend/dist backend/.pytest_cache .pytest_cache .ruff_cache backend/.ruff_cache
