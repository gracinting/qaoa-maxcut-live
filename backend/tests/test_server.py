"""Phase 3: the server, tested over real sockets.

A uvicorn server runs in a thread on a free port and the tests talk to it with a
websockets client, so pacing, pause and stop are observed the way a browser sees them.
"""

import asyncio
import contextlib
import json
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Coroutine, Iterator
from dataclasses import dataclass
from typing import Any

import msgpack
import pytest
import uvicorn
from fastapi import FastAPI
from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import InvalidStatus

from qaoa import OptimizerConfig, QAOAModel, frame_record, make_graph, run, write_run
from server import session as session_module
from server.app import create_app
from server.protocol import FrameMessage, HelloMessage, RunFile

FRAME_KEYS = ["v", "type", "step", "gamma", "beta", "cost", "ratio", "p_opt", "grad_norm"]
FRAME_KEYS += ["z", "cut_prob", "top"]
PAUSE = '{"v":1,"type":"pause"}'
RESUME = '{"v":1,"type":"resume"}'
STOP = '{"v":1,"type":"stop"}'


@dataclass
class Server:
    host: str
    app: FastAPI

    @property
    def ws(self) -> str:
        return f"ws://{self.host}/ws"

    def get(self, path: str, origin: str | None = None) -> tuple[int, dict[str, str], bytes]:
        request = urllib.request.Request(f"http://{self.host}{path}")
        if origin:
            request.add_header("Origin", origin)
        try:
            with urllib.request.urlopen(request, timeout=5) as response:
                return response.status, dict(response.headers), response.read()
        except urllib.error.HTTPError as err:
            return err.code, dict(err.headers), err.read()


@pytest.fixture(scope="module")
def server(tmp_path_factory: pytest.TempPathFactory) -> Iterator[Server]:
    runs = tmp_path_factory.mktemp("runs")
    g = make_graph("ring", 6, seed=1)
    model = QAOAModel(g, 1)
    cfg = OptimizerConfig(steps=3, seed=1)
    write_run(runs / "ring-6-p1-s1.json", g, model, cfg, run(model, cfg))
    (runs / "index.json").write_text("[]")
    (runs / "broken.json").write_text("{not json")

    app = create_app(runs_dir=runs, record_dir=tmp_path_factory.mktemp("recordings"))
    srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_level="warning"))
    thread = threading.Thread(target=srv.run, daemon=True)
    thread.start()
    deadline = time.monotonic() + 10
    while not srv.started:
        assert thread.is_alive() and time.monotonic() < deadline, "server did not start"
        time.sleep(0.02)
    port = srv.servers[0].sockets[0].getsockname()[1]
    yield Server(f"127.0.0.1:{port}", app)
    srv.should_exit = True
    thread.join(timeout=5)


def drive[T](scenario: Coroutine[Any, Any, T]) -> T:
    return asyncio.run(asyncio.wait_for(scenario, 20))


def start_msg(n: int = 8, p: int = 1, steps: int = 20, speed: float = 60, **extra: Any) -> str:
    msg: dict[str, Any] = {
        "v": 1,
        "type": "start",
        "graph": {"kind": "ring", "n": n, "seed": 7},
        "p": p,
        "optimizer": {"name": "adam", "lr": 0.05, "steps": steps, "init": "random", "seed": 7},
        "steps_per_s": speed,
    }
    msg.update(extra)
    return json.dumps(msg)


async def recv(ws: ClientConnection, timeout: float = 5.0) -> dict[str, Any]:
    return json.loads(await asyncio.wait_for(ws.recv(), timeout))


async def recv_until(ws: ClientConnection, *types: str) -> list[dict[str, Any]]:
    msgs = []
    while True:
        msgs.append(await recv(ws))
        if msgs[-1]["type"] in types:
            return msgs


def test_ws_happy_path(server: Server) -> None:
    async def scenario() -> tuple[list[dict[str, Any]], float]:
        async with connect(server.ws) as ws:
            t0 = time.monotonic()
            await ws.send(start_msg(n=8, p=1, steps=20, speed=60))
            return await recv_until(ws, "done", "error"), time.monotonic() - t0

    msgs, elapsed = drive(scenario())
    assert [m["type"] for m in msgs] == ["hello"] + ["frame"] * 21 + ["done"]
    assert all(m["v"] == 1 for m in msgs)

    hello = msgs[0]
    HelloMessage.model_validate(hello, strict=False)
    g = make_graph("ring", 8, seed=7)
    assert hello["run_id"] == "ring-8-p1-s7"
    assert hello["graph"] == {
        "kind": "ring",
        "n": 8,
        "seed": 7,
        "edges": [list(e) for e in g.edges],
    }
    assert (hello["p"], hello["c_max"], hello["n_optimal"]) == (1, 8.0, 2)
    assert hello["optimal"] == ["01010101", "10101010"]
    assert hello["optimizer"] == {
        "name": "adam",
        "lr": 0.05,
        "steps": 20,
        "init": "random",
        "seed": 7,
    }

    # every frame is the run-file frame, field for field and in the same order
    frames = msgs[1:-1]
    assert [f["step"] for f in frames] == list(range(21))
    model = QAOAModel(g, 1)
    recorded = [frame_record(f) for f in run(model, OptimizerConfig(steps=20, seed=7))]
    for frame, record in zip(frames, recorded, strict=True):
        assert list(frame) == FRAME_KEYS
        FrameMessage.model_validate(frame)
        assert frame == {"v": 1, "type": "frame", **record}

    done = msgs[-1]
    assert done["step"] == 20
    best = max(frames[-1]["top"], key=lambda t: (t[2], t[1]))
    assert done["best"] == {"bits": best[0], "cut": best[2], "ratio": best[2] / 8.0}
    assert isinstance(done["wall_ms"], int) and done["wall_ms"] > 0
    assert elapsed >= 0.9 * 20 / 60, "21 frames at 60 steps per second cannot arrive faster"


@pytest.mark.parametrize("change", [("graph", "n", 17), ("p", None, 5)])
def test_ws_limits(server: Server, change: tuple[str, str | None, int]) -> None:
    msg = json.loads(start_msg())
    key, sub, value = change
    if sub:
        msg[key][sub] = value
    else:
        msg[key] = value

    async def scenario() -> tuple[dict[str, Any], list[dict[str, Any]]]:
        async with connect(server.ws) as ws:
            await ws.send(json.dumps(msg))
            err = await recv(ws)
            await ws.send(start_msg(steps=2))  # the socket stays usable
            return err, await recv_until(ws, "done", "error")

    err, msgs = drive(scenario())
    assert (err["v"], err["type"], err["code"]) == (1, "error", "limit_exceeded")
    assert err["message"]
    assert [m["type"] for m in msgs] == ["hello", "frame", "frame", "frame", "done"]


def test_ws_pause_resume(server: Server) -> None:
    async def scenario() -> tuple[int, dict[str, Any], dict[str, Any]]:
        async with connect(server.ws) as ws:
            await ws.send(start_msg(steps=300, speed=30))
            msgs = await recv_until(ws, "frame")
            for _ in range(3):
                msgs.append(await recv(ws))
            last = msgs[-1]["step"]
            await ws.send(PAUSE)
            # drain frames the server sent before it read the pause
            with contextlib.suppress(TimeoutError):
                while True:
                    in_flight = await recv(ws, timeout=0.1)
                    assert in_flight["type"] == "frame"
                    last = in_flight["step"]
            with pytest.raises(TimeoutError):  # then silence for 300 ms
                await recv(ws, timeout=0.3)
            await ws.send(RESUME)
            resumed = await recv(ws)
            await ws.send(STOP)
            done = (await recv_until(ws, "done", "error"))[-1]
            return last, resumed, done

    last, resumed, done = drive(scenario())
    assert resumed["type"] == "frame" and resumed["step"] == last + 1
    assert done["type"] == "done" and done["step"] >= resumed["step"]


def test_ws_already_running(server: Server) -> None:
    async def scenario() -> tuple[list[dict[str, Any]], dict[str, Any], dict[str, Any]]:
        async with connect(server.ws) as ws:
            await ws.send(start_msg(steps=300, speed=30))
            await recv_until(ws, "frame")
            await ws.send(start_msg(steps=5))
            before = await recv_until(ws, "error")
            after = await recv(ws)  # the first run continues
            await ws.send(PAUSE)
            await asyncio.sleep(0.2)
            await ws.send(start_msg(steps=5))  # paused still counts as running
            paused = (await recv_until(ws, "error"))[-1]
            return before, after, paused

    before, after, paused = drive(scenario())
    assert before[-1]["code"] == "already_running"
    assert all(m["type"] == "frame" for m in before[:-1])
    assert after["type"] == "frame"
    assert paused["code"] == "already_running"


def test_ws_stop_sends_done(server: Server) -> None:
    async def scenario() -> list[dict[str, Any]]:
        async with connect(server.ws) as ws:
            await ws.send(start_msg(steps=300, speed=60))
            msgs = await recv_until(ws, "frame")
            for _ in range(4):
                msgs.append(await recv(ws))
            await ws.send(STOP)
            msgs += await recv_until(ws, "done", "error")
            with pytest.raises(TimeoutError):  # nothing follows done
                await recv(ws, timeout=0.2)
            return msgs

    msgs = drive(scenario())
    done = msgs[-1]
    frames = [m for m in msgs if m["type"] == "frame"]
    assert done["type"] == "done"
    assert done["step"] == frames[-1]["step"] < 300
    best = max(frames[-1]["top"], key=lambda t: (t[2], t[1]))
    assert done["best"]["bits"] == best[0]


def test_ws_stop_while_paused_and_restart(server: Server) -> None:
    async def scenario() -> tuple[dict[str, Any], list[dict[str, Any]]]:
        async with connect(server.ws) as ws:
            await ws.send(start_msg(steps=300, speed=30))
            await recv_until(ws, "frame")
            await ws.send(PAUSE)
            await asyncio.sleep(0.15)
            await ws.send(STOP)
            done = (await recv_until(ws, "done", "error"))[-1]
            await ws.send(start_msg(steps=2))  # a finished socket accepts a new run
            return done, await recv_until(ws, "done", "error")

    done, second = drive(scenario())
    assert done["type"] == "done"
    assert [m["type"] for m in second] == ["hello", "frame", "frame", "frame", "done"]


def test_ws_set_speed_changes_pacing(server: Server) -> None:
    async def scenario() -> tuple[float, float]:
        async with connect(server.ws) as ws:
            await ws.send(start_msg(steps=300, speed=4))
            await recv_until(ws, "frame")
            t0 = time.monotonic()
            await recv(ws)
            await recv(ws)
            slow = (time.monotonic() - t0) / 2
            await ws.send('{"v":1,"type":"set_speed","steps_per_s":60}')
            await recv(ws)  # the change takes effect without waiting out the slow interval
            t1 = time.monotonic()
            for _ in range(12):
                await recv(ws)
            fast = (time.monotonic() - t1) / 12
            await ws.send(STOP)
            await recv_until(ws, "done")
            return slow, fast

    slow, fast = drive(scenario())
    assert 0.2 <= slow <= 0.35, f"4 steps per second should be about 250 ms apart, got {slow:.3f}"
    assert fast <= 0.06, f"60 steps per second should be about 17 ms apart, got {fast:.3f}"


def test_ws_pacing_does_not_drift(server: Server) -> None:
    async def scenario() -> float:
        async with connect(server.ws) as ws:
            await ws.send(start_msg(steps=300, speed=60))
            await recv_until(ws, "frame")
            t0 = time.monotonic()
            for _ in range(60):
                await recv(ws)
            elapsed = time.monotonic() - t0
            await ws.send(STOP)
            await recv_until(ws, "done")
            return elapsed

    elapsed = drive(scenario())
    # sleeping "interval minus elapsed" each step adds every timer overshoot: about 6% here
    assert 0.94 <= elapsed <= 1.06, f"60 frames at 60 steps per second took {elapsed:.3f} s"


def test_ws_untimely_and_malformed_requests(server: Server) -> None:
    async def scenario() -> list[dict[str, Any]]:
        async with connect(server.ws) as ws:
            replies = []
            for raw in (PAUSE, RESUME, STOP, "not json", '{"v":2,"type":"pause"}'):
                await ws.send(raw)
                replies.append(await recv(ws))
            await ws.send(b"\x00\x01")  # binary frames are not part of v1
            replies.append(await recv(ws))
            await ws.send('{"v":1,"type":"ping"}')
            replies.append(await recv(ws))
            return replies

    *errors, pong = drive(scenario())
    assert [e["code"] for e in errors] == ["bad_request"] * 6
    assert pong == {"v": 1, "type": "pong"}


def test_ws_explicit_edges(server: Server) -> None:
    graph = {"edges": [[0, 1, 1.0], [1, 2, 2.0], [2, 0, 1.0]]}

    async def scenario() -> list[dict[str, Any]]:
        async with connect(server.ws) as ws:
            await ws.send(start_msg(steps=3, graph=graph, top_k=2))
            return await recv_until(ws, "done", "error")

    hello, *frames, done = drive(scenario())
    assert hello["graph"]["kind"] == "custom" and hello["graph"]["n"] == 3
    assert hello["graph"]["edges"] == [[0, 1, 1.0], [0, 2, 1.0], [1, 2, 2.0]]
    assert (hello["c_max"], hello["n_optimal"]) == (3.0, 4)
    assert len(frames) == 4 and all(len(f["top"]) == 2 for f in frames)
    assert done["type"] == "done"


def test_ws_disconnect_cancels_the_run(server: Server) -> None:
    async def scenario() -> None:
        async with connect(server.ws) as ws:
            await ws.send(start_msg(steps=1000, speed=2))
            await recv_until(ws, "frame")
            assert len(server.app.state.sessions) == 1
        deadline = time.monotonic() + 3
        while server.app.state.sessions and time.monotonic() < deadline:
            await asyncio.sleep(0.02)

    drive(scenario())
    assert not server.app.state.sessions, "the session should end with its socket"


def test_ws_rejects_a_foreign_origin(server: Server) -> None:
    async def scenario(origin: str) -> dict[str, Any]:
        async with connect(server.ws, origin=origin) as ws:  # type: ignore[arg-type]
            await ws.send('{"v":1,"type":"ping"}')
            return await recv(ws)

    assert drive(scenario("http://localhost:5173")) == {"v": 1, "type": "pong"}
    with pytest.raises(InvalidStatus) as err:
        drive(scenario("https://example.com"))
    assert err.value.response.status_code == 403


def test_health(server: Server) -> None:
    status, _, body = server.get("/health")
    health = json.loads(body)
    assert status == 200
    assert health["status"] == "ok" and health["protocol"] == 1 and health["version"]
    assert health["limits"]["n"] == {"min": 4, "max": 16, "default": 12}
    assert health["limits"]["p"] == {"min": 1, "max": 4, "default": 2}


def test_runs_lists_and_serves_recorded_files(server: Server) -> None:
    status, headers, body = server.get("/runs", origin="http://localhost:5173")
    assert status == 200
    assert headers.get("access-control-allow-origin") == "http://localhost:5173"
    runs = json.loads(body)["runs"]
    assert [r["run_id"] for r in runs] == ["ring-6-p1-s1"]  # index.json and broken.json skipped
    assert runs[0] == {
        "run_id": "ring-6-p1-s1",
        "url": "/runs/ring-6-p1-s1.json",
        "kind": "ring",
        "n": 6,
        "p": 1,
        "steps": 3,
        "init": "random",
        "created": runs[0]["created"],
    }
    status, _, body = server.get(runs[0]["url"])
    assert status == 200 and json.loads(body)["meta"]["run_id"] == "ring-6-p1-s1"


@pytest.mark.parametrize("path", ["/runs/missing.json", "/runs/..%2Fpyproject.toml", "/runs/x.txt"])
def test_runs_serves_nothing_else(server: Server, path: str) -> None:
    assert server.get(path)[0] == 404


def test_cors_ignores_unknown_origins(server: Server) -> None:
    _, headers, _ = server.get("/health", origin="https://example.com")
    assert "access-control-allow-origin" not in {k.lower() for k in headers}


# --- stretch: msgpack frames, chosen by WebSocket subprotocol

MSGPACK = "qaoa.v1.msgpack"


def without_wall_ms(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{k: v for k, v in m.items() if k != "wall_ms"} for m in messages]


def test_ws_msgpack_frames_carry_the_same_messages(server: Server) -> None:
    async def scenario(subprotocols: list[str] | None) -> tuple[str | None, list[Any]]:
        async with connect(server.ws, subprotocols=subprotocols) as ws:  # type: ignore[arg-type]
            await ws.send(start_msg(steps=6))
            raw = []
            while True:
                raw.append(await asyncio.wait_for(ws.recv(), 5))
                decoded = (
                    msgpack.unpackb(raw[-1]) if isinstance(raw[-1], bytes) else json.loads(raw[-1])
                )
                if decoded["type"] in ("done", "error"):
                    return ws.subprotocol, raw

    chosen, packed = drive(scenario([MSGPACK, "qaoa.v1.json"]))
    assert chosen == MSGPACK
    assert all(isinstance(m, bytes) for m in packed)
    default, text = drive(scenario(None))
    assert default is None and all(isinstance(m, str) for m in text)

    from_msgpack = [msgpack.unpackb(m) for m in packed]
    from_json = [json.loads(m) for m in text]
    assert [m["type"] for m in from_msgpack] == ["hello"] + ["frame"] * 7 + ["done"]
    assert without_wall_ms(from_msgpack) == without_wall_ms(from_json)
    # Not smaller: a float rounded to 5 decimals is about 7 characters of JSON and always 9
    # bytes of msgpack. The two encodings come out within a few percent of each other.
    sizes = sum(map(len, packed)), sum(len(m.encode()) for m in text)
    assert 0.85 < sizes[0] / sizes[1] < 1.15


def test_ws_subprotocol_negotiation(server: Server) -> None:
    async def scenario(subprotocols: list[str]) -> tuple[str | None, bool]:
        async with connect(server.ws, subprotocols=subprotocols) as ws:  # type: ignore[arg-type]
            await ws.send('{"v":1,"type":"ping"}')
            return ws.subprotocol, isinstance(await ws.recv(), str)

    assert drive(scenario(["qaoa.v1.json"])) == ("qaoa.v1.json", True)
    assert drive(scenario(["something-else"])) == (None, True)  # unknown: plain JSON


def test_ws_msgpack_accepts_packed_and_text_requests(server: Server) -> None:
    async def scenario() -> list[dict[str, Any]]:
        async with connect(server.ws, subprotocols=[MSGPACK]) as ws:  # type: ignore[list-item]
            replies = []
            await ws.send(msgpack.packb({"v": 1, "type": "ping"}))
            replies.append(msgpack.unpackb(await ws.recv()))
            await ws.send('{"v":1,"type":"ping"}')
            replies.append(msgpack.unpackb(await ws.recv()))
            await ws.send(b"\xc1")  # never valid msgpack
            replies.append(msgpack.unpackb(await ws.recv()))
            return replies

    pong, pong_again, error = drive(scenario())
    assert pong == pong_again == {"v": 1, "type": "pong"}
    assert (error["type"], error["code"]) == ("error", "bad_request")


# --- stretch: server-side recording, `record: true` on start


def test_ws_record_writes_the_run_file(server: Server) -> None:
    async def scenario() -> list[dict[str, Any]]:
        async with connect(server.ws) as ws:
            await ws.send(start_msg(steps=5, record=True))
            return await recv_until(ws, "done", "error")

    msgs = drive(scenario())
    done = msgs[-1]
    assert done["type"] == "done"
    assert done["recorded"].startswith("/runs/ring-8-p1-s7-") and done["recorded"].endswith(".json")

    status, _, body = server.get(done["recorded"])
    assert status == 200
    doc = RunFile.model_validate_json(body, strict=True)
    assert doc.meta.run_id == "ring-8-p1-s7" and doc.meta.wall_ms == done["wall_ms"]
    # the file holds exactly the frames that were streamed
    assert json.loads(body)["frames"] == [
        {k: v for k, v in m.items() if k not in ("v", "type")} for m in msgs[1:-1]
    ]
    listed = json.loads(server.get("/runs")[2])["runs"]
    assert done["recorded"] in [r["url"] for r in listed]


def test_ws_record_keeps_what_was_sent_when_stopped(server: Server) -> None:
    async def scenario() -> list[dict[str, Any]]:
        async with connect(server.ws) as ws:
            await ws.send(start_msg(steps=300, speed=60, record=True))
            msgs = await recv_until(ws, "frame")
            for _ in range(3):
                msgs.append(await recv(ws))
            await ws.send(STOP)
            return msgs + await recv_until(ws, "done", "error")

    msgs = drive(scenario())
    done = msgs[-1]
    frames = [m for m in msgs if m["type"] == "frame"]
    recorded = json.loads(server.get(done["recorded"])[2])
    assert [f["step"] for f in recorded["frames"]] == [f["step"] for f in frames]
    assert recorded["meta"]["optimizer"]["steps"] == 300


def test_ws_done_names_no_file_unless_asked(server: Server) -> None:
    async def scenario() -> dict[str, Any]:
        async with connect(server.ws) as ws:
            await ws.send(start_msg(steps=2))
            return (await recv_until(ws, "done", "error"))[-1]

    assert "recorded" not in drive(scenario())


def test_ws_record_stops_at_the_recordings_limit(
    server: Server, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(session_module, "MAX_RECORDINGS", 0)

    async def scenario() -> tuple[dict[str, Any], list[dict[str, Any]]]:
        async with connect(server.ws) as ws:
            await ws.send(start_msg(steps=2, record=True))
            refused = await recv(ws)
            await ws.send(start_msg(steps=2))  # still usable without recording
            return refused, await recv_until(ws, "done", "error")

    refused, msgs = drive(scenario())
    assert (refused["type"], refused["code"]) == ("error", "limit_exceeded")
    assert msgs[-1]["type"] == "done"
