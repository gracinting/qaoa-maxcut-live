"""FastAPI app: the `/ws` socket, plus `/health` and `/runs` (Phase 3).

    uv run uvicorn server.app:app --host 127.0.0.1 --port 8000

`QAOA_RUNS_DIR` overrides where recorded runs are read from (default: the
frontend's `public/runs`). `QAOA_CORS_ORIGINS` adds comma-separated origins to
the development ones.
"""

import json
import os
import re
from collections.abc import Sequence
from importlib import metadata
from pathlib import Path

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from .protocol import LIMITS, PROTOCOL_VERSION, Health, Limits, RunList, RunSummary
from .session import Session

DEFAULT_RUNS_DIR = Path(__file__).resolve().parents[2] / "frontend" / "public" / "runs"
DEV_ORIGINS = (  # Vite dev and Vite preview
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
)
RUN_FILE_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*\.json")

try:
    VERSION = metadata.version("qaoa-maxcut-live")
except metadata.PackageNotFoundError:  # running from a checkout that was never installed
    VERSION = "0.0.0"


def allowed_origins() -> list[str]:
    extra = os.environ.get("QAOA_CORS_ORIGINS", "")
    return [*DEV_ORIGINS, *(o.strip() for o in extra.split(",") if o.strip())]


def list_runs(runs_dir: Path) -> list[RunSummary]:
    """Every readable run file in `runs_dir`. Anything else there is skipped, not an error."""
    summaries = []
    for path in sorted(runs_dir.glob("*.json")) if runs_dir.is_dir() else []:
        if path.name == "index.json":  # Phase 5's showcase index, not a run
            continue
        try:
            meta = json.loads(path.read_text(encoding="utf-8"))["meta"]
            summaries.append(
                RunSummary(
                    run_id=meta["run_id"],
                    url=f"/runs/{path.name}",
                    kind=meta["graph"]["kind"],
                    n=meta["graph"]["n"],
                    p=meta["p"],
                    steps=meta["optimizer"]["steps"],
                    init=meta["optimizer"]["init"],
                    created=meta["created"],
                )
            )
        except (OSError, ValueError, KeyError, TypeError):  # ValueError covers bad JSON too
            continue
    return summaries


def create_app(runs_dir: Path | None = None, origins: Sequence[str] | None = None) -> FastAPI:
    runs = Path(runs_dir or os.environ.get("QAOA_RUNS_DIR") or DEFAULT_RUNS_DIR)
    allowed = list(origins) if origins is not None else allowed_origins()

    app = FastAPI(title="QAOA Max-Cut Live", version=VERSION)
    app.state.sessions = set()  # live Sessions, one per open socket
    app.add_middleware(CORSMiddleware, allow_origins=allowed, allow_methods=["GET"])

    @app.get("/health")
    def health() -> Health:
        return Health(
            status="ok", version=VERSION, protocol=PROTOCOL_VERSION, limits=Limits(**LIMITS)
        )

    @app.get("/runs")
    def runs_index() -> RunList:
        return RunList(runs=list_runs(runs))

    @app.get("/runs/{name}")
    def run_file(name: str) -> FileResponse:
        path = runs / name
        if not RUN_FILE_NAME.fullmatch(name) or not path.is_file():
            raise HTTPException(status_code=404, detail="no such run")
        return FileResponse(path, media_type="application/json")

    @app.websocket("/ws")
    async def ws(websocket: WebSocket) -> None:
        # CORS does not cover WebSockets, so a page on any site could otherwise open
        # this socket from the user's browser. Non-browser clients send no Origin.
        origin = websocket.headers.get("origin")
        if origin is not None and origin not in allowed:
            await websocket.close(code=1008)  # before accept, this is an HTTP 403
            return
        await websocket.accept()
        session = Session(websocket.send_text)
        app.state.sessions.add(session)
        try:
            while True:
                message = await websocket.receive()
                if message["type"] == "websocket.disconnect":
                    break
                text = message.get("text")
                if text is None:
                    await session.reject("bad_request", "binary frames are not part of v1")
                else:
                    await session.handle(text)
        except WebSocketDisconnect:
            pass
        finally:
            await session.close()
            app.state.sessions.discard(session)

    return app


app = create_app()
