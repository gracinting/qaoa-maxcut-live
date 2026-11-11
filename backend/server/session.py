"""One optimizer session per socket: the state machine, pacing, pause and speed (Phase 3).

    idle --start--> running <--pause/resume--> paused
                       |                          |
                       +---- last frame or stop --+--> done --start--> running

A Session never touches the socket; it is handed a `send(text)` coroutine. Two
tasks share it. The socket's receive loop calls `handle()` for each message and
only flips flags and events. A driver task, created by `start`, owns the
optimizer generator: it advances it in a worker thread, sends each frame, and
sleeps out the rest of the step interval.
"""

import asyncio
import contextlib
import json
import logging
from collections.abc import Awaitable, Callable, Iterator
from enum import StrEnum
from typing import Any

from qaoa.graphs import Graph, make_graph
from qaoa.optimize import Frame, OptimizerConfig, run
from qaoa.qaoa import QAOAModel
from qaoa.recorder import (
    frame_record,
    graph_record,
    optimal_bitstrings,
    optimizer_record,
    run_id,
)

from .protocol import (
    PROTOCOL_VERSION,
    GraphSpec,
    PauseMessage,
    PingMessage,
    ProtocolError,
    ResumeMessage,
    SetSpeedMessage,
    StartMessage,
    StopMessage,
    parse_client_message,
)

log = logging.getLogger("qaoa.session")

Send = Callable[[str], Awaitable[None]]
MAX_CATCH_UP_S = 0.25  # how late a step may be and still keep its place in the schedule


class State(StrEnum):
    IDLE = "idle"
    RUNNING = "running"
    PAUSED = "paused"
    DONE = "done"


def build_graph(spec: GraphSpec) -> Graph:
    """The engine graph for a validated GraphSpec."""
    if spec.edges is not None:
        edges = tuple(sorted((min(i, j), max(i, j), float(w)) for i, j, w in spec.edges))
        n = spec.n if spec.n is not None else max(j for _, j, _ in edges) + 1
        return Graph(n=n, edges=edges, kind="custom", seed=spec.seed)
    assert spec.kind is not None and spec.n is not None  # GraphSpec's validator guarantees it
    try:
        return make_graph(spec.kind, spec.n, spec.seed, weighted=spec.weighted)
    except ValueError as err:  # for example wan with n other than 12
        raise ProtocolError("bad_request", f"graph: {err}") from err


def encode(kind: str, payload: dict[str, Any]) -> str:
    """One message as compact JSON, envelope first. Run files use the same separators."""
    return json.dumps({"v": PROTOCOL_VERSION, "type": kind, **payload}, separators=(",", ":"))


def hello_text(graph: Graph, model: QAOAModel, cfg: OptimizerConfig) -> str:
    return encode(
        "hello",
        {
            "run_id": run_id(graph, model.p, cfg.seed),
            "graph": graph_record(graph),
            "p": model.p,
            "optimizer": optimizer_record(cfg),
            "c_max": model.c_max,
            "n_optimal": model.n_optimal,
            "optimal": optimal_bitstrings(model),
        },
    )


def best_of(record: dict[str, Any], c_max: float) -> dict[str, Any]:
    """The best cut among a frame's `top` entries; the first of equals is the more probable."""
    bits, _, cut = max(record["top"], key=lambda entry: (entry[2], entry[1]))
    return {"bits": bits, "cut": cut, "ratio": cut / c_max}


def done_text(last: dict[str, Any], c_max: float, wall_ms: int) -> str:
    return encode("done", {"step": last["step"], "best": best_of(last, c_max), "wall_ms": wall_ms})


def error_text(code: str, message: str) -> str:
    return encode("error", {"code": code, "message": message})


class Session:
    def __init__(self, send: Send) -> None:
        self.state = State.IDLE
        self._send = send
        self._send_lock = asyncio.Lock()  # the receive loop and the driver both send
        self._gone = False  # a send failed: the socket is closed
        self._task: asyncio.Task[None] | None = None
        self._speed = 12.0
        self._stopping = False
        self._resumed = asyncio.Event()  # cleared while paused
        self._changed = asyncio.Event()  # wakes the pacing sleep on set_speed and stop
        self._resumed.set()

    async def handle(self, raw: str | bytes) -> None:
        """Process one client message. Never raises for anything the client did."""
        try:
            await self._dispatch(parse_client_message(raw))
        except ProtocolError as err:
            await self.reject(err.code, err.message)
        except Exception:
            log.exception("failed to handle a message")
            await self.reject("internal", "the server failed; see its log")

    async def reject(self, code: str, message: str) -> None:
        await self._emit(error_text(code, message))

    async def close(self) -> None:
        """The socket is gone: cancel the run."""
        task, self._task = self._task, None
        if task is not None and not task.done():
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
        self.state = State.DONE

    # ------------------------------------------------------------- messages

    async def _dispatch(self, msg: Any) -> None:
        match msg:
            case StartMessage():
                await self._start(msg)
            case PauseMessage():
                self._require_run()
                if self.state is State.RUNNING and not self._stopping:
                    self.state = State.PAUSED
                    self._resumed.clear()
            case ResumeMessage():
                self._require_run()
                if self.state is State.PAUSED:
                    self.state = State.RUNNING
                    self._resumed.set()
            case StopMessage():
                self._require_run()
                self._stopping = True
                self._resumed.set()
                self._changed.set()
            case SetSpeedMessage():
                self._speed = msg.steps_per_s
                self._changed.set()
            case PingMessage():
                await self._emit(encode("pong", {}))

    def _require_run(self) -> None:
        if self.state not in (State.RUNNING, State.PAUSED):
            raise ProtocolError("bad_request", "no run is in progress")

    async def _start(self, msg: StartMessage) -> None:
        if self.state in (State.RUNNING, State.PAUSED):
            raise ProtocolError("already_running", "a run is in progress; stop it first")
        loop = asyncio.get_running_loop()
        t0 = loop.time()
        graph = build_graph(msg.graph)
        o = msg.optimizer
        cfg = OptimizerConfig(name=o.name, lr=o.lr, steps=o.steps, init=o.init, seed=o.seed)
        # brute force and the sign matrices are 2^n work: keep them off the event loop
        model = await asyncio.to_thread(QAOAModel, graph, msg.p)
        frames = run(model, cfg, top_k=msg.top_k)
        first = await asyncio.to_thread(next, frames)  # frame 0 always exists

        self._speed = msg.steps_per_s
        self._stopping = False
        self._resumed.set()
        self._changed.clear()
        self.state = State.RUNNING
        await self._emit(hello_text(graph, model, cfg))
        record = frame_record(first)
        await self._emit(encode("frame", record))
        self._task = asyncio.create_task(self._drive(frames, record, cfg.steps, model.c_max, t0))

    # --------------------------------------------------------------- driver

    async def _drive(
        self, frames: Iterator[Frame], last: dict[str, Any], steps: int, c_max: float, t0: float
    ) -> None:
        """Send frames 1 to `steps`, then `done`. `last` is the last frame that was sent."""
        loop = asyncio.get_running_loop()
        due = loop.time()  # when the latest step was due; frame 0 has just been sent
        try:
            while last["step"] < steps and not self._gone:
                await self._pace(due)
                paused = not self._resumed.is_set()
                if not await self._until_resumed():
                    break
                # Steps are due at due, due + interval, ... Timing each sleep from the end
                # of the last one instead would add up every timer overshoot (6% at 60
                # steps per second). A short stall is made up; a pause, or a step that is
                # badly late, starts a new schedule instead of a burst of frames.
                target = due + 1 / self._speed
                now = loop.time()
                due = now if paused or now - target > MAX_CATCH_UP_S else target
                frame = await asyncio.to_thread(next, frames, None)
                if frame is None:
                    break
                held = not self._resumed.is_set()
                if not await self._until_resumed():
                    break  # stopped while this step was computing: drop it
                if held:
                    due = loop.time()  # pace from the resume, not from before the pause
                last = frame_record(frame)
                await self._emit(encode("frame", last))
            self.state = State.DONE
            await self._emit(done_text(last, c_max, round((loop.time() - t0) * 1000)))
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("the run failed")
            self.state = State.DONE
            await self.reject("internal", "the run failed; see the server log")

    async def _until_resumed(self) -> bool:
        """Wait out a pause. False means the run was stopped."""
        await self._resumed.wait()
        return not self._stopping

    async def _pace(self, due: float) -> None:
        """Sleep until `due + 1 / speed`, waking early when the speed changes or on stop."""
        loop = asyncio.get_running_loop()
        while not self._stopping:
            remaining = due + 1 / self._speed - loop.time()
            if remaining <= 0:
                return
            self._changed.clear()
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(self._changed.wait(), remaining)

    async def _emit(self, text: str) -> None:
        if self._gone:
            return
        async with self._send_lock:
            try:
                await self._send(text)
            except Exception:  # the peer left; the receive loop will close this session
                self._gone = True
