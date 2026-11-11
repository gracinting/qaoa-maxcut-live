"""Phase 3: the wire-protocol models, error classification and generated files."""

import json
from pathlib import Path

import pytest

from qaoa import MAX_NODES, OptimizerConfig, QAOAModel, make_graph, run, write_run
from qaoa.optimize import MAX_STEPS
from qaoa.qaoa import MAX_LAYERS
from server import codegen
from server.protocol import (
    LIMITS,
    GraphSpec,
    PauseMessage,
    PingMessage,
    ProtocolError,
    RunFile,
    SetSpeedMessage,
    StartMessage,
    parse_client_message,
)
from server.session import build_graph

START = {
    "v": 1,
    "type": "start",
    "graph": {"kind": "ring", "n": 8, "seed": 7},
    "p": 1,
    "optimizer": {"name": "adam", "lr": 0.05, "steps": 20, "init": "random", "seed": 7},
    "steps_per_s": 60,
}


def start(**changes: object) -> str:
    """START with dotted-path overrides: start(**{"graph.n": 17})."""
    msg = json.loads(json.dumps(START))
    for dotted, value in changes.items():
        *parents, leaf = dotted.split(".")
        target = msg
        for key in parents:
            target = target[key]
        if value is ...:
            del target[leaf]
        else:
            target[leaf] = value
    return json.dumps(msg)


def test_parse_start_fills_defaults() -> None:
    msg = parse_client_message(json.dumps(START))
    assert isinstance(msg, StartMessage)
    assert msg.graph.kind == "ring" and msg.graph.n == 8 and msg.graph.weighted is False
    assert msg.p == 1 and msg.steps_per_s == 60 and msg.top_k == 8
    assert msg.optimizer.steps == 20


def test_parse_control_messages() -> None:
    assert isinstance(parse_client_message('{"v":1,"type":"pause"}'), PauseMessage)
    assert isinstance(parse_client_message(b'{"v":1,"type":"ping"}'), PingMessage)
    speed = parse_client_message('{"v":1,"type":"set_speed","steps_per_s":2.5}')
    assert isinstance(speed, SetSpeedMessage) and speed.steps_per_s == 2.5


@pytest.mark.parametrize(
    "raw",
    [
        start(**{"graph.n": 17}),
        start(**{"graph.n": 3}),
        start(p=5),
        start(p=0),
        start(**{"optimizer.steps": 1001}),
        start(steps_per_s=61),
        start(steps_per_s=0.5),
        start(top_k=33),
        start(graph={"edges": [[0, 16, 1.0]]}),
        '{"v":1,"type":"set_speed","steps_per_s":120}',
    ],
)
def test_limit_violations_are_limit_exceeded(raw: str) -> None:
    with pytest.raises(ProtocolError) as err:
        parse_client_message(raw)
    assert err.value.code == "limit_exceeded"
    assert err.value.message


@pytest.mark.parametrize(
    "raw",
    [
        "not json",
        "[1, 2]",
        '{"type":"pause"}',
        '{"v":2,"type":"pause"}',
        '{"v":1,"type":"rewind"}',
        '{"v":1,"type":"pause","extra":true}',
        start(p="two"),
        start(p=...),
        start(**{"optimizer.name": "sgd"}),
        start(**{"optimizer.lr": 0}),
        start(**{"optimizer.seed": ...}),
        start(**{"graph.kind": "torus"}),
        start(graph={"kind": "ring"}),  # n is required with kind
        start(graph={}),  # neither kind nor edges
        start(graph={"kind": "ring", "n": 8, "edges": [[0, 1, 1.0]]}),  # both
        start(graph={"edges": []}),
        start(graph={"edges": [[0, 0, 1.0]]}),  # self-loop
        start(graph={"edges": [[0, 1, 1.0], [1, 0, 2.0]]}),  # duplicate
        start(graph={"edges": [[0, 1, -1.0]]}),
        start(graph={"edges": [[0, 5, 1.0]], "n": 4}),  # n too small for the edges
    ],
)
def test_malformed_messages_are_bad_request(raw: str) -> None:
    with pytest.raises(ProtocolError) as err:
        parse_client_message(raw)
    assert err.value.code == "bad_request"
    assert err.value.message


def test_limits_match_the_engine() -> None:
    assert LIMITS["n"]["max"] == MAX_NODES == 16
    assert LIMITS["p"]["max"] == MAX_LAYERS == 4
    assert LIMITS["steps"]["max"] == MAX_STEPS == 1000
    assert LIMITS["steps_per_s"] == {"min": 1, "max": 60, "default": 12}
    assert LIMITS["top_k"] == {"min": 1, "max": 32, "default": 8}


def test_build_graph_from_kind_matches_make_graph() -> None:
    spec = GraphSpec(kind="small_world", n=10, seed=4, weighted=True)
    assert build_graph(spec) == make_graph("small_world", 10, seed=4, weighted=True)


def test_build_graph_from_edges_normalizes() -> None:
    g = build_graph(GraphSpec(edges=[(2, 0, 1.0), (1, 2, 2.0), (0, 1, 1.0)], seed=3))
    assert (g.kind, g.n, g.seed) == ("custom", 3, 3)
    assert g.edges == ((0, 1, 1.0), (0, 2, 1.0), (1, 2, 2.0))
    assert build_graph(GraphSpec(edges=[(0, 1, 1.0)], n=5)).n == 5


@pytest.mark.parametrize("spec", [{"kind": "wan", "n": 10}, {"kind": "regular3", "n": 7}])
def test_build_graph_rejections_are_bad_request(spec: dict) -> None:
    with pytest.raises(ProtocolError) as err:
        build_graph(GraphSpec(**spec))
    assert err.value.code == "bad_request"


def test_recorded_run_file_matches_the_schema(tmp_path: Path) -> None:
    g = make_graph("wan", 12, seed=7)
    model = QAOAModel(g, 2)
    cfg = OptimizerConfig(steps=5, seed=7)
    write_run(tmp_path / "run.json", g, model, cfg, run(model, cfg))
    doc = RunFile.model_validate_json((tmp_path / "run.json").read_text(), strict=True)
    assert doc.meta.run_id == "wan-12-p2-s7" and len(doc.frames) == 6


def assert_fresh(path: Path, expected: str) -> None:
    assert path.exists(), f"{path} is missing; run `make types`"
    assert path.read_text(encoding="utf-8") == expected, f"{path} is stale; run `make types`"


def test_protocol_doc_fresh() -> None:
    assert_fresh(codegen.PROTOCOL_MD, codegen.protocol_markdown())


def test_protocol_types_fresh() -> None:
    assert_fresh(codegen.PROTOCOL_TS, codegen.typescript())


def test_replay_fixtures_fresh() -> None:
    for path, text in codegen.replay_fixtures().items():
        assert_fresh(path, text)


def test_protocol_doc_covers_every_message() -> None:
    doc = codegen.protocol_markdown()
    for name in ("start", "pause", "resume", "stop", "set_speed", "ping"):
        assert f"`{name}`" in doc
    for name in ("hello", "frame", "done", "error", "pong"):
        assert f"`{name}`" in doc
    for code in ("bad_request", "limit_exceeded", "already_running", "internal"):
        assert code in doc


def test_typescript_matches_the_normative_shapes() -> None:
    ts = codegen.typescript()
    assert "export type Edge = [i: number, j: number, w: number]" in ts
    assert "export type TopEntry = [bits: string, prob: number, cut: number]" in ts
    assert "export type ClientMessage =" in ts and "export type ServerMessage =" in ts
    assert "kind?: GraphKind" in ts and "top_k?: number" in ts
    assert "type: 'frame'" in ts and "v: 1" in ts
    assert "null" not in ts
