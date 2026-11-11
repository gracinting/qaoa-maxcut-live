"""Graph generators, edge weights and the brute-force Max-Cut optimum (Phase 1).

Every generator is deterministic under `seed`, returns a connected graph with no
self loops or duplicate edges, and lists edges as (i, j, w) with i < j in sorted
order. That order is the order of every per-edge array downstream (<Z_i Z_j>,
cut probabilities, the wire protocol).
"""

from __future__ import annotations

import random
from dataclasses import dataclass
from typing import Literal, get_args

import networkx as nx
import numpy as np
from numpy.typing import NDArray

from .statevector import cost_vector

GraphKind = Literal["regular3", "erdos", "small_world", "ring", "wan"]
KINDS: tuple[str, ...] = get_args(GraphKind)
MIN_NODES = 3
MAX_NODES = 16  # 2**16 amplitudes; the contract's limit
WAN_NODES = 12

# Hand-placed wide-area network: hubs 0 and 1 (linked to each other), regional
# PoPs 2..11 on a ring, each hub serving three regionals, and one chord across
# the ring. Chosen for a unique optimum up to complement (two optimal cuts),
# c_max = 15 of 18 edges, and a start ratio of 9/15 = 0.60 at uniform superposition.
WAN_EDGES: tuple[tuple[int, int], ...] = (
    (0, 1),
    (0, 3), (0, 5), (0, 6),
    (1, 7), (1, 10), (1, 11),
    (2, 3), (3, 4), (4, 5), (5, 6), (6, 7), (7, 8), (8, 9), (9, 10), (10, 11), (2, 11),
    (2, 10),
)  # fmt: skip


@dataclass(frozen=True)
class Graph:
    n: int
    edges: tuple[tuple[int, int, float], ...]  # (i, j, w) with i < j
    kind: str
    seed: int


def make_graph(kind: GraphKind, n: int, seed: int, weighted: bool = False) -> Graph:
    """Build a graph of `kind` on n nodes. Weighted edges get integer weights 1 to 3."""
    if kind not in KINDS:
        raise ValueError(f"unknown graph kind {kind!r}; expected one of {KINDS}")
    if not MIN_NODES <= n <= MAX_NODES:
        raise ValueError(f"n must be in [{MIN_NODES}, {MAX_NODES}], got {n}")

    pairs = sorted((min(i, j), max(i, j)) for i, j in _structure(kind, n, seed))
    if weighted:
        weights = np.random.default_rng(seed).integers(1, 4, size=len(pairs)).astype(float)
    else:
        weights = np.ones(len(pairs))
    edges = tuple((i, j, float(w)) for (i, j), w in zip(pairs, weights, strict=True))
    return Graph(n=n, edges=edges, kind=kind, seed=seed)


def brute_force_maxcut(g: Graph) -> tuple[float, NDArray[np.intp]]:
    """(c_max, sorted basis indices attaining it), straight from the cost vector."""
    c = cost_vector(g)
    c_max = float(c.max())
    return c_max, np.flatnonzero(c == c_max)


def _structure(kind: str, n: int, seed: int) -> list[tuple[int, int]]:
    if kind == "ring":
        return list(nx.cycle_graph(n).edges())
    if kind == "wan":
        if n != WAN_NODES:
            raise ValueError(f"the wan topology has exactly {WAN_NODES} nodes, got {n}")
        return list(WAN_EDGES)
    if kind == "small_world":
        k = 4 if n >= 8 else 2
        return list(nx.connected_watts_strogatz_graph(n, k, 0.3, tries=1000, seed=seed).edges())
    if kind == "regular3":
        if n % 2 or n < 4:
            raise ValueError(f"a 3-regular graph needs an even n >= 4, got {n}")
        return _connected(lambda rng: nx.random_regular_graph(3, n, seed=rng), seed)
    # erdos: about 3.5 neighbours per node on average
    p_edge = min(0.6, 3.5 / (n - 1))
    return _connected(lambda rng: nx.gnp_random_graph(n, p_edge, seed=rng), seed)


def _connected(draw, seed: int, attempts: int = 1000) -> list[tuple[int, int]]:
    """Redraw from one seeded stream until the graph is connected (deterministic)."""
    rng = random.Random(seed)
    for _ in range(attempts):
        graph = draw(rng)
        if nx.is_connected(graph):
            return list(graph.edges())
    raise ValueError(f"no connected graph after {attempts} draws for seed {seed}")
