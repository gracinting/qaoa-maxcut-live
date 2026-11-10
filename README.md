# QAOA Max-Cut Live

QAOA Max-Cut Live runs the Quantum Approximate Optimization Algorithm on a network graph inside a hand-written statevector simulator, streams every optimizer step over a WebSocket, and renders the quantum state as a 3D graph that physically pulls itself apart into the optimal partition as the algorithm converges.

> Work in progress: the scaffold is in place and the engine comes next. See [STATUS.md](STATUS.md).

## Run locally

Needs [uv](https://docs.astral.sh/uv/) and Node 22.12 or newer.

```bash
make install   # backend with the verify extra, frontend, git hooks
make dev       # backend on :8000, app on http://localhost:5173
make test      # pytest and Vitest
make lint      # ruff, eslint, prettier, tsc
```
