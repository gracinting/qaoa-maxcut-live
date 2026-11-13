"""Phase 2: the run-file format, frozen because the browser replays it."""

import json
from pathlib import Path

import numpy as np
import pytest

from qaoa.graphs import make_graph
from qaoa.optimize import OptimizerConfig, run
from qaoa.qaoa import QAOAModel
from qaoa.recorder import Landscape, add_landscape, read_run, write_run
from qaoa.statevector import cost_vector, expectation, qaoa_state

FRAME_KEYS = [
    "step",
    "gamma",
    "beta",
    "cost",
    "ratio",
    "p_opt",
    "grad_norm",
    "z",
    "cut_prob",
    "top",
]


def record(path: Path, kind: str = "wan", n: int = 12, p: int = 2, steps: int = 12, seed: int = 7):
    g = make_graph(kind, n, seed=seed)
    model = QAOAModel(g, p)
    cfg = OptimizerConfig(steps=steps, seed=seed)
    frames = list(run(model, cfg))
    meta = write_run(path, g, model, cfg, iter(frames))
    return g, model, cfg, frames, meta


def test_run_file_format(tmp_path: Path) -> None:
    g, model, _cfg, frames, meta = record(tmp_path / "run.json")
    doc = json.loads((tmp_path / "run.json").read_text())
    assert doc["version"] == 1
    assert list(doc["meta"]) == [
        "run_id", "created", "graph", "p", "optimizer",
        "c_max", "n_optimal", "optimal", "wall_ms",
    ]  # fmt: skip
    assert doc["meta"]["run_id"] == meta.run_id == "wan-12-p2-s7"
    assert doc["meta"]["graph"] == {
        "kind": "wan",
        "n": 12,
        "seed": 7,
        "edges": [[i, j, w] for i, j, w in g.edges],
    }
    assert doc["meta"]["optimizer"] == {
        "name": "adam", "lr": 0.05, "steps": 12, "init": "random", "seed": 7,
    }  # fmt: skip
    assert doc["meta"]["c_max"] == model.c_max
    assert doc["meta"]["n_optimal"] == model.n_optimal
    assert len(doc["frames"]) == len(frames)
    for frame in doc["frames"]:
        assert list(frame) == FRAME_KEYS
        assert len(frame["z"]) == 12 and len(frame["cut_prob"]) == len(g.edges)
        assert all(isinstance(t, list) and len(t) == 3 for t in frame["top"])


def test_optimal_list_is_capped_at_16(tmp_path: Path) -> None:
    _, model, *_ = record(tmp_path / "k.json", kind="ring", n=9, steps=1)  # 18 optima
    doc = json.loads((tmp_path / "k.json").read_text())
    assert model.n_optimal == 18
    assert doc["meta"]["n_optimal"] == 18
    assert len(doc["meta"]["optimal"]) == 16


def test_floats_rounded_to_5_decimals(tmp_path: Path) -> None:
    record(tmp_path / "r.json")
    doc = json.loads((tmp_path / "r.json").read_text())
    for frame in doc["frames"]:
        values = [frame["cost"], frame["ratio"], frame["p_opt"], frame["grad_norm"]]
        values += frame["gamma"] + frame["beta"] + frame["z"] + frame["cut_prob"]
        values += [x for _, prob, cut in frame["top"] for x in (prob, cut)]
        for v in values:
            assert round(v, 5) == v
            assert not (v == 0 and str(v).startswith("-")), "negative zero leaked"


def test_round_trip(tmp_path: Path) -> None:
    g, _, cfg, frames, meta = record(tmp_path / "rt.json")
    meta2, frames2 = read_run(tmp_path / "rt.json")
    assert meta2 == meta
    assert meta2.graph == g
    assert meta2.optimizer == cfg
    assert len(frames2) == len(frames)
    for a, b in zip(frames, frames2, strict=True):
        assert b.step == a.step
        np.testing.assert_allclose(b.gamma, a.gamma, atol=1e-5)
        np.testing.assert_allclose(b.beta, a.beta, atol=1e-5)
        assert b.grad_norm == pytest.approx(a.grad_norm, abs=1e-5)
        for field in ("cost", "ratio", "p_opt"):
            assert getattr(b.obs, field) == pytest.approx(getattr(a.obs, field), abs=1e-5)
        for field in ("z", "cut_prob"):
            np.testing.assert_allclose(getattr(b.obs, field), getattr(a.obs, field), atol=1e-5)
        np.testing.assert_allclose(b.obs.zz, a.obs.zz, atol=2e-5)
        assert [t[0] for t in b.obs.top] == [t[0] for t in a.obs.top]
        np.testing.assert_allclose(
            [t[1:] for t in b.obs.top], [t[1:] for t in a.obs.top], atol=1e-5
        )


def test_observables_sum(tmp_path: Path) -> None:
    g, *_ = record(tmp_path / "s.json", steps=40)
    _, frames = read_run(tmp_path / "s.json")
    weights = np.array([w for *_, w in g.edges])
    for frame in frames:
        assert abs(float(frame.obs.cut_prob @ weights) - frame.obs.cost) < 1e-4


def test_same_seed_byte_identical(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SOURCE_DATE_EPOCH", "1762790400")
    record(tmp_path / "a.json", seed=7)
    record(tmp_path / "b.json", seed=7)
    record(tmp_path / "c.json", seed=8)
    a, b, c = ((tmp_path / f"{x}.json").read_bytes() for x in "abc")
    assert a == b
    assert a != c
    meta = json.loads(a)["meta"]
    assert meta["created"] == "2025-11-10T16:00:00Z"
    assert meta["wall_ms"] == 0


def test_unpinned_run_records_real_time(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("SOURCE_DATE_EPOCH", raising=False)
    *_, meta = record(tmp_path / "t.json", steps=30)
    assert meta.created.endswith("Z") and meta.created[:2] == "20"
    assert meta.wall_ms >= 0


# --- the p = 1 landscape (stretch), stored under meta.landscape


def test_a_run_file_has_no_landscape_until_one_is_added(tmp_path: Path) -> None:
    *_, meta = record(tmp_path / "run.json", kind="ring", n=8, p=1)
    assert meta.landscape is None
    assert "landscape" not in json.loads((tmp_path / "run.json").read_text())["meta"]
    assert read_run(tmp_path / "run.json")[0].landscape is None


def test_add_landscape_writes_the_cost_surface(tmp_path: Path) -> None:
    path = tmp_path / "run.json"
    g, *_ = record(path, kind="ring", n=8, p=1)
    frames_before = path.read_text().split('"frames":[', 1)[1]

    added = add_landscape(path)
    assert isinstance(added, Landscape)
    doc = json.loads(path.read_text())
    assert list(doc["meta"])[-1] == "landscape"
    surface = doc["meta"]["landscape"]
    assert surface["gamma"] == [0.0, 3.14159] and surface["beta"] == [0.0, 1.5708]
    cost = np.array(surface["cost"])
    assert cost.shape == (64, 64)
    assert np.all(np.round(cost, 5) == cost)

    # cost[i][j] is <C> at the i-th gamma and j-th beta of an evenly spaced grid
    c = cost_vector(g)
    gammas, betas = np.linspace(0, np.pi, 64), np.linspace(0, np.pi / 2, 64)
    for i, j in [(0, 0), (5, 9), (20, 40), (63, 63), (31, 16)]:
        want = expectation(qaoa_state(c, g.n, [gammas[i]], [betas[j]]), c)
        assert abs(cost[i, j] - want) < 1e-5

    assert path.read_text().split('"frames":[', 1)[1] == frames_before, "frames must not change"
    meta, frames = read_run(path)
    assert meta.landscape == added and len(frames) == 13


def test_add_landscape_is_repeatable_and_takes_a_size(tmp_path: Path) -> None:
    path = tmp_path / "run.json"
    record(path, kind="ring", n=8, p=1)
    add_landscape(path, size=16)
    first = path.read_bytes()
    assert np.array(json.loads(first)["meta"]["landscape"]["cost"]).shape == (16, 16)
    add_landscape(path, size=16)
    assert path.read_bytes() == first


def test_add_landscape_needs_one_layer(tmp_path: Path) -> None:
    path = tmp_path / "run.json"
    record(path, p=2)
    before = path.read_bytes()
    with pytest.raises(ValueError, match="p = 1"):
        add_landscape(path)
    assert path.read_bytes() == before


def test_write_run_takes_a_measured_wall_time(tmp_path: Path) -> None:
    # the server times a run itself, pauses included, and hands the figure over
    g = make_graph("ring", 6, seed=1)
    model = QAOAModel(g, 1)
    cfg = OptimizerConfig(steps=3, seed=1)
    meta = write_run(tmp_path / "run.json", g, model, cfg, run(model, cfg), wall_ms=4321)
    assert meta.wall_ms == 4321
    assert json.loads((tmp_path / "run.json").read_text())["meta"]["wall_ms"] == 4321
