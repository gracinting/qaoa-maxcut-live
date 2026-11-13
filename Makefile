# QAOA Max-Cut Live. Run every target from the repo root.
#
# Recipes use relative paths only: the checkout may live under a path with
# spaces, which make cannot quote.

NODE_STAMP   := frontend/node_modules/.package-lock.json
CONCURRENTLY := frontend/node_modules/.bin/concurrently

# `make record` arguments; the defaults are the hero run. RUN_ID follows the run-file
# naming, e.g. wan-12-p3-s29.
KIND   ?= wan
N      ?= 12
P      ?= 3
STEPS  ?= 200
INIT   ?= random
SEED   ?= 29
LR     ?= 0.015
RUN_ID ?= $(KIND)-$(N)-p$(P)-s$(SEED)
RUNS   := frontend/public/runs

.PHONY: help install hooks dev test test-backend test-frontend lint lint-backend \
        lint-frontend format record showcase types build media clean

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

record: ## Write one run file: make record KIND=regular3 N=14 P=3 SEED=20 LR=0.02
	uv run qaoa run --kind $(KIND) --n $(N) --p $(P) --steps $(STEPS) --init $(INIT) \
		--seed $(SEED) --lr $(LR) --out $(RUNS)/$(RUN_ID).json

# The five runs listed in $(RUNS)/index.json. Seeds and learning rates were picked from
# `qaoa sweep` output; docs/DECISIONS.md (Phase 5) has the reasoning.
showcase: ## Re-record the five showcase runs the page plays
	uv run qaoa run --kind wan --n 12 --p 3 --seed 29 --lr 0.015 --out $(RUNS)/wan-12-p3-s29.json
	uv run qaoa run --kind regular3 --n 14 --p 3 --seed 20 --lr 0.02 \
		--out $(RUNS)/regular3-14-p3-s20.json
	uv run qaoa run --kind small_world --n 16 --p 2 --seed 5 --lr 0.02 \
		--out $(RUNS)/small_world-16-p2-s5.json
	uv run qaoa run --kind wan --n 12 --p 3 --seed 29 --optimizer spsa \
		--out $(RUNS)/wan-12-p3-s29-spsa.json
	uv run qaoa run --kind wan --n 12 --p 1 --seed 29 --lr 0.01 --out $(RUNS)/wan-12-p1-s29.json
	uv run qaoa landscape $(RUNS)/wan-12-p1-s29.json

types: ## Regenerate docs/PROTOCOL.md, the TypeScript protocol types and the replay fixtures
	uv run python -m server.codegen

build: $(NODE_STAMP) types ## Regenerate the protocol types, then build frontend/dist
	npm --prefix frontend run build

URL ?= http://localhost:4173/

media: $(NODE_STAMP) ## Record media/ from a running page: make media URL=https://...
	cd frontend && node scripts/record-hero.ts $(URL) ../media

clean: ## Remove build output and tool caches
	rm -rf frontend/dist backend/.pytest_cache .pytest_cache .ruff_cache backend/.ruff_cache
