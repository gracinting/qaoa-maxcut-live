# Status

Each phase appends three lines when it closes: shipped, cut, handed to the next phase. Read this first, then `docs/DECISIONS.md`.

## Phase 0: Scaffold (2026-11-10)

- **Shipped:** the full repo layout with placeholder modules; a uv workspace on Python 3.12.16 with pinned deps and the `verify` extra (PennyLane 0.45.1); Vite 8 + React 18 + strict TypeScript 6 with the pinned stack, Vitest, ESLint (hooks plugin, type-aware rules) and Prettier; a Makefile with `dev`, `test`, `lint`, `format`, `record`, `build`, `install`, `hooks`; a pre-commit hook; a CI workflow; one smoke test per side; `CLAUDE.md`.
- **Cut:** nothing from the Must list. The CI workflow has not run on GitHub yet (no remote); it passes actionlint, and its steps are the same make targets that pass locally.
- **Handed to Phase 1:** empty `graphs.py`, `statevector.py`, `observables.py`, already covered by `test_imports.py`; the `verify` pytest marker is registered under `--strict-markers`; re-export public names from `qaoa/__init__.py` so `from qaoa import *` works. For Phase 4: no `@types/d3-force-3d` package exists, so it needs a local declaration file, and the empty shell already uses 274 kB of the 600 kB gzipped budget.
