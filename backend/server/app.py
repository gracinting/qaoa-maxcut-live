"""FastAPI application.

Phase 3 adds /ws, /health and /runs. Phase 0 only provides the ASGI object so
`make dev` can start uvicorn.
"""

from fastapi import FastAPI

app = FastAPI(title="QAOA Max-Cut Live")
