# QAOA Max-Cut Live — agent contract

A live, 3D QAOA Max-Cut visualizer. A NumPy statevector engine computes the quantum state and its observables, a FastAPI server paces and streams one frame per optimizer step over a WebSocket, and a React + Three.js page turns those frames into a graph that pulls itself apart into two partitions. Recorded runs are the same frames written to disk, so the browser cannot tell live from replay.

This file is the project's Global contract and agent rules. It is loaded in every session. The one phase you are implementing is pasted into your session separately: work from that section only, and do not go looking for other phases.

## Before you write anything

1. Read `STATUS.md`, then `docs/DECISIONS.md`. The previous phase handed you something; know what it was and what it cut.
2. Write a numbered plan of the files you will create or change, then proceed without waiting for approval.

## Rules

1. Implement exactly the interfaces in your phase section. If an interface must change, stop and record why in `docs/DECISIONS.md` (one line of reasoning) **before** changing it. Interfaces are contracts between phases built by different sessions; silent drift is this project's main failure mode.
2. Work test-first: write the tests named in your phase's test table before the code they test.
3. Every phase has a Must list and a Stretch list. Do not start a Stretch item until every Must checkbox is done and the acceptance commands pass.
4. When you believe the phase is done, run the acceptance commands and paste their full output. Do not describe the output; show it. A claim without output does not close a phase.
5. Finish by appending three lines to `STATUS.md`: shipped, cut, handed to the next phase.
6. Do not touch files owned by other phases except where your phase section says to. Ownership is in the layout below.

## Commands

| Command | Does |
| --- | --- |
| `make install` | `uv sync --all-extras` and `npm ci` in `frontend/` |
| `make dev` | uvicorn on `127.0.0.1:8000` and Vite on `5173` together; Vite proxies `/ws` to the backend |
| `make test` | `uv run pytest backend/tests -q` and `npm --prefix frontend test` |
| `make lint` | ruff check and format check; eslint, prettier check, `tsc -b` |
| `make format` | Applies ruff and prettier fixes |
| `make record` | Writes one run file with `qaoa run`; the defaults are the hero run |
| `make showcase` | Re-records the five showcase runs listed in `frontend/public/runs/index.json` |
| `make types` | Regenerates `docs/PROTOCOL.md`, `frontend/src/transport/protocol.gen.ts` and the replay fixtures from `protocol.py` |
| `make build` | Runs `make types`, then the production frontend build into `frontend/dist` |
| `make media URL=...` | Records `media/` (three stills, `hero.mp4`, `hero.gif`) from a running copy of the page; needs Chrome and ffmpeg |
| `make hooks` | Points git at `.githooks/`, so `make lint` runs before every commit |

Run `uv` commands from the repo root. The root `pyproject.toml` is a uv workspace whose only member is `backend/`, so `uv run pytest backend/tests` and `uv run qaoa ...` work from here.

## Stack

| Layer | Choice | Notes |
| --- | --- | --- |
| Language, backend | Python 3.12, NumPy, NetworkX, FastAPI, uvicorn, pydantic v2 | PennyLane only under the `verify` extra, for one parity test |
| Package manager | `uv` | `uv sync`, `uv run pytest` |
| Language, frontend | TypeScript strict, React 18, Vite | No JavaScript files, configs included |
| 3D | three, @react-three/fiber, @react-three/drei, @react-three/postprocessing | Instanced meshes for nodes, one line geometry for edges |
| Layout | d3-force-3d | Runs in the browser, never on the server |
| State | Zustand | One store, frames appended, derived selectors |
| Charts | Custom SVG | No charting library; the cost curve is 40 lines of SVG |
| Tests | pytest, Vitest | Playwright only in Phase 5 for the hero screenshot |
| Formatting | ruff, prettier, eslint | Run in a pre-commit hook |

Pin every dependency at install time: `uv add --bounds exact ...` in `backend/`, and plain `npm install` in `frontend/` (its `.npmrc` sets `save-exact=true`). Commit `uv.lock` and `frontend/package-lock.json`.

React 18 fixes the R3F family to `@react-three/fiber` 8, `@react-three/drei` 9 and `@react-three/postprocessing` 2. Their next majors require React 19, so do not upgrade them on their own.

## Qubit and bit conventions

- Node i maps to qubit i. Qubit 0 is the most significant bit of the basis index. For basis index k and node i, the bit is `(k >> (n - 1 - i)) & 1`. This matches PennyLane's default wire ordering, which the parity test depends on.
- A cut is a bitstring z. Nodes with bit 0 are partition A; bit 1 are partition B.
- The Max-Cut cost is maximized. The optimizer minimizes the negative expectation. Every logged and streamed `cost` is the positive expectation ⟨C⟩.
- Spin expectations use Z eigenvalues +1 for bit 0 and -1 for bit 1, so ⟨Z_i⟩ = 1 - 2 P(bit_i = 1).
- A frame's `z` is **not** ⟨Z_i⟩, which is exactly 0 for every node (a cut and its complement are equally likely). It is the partition mode: the leading eigenvector of ⟨Z_i Z_j⟩, scaled to [-1, 1], with a sign convention fixed within a run. See `partition_mode` in `observables.py` and the Phase 4 entry in `docs/DECISIONS.md`. Compare a bitstring with `z` only up to a global flip.
- Angles are radians. Parameters are two arrays `gamma[p]` and `beta[p]`, layer index l from 0.
- The convention is e^{-i γ H_C} with H_C = Σ w_ij (1 - Z_i Z_j) / 2, and e^{-i β X} per qubit. If the single-edge analytic test fails by a factor of two inside a sine, the simulator is wrong, not the test.

## Limits

| Quantity | Default | Maximum | Why |
| --- | --- | --- | --- |
| Nodes n | 12 | 16 | 2^16 = 65,536 amplitudes, still under 10 ms per layer |
| Layers p | 2 | 4 | Beyond 4 the visual gain is nil |
| Optimizer steps | 200 | 1,000 | A 200-step run at 12 steps per second is a 17-second show |
| Frame rate on the wire | 12 steps per second | 60 | Pacing happens in the optimizer loop, never by dropping frames |
| Top bitstrings streamed | 8 | 32 | The full distribution is never sent |

## Settled decisions

These were decided in the master prompt so that no session re-decides them.

- NetworkX stays in Python for graph generation and ground truth. The browser lays the graph out with `d3-force-3d`.
- Max-Cut is framed as network partitioning (two-channel frequency assignment), never as routing.
- The engine is a from-scratch NumPy statevector simulator. Frameworks hide the intermediate state this project streams.
- Transport is a live WebSocket plus a recorded replay behind one `RunSource` interface. The deployed page defaults to replay.
- FastAPI serves the WebSocket. The optimizer loop is hand-written (Adam on exact gradients), not SciPy, because each step needs a hook. `spsa`, added later, is the same loop on sampled costs.
- The browser never computes quantum state. Everything it animates is a function of the streamed ⟨Z_i⟩ and ⟨Z_i Z_j⟩.

## Layout and ownership

```
qaoa-maxcut-live/
  pyproject.toml          # Phase 0: uv workspace root, no code
  backend/
    pyproject.toml        # Phase 0; later phases add pinned deps
    qaoa/
      __init__.py         # each phase re-exports its own public names
      graphs.py           # Phase 1: generators, weights, brute-force optimum
      statevector.py      # Phase 1: cost vector, U_C, U_B, expectation
      observables.py      # Phase 1: sign matrices, <Z>, <ZZ>, top bitstrings
      qaoa.py             # Phase 2: QAOAModel
      optimize.py         # Phase 2: Adam, gradient, run() generator
      recorder.py         # Phase 2: frames -> runs/<id>.json
      cli.py              # Phase 2: `qaoa run`, `qaoa sweep`
    server/
      app.py              # Phase 3: FastAPI + /ws, /health, /runs
      session.py          # Phase 3: one Session per socket
      protocol.py         # Phase 3: pydantic models for every message
      codegen.py          # Phase 3: writes PROTOCOL.md, protocol.gen.ts and the replay fixtures
    tests/                # each phase adds its own test files
  frontend/
    src/
      transport/          # Phase 3: RunSource, WebSocketSource, ReplaySource
      debug/              # Phase 3: the transport debug page (debug.html, development only)
      state/              # Phase 4: the Zustand frame store
      scene/              # Phase 4: Graph3D, forces, materials, post-processing
      hud/                # Phase 4: Stats, CostChart, ParamTrails, Controls
      styles/tokens.css   # Phase 4: the only place colours and type are defined
      App.tsx             # Phase 4
    public/runs/          # Phase 5: showcase recordings and index.json
    scripts/              # Phase 5: record-hero.ts, run by `make media`
  docs/
    PROTOCOL.md           # Phase 3: generated from protocol.py, never hand-edited
    DECISIONS.md          # every phase, append-only
  STATUS.md               # every phase, append-only
  README.md               # Phase 0 stub; Phase 5 writes the full text
  media/                  # Phase 5: hero.gif, hero.mp4 and three stills, written by `make media`
  Makefile                # Phase 0; Phase 3 adds type generation to `make build`
  .github/workflows/      # Phase 0 CI; Phase 5 adds the Pages deploy
```

Phase 0 created every file above as a placeholder. A placeholder still belongs to the phase named next to it.

## Definition of done, whole project

- A fresh clone runs `make dev` and shows a 12-node graph untangling into two partitions within 30 seconds, live.
- The static build on the portfolio host plays a recorded run on load with no backend.
- The approximation ratio on the showcase run is at least 0.90 and visible in the HUD.
- The backend test suite passes, including the analytic single-edge test and the PennyLane parity test.
- The README contains the hero GIF, a 300-word explanation of the math, and the architecture figure.
