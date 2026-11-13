# Status

Each phase appends three lines when it closes: shipped, cut, handed to the next phase. Read this first, then `docs/DECISIONS.md`.

## Phase 0: Scaffold (2026-11-10)

- **Shipped:** the full repo layout with placeholder modules; a uv workspace on Python 3.12.16 with pinned deps and the `verify` extra (PennyLane 0.45.1); Vite 8 + React 18 + strict TypeScript 6 with the pinned stack, Vitest, ESLint (hooks plugin, type-aware rules) and Prettier; a Makefile with `dev`, `test`, `lint`, `format`, `record`, `build`, `install`, `hooks`; a pre-commit hook; a CI workflow; one smoke test per side; `CLAUDE.md`.
- **Cut:** nothing from the Must list. The CI workflow has not run on GitHub yet (no remote); it passes actionlint, and its steps are the same make targets that pass locally.
- **Handed to Phase 1:** empty `graphs.py`, `statevector.py`, `observables.py`, already covered by `test_imports.py`; the `verify` pytest marker is registered under `--strict-markers`; re-export public names from `qaoa/__init__.py` so `from qaoa import *` works. For Phase 4: no `@types/d3-force-3d` package exists, so it needs a local declaration file, and the empty shell already uses 274 kB of the 600 kB gzipped budget.

## Phase 1: Math foundation (2026-11-10)

- **Shipped:** `graphs.py` (five kinds, weights, brute force), `statevector.py`, `observables.py`, re-exported from `qaoa`; 171 tests green, including the analytic single-edge test, the 0.6924 landscape test and PennyLane parity, which compares the full distribution. A mutation check showed the analytic and parity tests catch a halved mixer angle. n = 16, p = 4 prepares in 9.6 ms, about 2.4 ms per layer.
- **Cut:** the `landscape` helper (stretch) was not started. Weighted edges (stretch) shipped for every kind.
- **Handed to Phase 2:** `from qaoa import *` exposes everything above. The `wan` graph cannot reach 0.90 at p = 2 (best 0.871; 0.905 at p = 3), so pick showcase settings with that in mind; see DECISIONS.

## Phase 2: Quantum loop (2026-11-10)

- **Shipped:** `QAOAModel` and `Observables` (`qaoa.py`); `OptimizerConfig`, `Frame`, `gradient`, `initial_params` and the `run()` generator with Adam and gd (`optimize.py`); `write_run`, `read_run` and `frame_record` in the frozen v1 format (`recorder.py`); `qaoa run` and `qaoa sweep`. 199 tests are green. n = 12, p = 2, 200 steps runs in 0.98 s and writes 116 kB, and the same seed gives byte-identical files under `SOURCE_DATE_EPOCH`.
- **Cut:** the `landscape` command and SPSA (both stretch) were not started. No run file was written to `frontend/public/runs/`; Phase 5 picks the showcase runs.
- **Handed to Phase 3:** send `frame_record(frame)` as the frame payload so the wire matches the file; `run()` is a plain generator, so `asyncio.to_thread(next, gen)` works as specified. Hero setting for Phase 5: `wan`, n = 12, p = 3, random init (ratio 0.61 to 0.66 at the start, 0.9054 at the end, crossing 0.90 by step 39). At p = 2 the best is 0.8712.

## Phase 3: WebSocket streaming (2026-11-10)

- **Shipped:** `protocol.py` (11 message types, the run file and both HTTP responses, with the contract limits), `session.py` (state machine, drift-free pacing, pause, speed, stop), `app.py` (`/ws`, `/health`, `/runs`, CORS and an Origin check), and `codegen.py` behind `make types`, which writes `docs/PROTOCOL.md`, `protocol.gen.ts` and the replay fixtures. Frontend: `RunSource`, `WebSocketSource`, `ReplaySource` and the debug page. 261 backend tests and 33 frontend tests are green. On the debug page a live run measured 180 frames in 3 s at 60 steps per second and 12 per second at 12; pause, resume, stop, replay and seek all worked.
- **Cut:** msgpack frames and server-side recording (both stretch) were not started.
- **Handed to Phase 4:** import everything from `src/transport` (`index.ts`). Subscribe before `start`; a source delivers `hello`, `frame`, `done` and `error` only. `capabilities.seek` is true for replay only. `LIMITS` and every message type come from `protocol.gen.ts`; do not hand-write protocol types. There is no run file in `public/runs/` yet: until Phase 5 records them, use `src/transport/__fixtures__/run.json` (ring, n = 8, 21 frames) or run `make record P=3`. In `z`, +1 is partition A and -1 is partition B.

## Phase 4: Frontend (2026-11-10)

- **Shipped:** the scene (`forces.ts`, `GraphView.ts`, `Stage.tsx`: five forces, instanced nodes with per-instance glow, fat-line edges with per-edge width, the cut plane, bloom, vignette and grain), the store and `RunController`, four HUD panels (title and legend, ratio headline and stats, cost curve with step marker and parameter trails, controls), keyboard shortcuts, replay by default from `public/runs/index.json`, and a live mode with a new-graph form. 111 frontend tests and 270 backend tests are green; the build is 322 kB of gzipped JavaScript against a 600 kB budget. Checked in the browser at 1440 × 900 and 390 × 844, in replay and live.
- **Cut:** the drawer (bitstring bars, landscape heatmap, scrub slider), the light theme and URL state, all stretch. Frame rate at n = 16 was not measured, because the browser pane used for checking was hidden and throttles animation frames; the backend sustains 14 steps per second at n = 16, p = 2.
- **Handed to Phase 5:** the frame's `z` changed meaning (see DECISIONS: ⟨Z_i⟩ is always 0, so `z` is the partition mode); the README must explain it. With learning rate 0.05 the ratio crosses 0.90 by about step 27 of 200, so the split is over in the first two seconds; pick the hero's seed and `--lr` so it lands mid-clip. A page served from another origin, such as GitHub Pages, must be listed in `QAOA_CORS_ORIGINS` before the backend accepts its socket. Query parameters and the "Connect live" dialog are not built yet; `App.tsx` holds the default live URL.

## Phase 5: Ship (2026-11-11)

- **Shipped (local):** three showcase runs and `index.json`; URL parameters `run`, `autoplay`, `speed`, `chrome=min` and `grain`; the "Connect live" dialog; the Pages workflow and `BASE_PATH`; the full README in the seven-section order, `docs/architecture.svg`, and a 630-word project page draft in `docs/PORTFOLIO.md`; `make media`, which wrote `media/hero.gif` (5.0 MB), `media/hero.mp4` (2.7 MB) and three stills. 270 backend and 132 frontend tests are green.
- **Not done, because each needs the owner's go-ahead or a public URL:** creating the GitHub repository, pushing, and the Pages deployment; the `chrome=min` iframe check and the Lighthouse run on the public URL; re-recording the media from that URL; the fresh-clone check on a second machine. The CI and Pages workflows have never run on GitHub.
- **Cut:** the hosted backend, the narrated recording and the blog note (optional or stretch).

## Stretch items (2026-11-13)

- **Shipped (local):** the Details drawer (scrub slider, most likely cuts, copy-link); `qaoa landscape` and the one-layer cost surface with the optimizer's path; the SPSA optimizer on sampled costs; the light theme; URL parameters `step`, `theme` and `wire`; msgpack frames by subprotocol; server-side recording with replay from the page; two more showcase runs (five in all); a framing rule that keeps the graph clear of the panels; `docs/factor-of-two.md` (the note on the single-edge test) and `docs/NARRATION.md`. 294 backend and 190 frontend tests are green. Checked in the browser in replay and live, dark and light, at 1440 × 900 and 1280 × 720.
- **Not done:** everything that needs the public URL is still open from Phase 5 (repository, push, Pages, the iframe and Lighthouse checks, media from the deployed page, the fresh-clone check). The hosted backend was not attempted: it needs an account with a hosting provider.
- **Cut:** the narrated recording itself; only its script is here.
