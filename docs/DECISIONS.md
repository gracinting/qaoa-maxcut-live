# Decisions

Every deviation from an interface in the master prompt, and every non-obvious choice a later phase inherits, gets one line here with its reason. Append only.

## Phase 0: Scaffold

- **uv workspace at the repo root.** The root `pyproject.toml` is a virtual workspace whose only member is `backend/`, because the acceptance commands run `uv run` from the repo root while the layout keeps the project in `backend/pyproject.toml`.
- **`backend/qaoa/observables.py` added to the scaffold.** The Phase 1 interfaces define it, though the layout tree omits it.
- **TypeScript 6.0.3, not the Vite template's 7.x.** typescript-eslint 8.72 supports `typescript <6.1`, and the contract requires eslint.
- **R3F family pinned to fiber 8.18, drei 9.122, postprocessing 2.19.** The contract says React 18, and the next major of each requires React 19.
- **`three` pinned to 0.187.0, and `stats-gl` overridden to use it.** postprocessing 6.39 supports `three <0.188`, and stats-gl otherwise installs a second three (0.170).
- **Vitest aliases `@react-three/fiber` to its ESM entry.** The package has no `exports` map, so tests would otherwise load its CJS build and a second copy of three.
- **Vite proxies only `/ws`, to `127.0.0.1:8000`.** Vite serves `public/runs/` at `/runs`, so the backend's `GET /runs` must be reached via CORS; and Node resolves `localhost` to IPv6 first while uvicorn listens on IPv4.
- **`tokens.css` created now, with the Phase 4 values (Prettier lowercases hex and single-quotes font names; the values are unchanged) plus four type-scale tokens** (`--size-micro`, `--size-body`, `--size-headline`, `--tracking-micro`). Type sizes belong in the one swappable file too. Phase 4 owns the file.
- **Two placeholders are not empty.** `qaoa/cli.py` has a `main()` that exits 2, and `server/app.py` has a bare `FastAPI()`, because the `qaoa` console script and `make dev` need something to point at. Phases 2 and 3 replace them.
- **`CLAUDE.md` at the repo root holds the Global contract and agent rules.** Every session loads it, so only the phase section needs pasting.
- **Pre-commit is a plain git hook** (`.githooks/pre-commit` runs `make lint`, enabled by `make hooks`), not the pre-commit framework, so it runs the project's own pinned tools with no second set of versions.
- **TypeScript or JSON configs only.** ESLint uses `eslint.config.ts` (loaded via jiti), Prettier uses `.prettierrc.json`, and `make lint` fails on any `.js`, `.jsx`, `.mjs` or `.cjs` file under `frontend/`, because the contract says no JavaScript files.
- **Ruff ignores E741 and RUF001 to RUF003.** The contract names the layer index `l`, and docstrings use γ, β and ⟨Z⟩.
- **Prettier ignores `frontend/public/runs`.** Phase 2 requires byte-identical run files for a given seed.
- **`make dev` runs both servers with `concurrently`.** macOS ships bash 3.2 and make 3.81, so `wait -n` is unavailable, and concurrently stops both servers when either exits.
