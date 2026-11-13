"""`qaoa` command line: `qaoa run` writes a run file, `qaoa sweep` finds showcase seeds.

    uv run qaoa run --kind wan --n 12 --p 2 --steps 200 --init random --seed 7 \
        --out frontend/public/runs/wan-12-p2-s7.json
    uv run qaoa sweep --kind wan --n 12 --p 2 --seeds 0-63 --init random
    uv run qaoa landscape frontend/public/runs/wan-12-p1-s29.json

One --seed sets both the graph seed and the optimizer seed. The sweep prints, per
seed, the start ratio, the final ratio, and the first step whose ratio exceeds
0.9; a low start and a high final make the most dramatic showcase.
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

from .graphs import KINDS, MAX_NODES, make_graph
from .optimize import MAX_STEPS, OPTIMIZERS, OptimizerConfig, run
from .qaoa import MAX_LAYERS, QAOAModel
from .recorder import LANDSCAPE_SIZE, add_landscape, read_run, write_run

MAX_TOP_K = 32
CROSS_RATIO = 0.9


def parse_seeds(text: str) -> list[int]:
    """'0-63', '7' or '1,4,9' (ranges and lists mix: '0-3,9')."""
    seeds: list[int] = []
    for part in text.split(","):
        lo, sep, hi = part.partition("-")
        seeds.extend(range(int(lo), int(hi) + 1) if sep else [int(lo)])
    return seeds


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    if args.command == "run":
        return _run(args)
    if args.command == "landscape":
        return _landscape(args)
    return _sweep(args)


def _run(args: argparse.Namespace) -> int:
    g = make_graph(args.kind, args.n, args.seed, weighted=args.weighted)
    model = QAOAModel(g, args.p)
    cfg = _config(args, args.seed)
    t0 = time.perf_counter()
    meta = write_run(args.out, g, model, cfg, run(model, cfg, top_k=args.top_k))
    seconds = time.perf_counter() - t0
    _, frames = read_run(args.out)  # report what the file holds, not what was computed
    last = frames[-1].obs
    size_kb = Path(args.out).stat().st_size / 1024
    print(
        f"{meta.run_id}: {len(frames)} frames, ratio {frames[0].obs.ratio:.4f} -> "
        f"{last.ratio:.4f}, p_opt {last.p_opt:.4f}, c_max {meta.c_max:g}, "
        f"{seconds:.2f} s, {size_kb:.0f} kB -> {args.out}"
    )
    return 0


def _sweep(args: argparse.Namespace) -> int:
    print(f"{'seed':>4} {'start':>7} {'final':>7} {'cross':>5}")
    for seed in parse_seeds(args.seeds):
        g = make_graph(args.kind, args.n, seed, weighted=args.weighted)
        model = QAOAModel(g, args.p)
        start = final = 0.0
        cross: int | None = None
        for frame in run(model, _config(args, seed), top_k=1):
            if frame.step == 0:
                start = frame.obs.ratio
            final = frame.obs.ratio
            if cross is None and final > CROSS_RATIO:
                cross = frame.step
        print(f"{seed:>4} {start:7.4f} {final:7.4f} {cross if cross is not None else '-':>5}")
        sys.stdout.flush()
    return 0


def _landscape(args: argparse.Namespace) -> int:
    t0 = time.perf_counter()
    try:
        surface = add_landscape(args.file, size=args.size)
    except (OSError, ValueError) as err:
        print(f"qaoa landscape: {err}", file=sys.stderr)
        return 2
    meta, _ = read_run(args.file)
    best = max(max(row) for row in surface.cost)
    print(
        f"{meta.run_id}: {args.size} x {args.size} landscape, best ratio on it "
        f"{best / meta.c_max:.4f}, {time.perf_counter() - t0:.2f} s -> {args.file}"
    )
    return 0


def _config(args: argparse.Namespace, seed: int) -> OptimizerConfig:
    return OptimizerConfig(
        name=args.optimizer, lr=args.lr, steps=args.steps, init=args.init, seed=seed
    )


def _bounded(lo: int, hi: int):
    def parse(text: str) -> int:
        value = int(text)
        if not lo <= value <= hi:
            raise argparse.ArgumentTypeError(f"must be in [{lo}, {hi}], got {value}")
        return value

    return parse


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="qaoa", description=__doc__.split("\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--kind", choices=KINDS, required=True)
    common.add_argument("--n", type=_bounded(3, MAX_NODES), required=True)
    common.add_argument("--p", type=_bounded(1, MAX_LAYERS), default=2)
    common.add_argument("--steps", type=_bounded(0, MAX_STEPS), default=200)
    common.add_argument("--init", choices=("random", "tqa"), default="random")
    common.add_argument("--optimizer", choices=OPTIMIZERS, default="adam")
    common.add_argument("--lr", type=float, default=0.05)
    common.add_argument("--weighted", action="store_true")

    run_p = sub.add_parser("run", parents=[common], help="optimize once and write a run file")
    run_p.add_argument("--seed", type=int, default=0)
    run_p.add_argument("--top-k", type=_bounded(1, MAX_TOP_K), default=8)
    run_p.add_argument("--out", type=Path, required=True)

    sweep_p = sub.add_parser("sweep", parents=[common], help="score many seeds, write nothing")
    sweep_p.add_argument("--seeds", default="0-63")

    land_p = sub.add_parser("landscape", help="add the p = 1 cost surface to a run file")
    land_p.add_argument("file", type=Path)
    land_p.add_argument("--size", type=_bounded(8, 128), default=LANDSCAPE_SIZE)
    return parser
