"""Phase 1: the statevector simulator against brute force and analytic results."""

import networkx as nx
import numpy as np

from qaoa.graphs import Graph, make_graph
from qaoa.statevector import (
    apply_cost,
    apply_mixer,
    cost_vector,
    expectation,
    plus_state,
    qaoa_state,
)


def test_plus_state() -> None:
    psi = plus_state(5)
    assert psi.dtype == np.complex128
    assert psi.shape == (32,)
    np.testing.assert_allclose(psi, 2 ** (-5 / 2))


def test_norm_preserved() -> None:
    n, p = 10, 3
    g = make_graph("erdos", n, seed=5, weighted=True)
    c = cost_vector(g)
    rng = np.random.default_rng(0)
    gammas = rng.uniform(0, np.pi, p)
    betas = rng.uniform(0, np.pi / 2, p)

    psi = plus_state(n)
    assert abs(np.linalg.norm(psi) - 1) < 1e-12
    for gamma, beta in zip(gammas, betas, strict=True):
        psi = apply_cost(psi, c, gamma)
        assert abs(np.linalg.norm(psi) - 1) < 1e-12
        psi = apply_mixer(psi, n, beta)
        assert abs(np.linalg.norm(psi) - 1) < 1e-12

    np.testing.assert_allclose(qaoa_state(c, n, gammas, betas), psi, atol=1e-14)


def test_apply_does_not_mutate_input() -> None:
    c = cost_vector(make_graph("ring", 4, seed=0))
    psi = plus_state(4)
    before = psi.copy()
    apply_cost(psi, c, 0.3)
    apply_mixer(psi, 4, 0.2)
    np.testing.assert_array_equal(psi, before)


def test_zero_params_is_plus() -> None:
    g = make_graph("wan", 12, seed=1, weighted=True)
    c = cost_vector(g)
    total = sum(w for *_, w in g.edges)
    psi = qaoa_state(c, g.n, [0.0, 0.0], [0.0, 0.0])
    assert abs(expectation(psi, c) - total / 2) < 1e-12


def test_single_edge_analytic() -> None:
    """<C> = 1/2 + 1/2 sin(4 beta) sin(gamma) under the contract's conventions."""
    g = Graph(n=2, edges=((0, 1, 1.0),), kind="custom", seed=0)
    c = cost_vector(g)
    for gamma in np.linspace(0.1, 3.0, 5):
        for beta in np.linspace(0.05, 1.5, 5):
            got = expectation(qaoa_state(c, 2, [gamma], [beta]), c)
            want = 0.5 + 0.5 * np.sin(4 * beta) * np.sin(gamma)
            assert abs(got - want) < 1e-10, (gamma, beta, got, want)


def test_regular3_p1_landscape_max() -> None:
    """At p = 1 on a triangle-free 3-regular graph the best <C>/|E| is 0.6924."""
    for seed in range(200):
        g = make_graph("regular3", 10, seed=seed)
        if sum(nx.triangles(nx.Graph([(i, j) for i, j, _ in g.edges])).values()) == 0:
            break
    else:
        raise AssertionError("no triangle-free regular3 graph in 200 seeds")
    c = cost_vector(g)
    m = len(g.edges)

    def ratio(gamma: float, beta: float) -> float:
        return expectation(qaoa_state(c, g.n, [gamma], [beta]), c) / m

    gammas = np.linspace(0, np.pi, 61)
    betas = np.linspace(0, np.pi / 2, 31)
    coarse = np.array([[ratio(a, b) for b in betas] for a in gammas])
    i, j = np.unravel_index(coarse.argmax(), coarse.shape)
    fine_g = np.linspace(gammas[max(i - 1, 0)], gammas[min(i + 1, len(gammas) - 1)], 41)
    fine_b = np.linspace(betas[max(j - 1, 0)], betas[min(j + 1, len(betas) - 1)], 41)
    best = max(ratio(a, b) for a in fine_g for b in fine_b)
    assert abs(best - 0.6924) < 2e-3, best
