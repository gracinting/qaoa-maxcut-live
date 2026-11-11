"""Phase 1: graph generators and the brute-force optimum."""

import itertools

import networkx as nx
import numpy as np
import pytest

from qaoa.graphs import Graph, brute_force_maxcut, make_graph
from qaoa.statevector import cost_vector

RANDOM_KINDS = ("regular3", "erdos", "small_world")


def loop_cost(g: Graph) -> np.ndarray:
    """The reference: a plain Python double loop over bitstrings and edges."""
    out = np.zeros(2**g.n)
    for k in range(2**g.n):
        bits = [(k >> (g.n - 1 - i)) & 1 for i in range(g.n)]
        out[k] = sum(w for i, j, w in g.edges if bits[i] != bits[j])
    return out


def complete(n: int) -> Graph:
    edges = tuple((i, j, 1.0) for i, j in itertools.combinations(range(n), 2))
    return Graph(n=n, edges=edges, kind="custom", seed=0)


# `wan` is a fixed 12-node topology, so it is checked at n = 12; every other
# kind at every n up to 8 it supports (regular3 needs n * 3 even).
SMALL_CASES = [
    (kind, n)
    for kind in ("regular3", "erdos", "small_world", "ring")
    for n in range(4, 9)
    if not (kind == "regular3" and n % 2)
] + [("wan", 12)]


@pytest.mark.parametrize("weighted", [False, True])
@pytest.mark.parametrize(("kind", "n"), SMALL_CASES)
def test_cost_vector_matches_loop(kind: str, n: int, weighted: bool) -> None:
    g = make_graph(kind, n, seed=3, weighted=weighted)
    np.testing.assert_array_equal(cost_vector(g), loop_cost(g))


@pytest.mark.parametrize(
    ("g", "expected"),
    [
        (make_graph("ring", 6, seed=0), 6.0),
        (make_graph("ring", 5, seed=0), 4.0),
        (complete(4), 4.0),
    ],
    ids=["ring6", "ring5", "K4"],
)
def test_brute_force_small(g: Graph, expected: float) -> None:
    c_max, optimal = brute_force_maxcut(g)
    assert c_max == expected
    c = cost_vector(g)
    np.testing.assert_array_equal(optimal, np.flatnonzero(c == expected))
    assert np.all(np.diff(optimal) > 0), "optimal indices must be sorted"


def test_cost_vector_bit_order() -> None:
    """Qubit 0 is the most significant bit: one edge (0, 1) on three nodes."""
    g = Graph(n=3, edges=((0, 1, 1.0),), kind="custom", seed=0)
    np.testing.assert_array_equal(cost_vector(g), [0, 0, 1, 1, 1, 1, 0, 0])


ALL_CASES = [
    (kind, n)
    for kind in ("regular3", "erdos", "small_world", "ring")
    for n in range(4, 17)
    if not (kind == "regular3" and n % 2)
] + [("wan", 12)]


@pytest.mark.parametrize("weighted", [False, True])
@pytest.mark.parametrize(("kind", "n"), ALL_CASES)
def test_graph_kinds_valid(kind: str, n: int, weighted: bool) -> None:
    g = make_graph(kind, n, seed=11, weighted=weighted)
    assert g == make_graph(kind, n, seed=11, weighted=weighted), "not deterministic"
    assert (g.n, g.kind, g.seed) == (n, kind, 11)

    pairs = [(i, j) for i, j, _ in g.edges]
    assert all(0 <= i < j < n for i, j in pairs), "need i < j, no self loops"
    assert len(set(pairs)) == len(pairs), "duplicate edge"
    assert pairs == sorted(pairs), "edges must be in sorted order"

    nxg = nx.Graph(pairs)
    nxg.add_nodes_from(range(n))
    assert nx.is_connected(nxg)

    weights = {w for *_, w in g.edges}
    assert weights <= ({1.0, 2.0, 3.0} if weighted else {1.0})


@pytest.mark.parametrize("kind", RANDOM_KINDS)
def test_seed_changes_random_kinds(kind: str) -> None:
    graphs = {make_graph(kind, 12, seed=s).edges for s in range(4)}
    assert len(graphs) > 1


@pytest.mark.parametrize(
    ("kind", "n"),
    [("regular3", 7), ("wan", 10), ("ring", 17), ("ring", 2), ("nope", 8)],
)
def test_invalid_requests_raise(kind: str, n: int) -> None:
    with pytest.raises(ValueError):
        make_graph(kind, n, seed=0)  # type: ignore[arg-type]
