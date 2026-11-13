"""Writes and reads run files, runs/<id>.json (Phase 2).

The run file is also the browser's replay format, so its shape is frozen: version
1, floats rounded to 5 decimals, `zz` omitted (cut_prob carries it), at most 16
optimal bitstrings. `frame_record` is the single definition of a frame on disk and
on the wire; the server sends exactly what it returns.

Byte-identical output per seed: every field is deterministic except `created`
and `wall_ms`. When SOURCE_DATE_EPOCH is set (the reproducible-builds convention),
`created` is that instant and `wall_ms` is 0.

A one-layer run can also carry its whole cost surface, `meta.landscape`, which
`add_landscape` computes and writes into an existing file. The page draws the
optimizer's path over it.
"""

from __future__ import annotations

import json
import os
import time
from collections.abc import Iterable
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np

from .graphs import Graph
from .optimize import Frame, OptimizerConfig
from .qaoa import Observables, QAOAModel
from .statevector import cost_vector, landscape

RUN_FILE_VERSION = 1
MAX_OPTIMAL_LISTED = 16
DECIMALS = 5
LANDSCAPE_SIZE = 64


@dataclass(frozen=True)
class Landscape:
    """<C> at p = 1 on an evenly spaced grid: `cost[i][j]` is at the i-th gamma between
    `gamma[0]` and `gamma[1]` and the j-th beta between `beta[0]` and `beta[1]`, ends
    included. With integer weights, [0, pi] x [0, pi / 2] is the whole surface: beta has
    period pi / 2, and (gamma, beta) -> (2 pi - gamma, pi / 2 - beta) changes nothing."""

    gamma: tuple[float, float]
    beta: tuple[float, float]
    cost: list[list[float]]


@dataclass(frozen=True)
class RunMeta:
    run_id: str
    created: str
    graph: Graph
    p: int
    optimizer: OptimizerConfig
    c_max: float
    n_optimal: int
    optimal: list[str]
    wall_ms: int
    landscape: Landscape | None = None


def run_id(g: Graph, p: int, seed: int) -> str:
    return f"{g.kind}-{g.n}-p{p}-s{seed}"


def rnd(x: float) -> float:
    """Round to 5 decimals; `+ 0.0` turns -0.0 into 0.0 so it never reaches the file."""
    return round(float(x), DECIMALS) + 0.0


def rnd_list(xs: Iterable[float]) -> list[float]:
    return [rnd(x) for x in xs]


def frame_record(frame: Frame) -> dict[str, Any]:
    """A frame exactly as the run file (and the wire) carries it, key order included."""
    obs = frame.obs
    return {
        "step": frame.step,
        "gamma": rnd_list(frame.gamma),
        "beta": rnd_list(frame.beta),
        "cost": rnd(obs.cost),
        "ratio": rnd(obs.ratio),
        "p_opt": rnd(obs.p_opt),
        "grad_norm": rnd(frame.grad_norm),
        "z": rnd_list(obs.z),
        "cut_prob": rnd_list(obs.cut_prob),
        "top": [[bits, rnd(prob), rnd(cut)] for bits, prob, cut in obs.top],
    }


def graph_record(g: Graph) -> dict[str, Any]:
    return {"kind": g.kind, "n": g.n, "seed": g.seed, "edges": [list(e) for e in g.edges]}


def optimizer_record(cfg: OptimizerConfig) -> dict[str, Any]:
    return {"name": cfg.name, "lr": cfg.lr, "steps": cfg.steps, "init": cfg.init, "seed": cfg.seed}


def optimal_bitstrings(model: QAOAModel) -> list[str]:
    return [format(int(k), f"0{model.n}b") for k in model.optimal[:MAX_OPTIMAL_LISTED]]


def write_run(
    path: Path,
    g: Graph,
    model: QAOAModel,
    cfg: OptimizerConfig,
    frames: Iterable[Frame],
    *,
    wall_ms: int | None = None,
) -> RunMeta:
    """Drain `frames`, then write the run file. The drain is timed unless the caller has
    measured the run itself and passes `wall_ms`, as the server does for a paced run."""
    t0 = time.perf_counter()
    records = [frame_record(f) for f in frames]
    if wall_ms is None:
        wall_ms = round((time.perf_counter() - t0) * 1000)

    epoch = os.environ.get("SOURCE_DATE_EPOCH")
    if epoch is not None:
        created_at, wall_ms = datetime.fromtimestamp(int(epoch), UTC), 0
    else:
        created_at = datetime.now(UTC)
    meta = RunMeta(
        run_id=run_id(g, model.p, cfg.seed),
        created=created_at.strftime("%Y-%m-%dT%H:%M:%SZ"),
        graph=g,
        p=model.p,
        optimizer=cfg,
        c_max=model.c_max,
        n_optimal=model.n_optimal,
        optimal=optimal_bitstrings(model),
        wall_ms=wall_ms,
    )
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(_dumps(_meta_record(meta), records), encoding="utf-8")
    return meta


def compute_landscape(g: Graph, size: int = LANDSCAPE_SIZE) -> Landscape:
    gamma, beta = (0.0, np.pi), (0.0, np.pi / 2)
    surface = landscape(cost_vector(g), g.n, np.linspace(*gamma, size), np.linspace(*beta, size))
    return Landscape(
        gamma=(rnd(gamma[0]), rnd(gamma[1])),
        beta=(rnd(beta[0]), rnd(beta[1])),
        cost=[rnd_list(row) for row in surface],
    )


def landscape_record(surface: Landscape) -> dict[str, Any]:
    return {"gamma": list(surface.gamma), "beta": list(surface.beta), "cost": surface.cost}


def add_landscape(path: Path, size: int = LANDSCAPE_SIZE) -> Landscape:
    """Compute a one-layer run's cost surface and write it into its file as `meta.landscape`.
    Nothing else in the file changes."""
    path = Path(path)
    doc = _load(path)
    if doc["meta"]["p"] != 1:
        raise ValueError(
            f"a landscape is the cost over one (gamma, beta) pair, so it needs a p = 1 run; "
            f"{path.name} has p = {doc['meta']['p']}"
        )
    surface = compute_landscape(_graph(doc["meta"]["graph"]), size)
    meta = {k: v for k, v in doc["meta"].items() if k != "landscape"}
    meta["landscape"] = landscape_record(surface)
    path.write_text(_dumps(meta, doc["frames"]), encoding="utf-8")
    return surface


def _load(path: Path) -> dict[str, Any]:
    doc = json.loads(Path(path).read_text(encoding="utf-8"))
    if doc.get("version") != RUN_FILE_VERSION:
        raise ValueError(f"unsupported run file version {doc.get('version')!r}")
    return doc


def _graph(gm: dict[str, Any]) -> Graph:
    return Graph(
        n=gm["n"],
        edges=tuple((int(i), int(j), float(w)) for i, j, w in gm["edges"]),
        kind=gm["kind"],
        seed=gm["seed"],
    )


def read_run(path: Path) -> tuple[RunMeta, list[Frame]]:
    doc = _load(path)
    m = doc["meta"]
    graph = _graph(m["graph"])
    surface = m.get("landscape")
    meta = RunMeta(
        run_id=m["run_id"],
        created=m["created"],
        graph=graph,
        p=m["p"],
        optimizer=OptimizerConfig(**m["optimizer"]),
        c_max=m["c_max"],
        n_optimal=m["n_optimal"],
        optimal=list(m["optimal"]),
        wall_ms=m["wall_ms"],
        landscape=None
        if surface is None
        else Landscape(tuple(surface["gamma"]), tuple(surface["beta"]), surface["cost"]),
    )
    return meta, [_frame_from_record(f) for f in doc["frames"]]


def _meta_record(meta: RunMeta) -> dict[str, Any]:
    out = asdict(meta)
    out["graph"] = graph_record(meta.graph)
    out["optimizer"] = optimizer_record(meta.optimizer)
    if meta.landscape is None:
        del out["landscape"]  # absent, not null: files without one are unchanged
    else:
        out["landscape"] = landscape_record(meta.landscape)
    return out


def _frame_from_record(f: dict[str, Any]) -> Frame:
    cut_prob = np.asarray(f["cut_prob"], dtype=np.float64)
    obs = Observables(
        cost=f["cost"],
        ratio=f["ratio"],
        p_opt=f["p_opt"],
        z=np.asarray(f["z"], dtype=np.float64),
        zz=1 - 2 * cut_prob,
        cut_prob=cut_prob,
        top=[(bits, prob, cut) for bits, prob, cut in f["top"]],
    )
    return Frame(f["step"], list(f["gamma"]), list(f["beta"]), f["grad_norm"], obs)


def _dumps(meta: dict[str, Any], frames: list[dict[str, Any]]) -> str:
    """Compact JSON with one frame per line: small, and diffable when a seed changes."""
    compact = {"separators": (",", ":")}
    head = f'{{"version":{RUN_FILE_VERSION},"meta":{json.dumps(meta, **compact)},"frames":[\n'
    body = ",\n".join(json.dumps(f, **compact) for f in frames)
    return f"{head}{body}\n]}}\n"
