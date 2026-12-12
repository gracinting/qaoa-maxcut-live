"""Phase 1: spin expectations and top bitstrings."""

import numpy as np

from qaoa.graphs import make_graph
from qaoa.observables import (
    edge_sign_matrix,
    partition_mode,
    sign_matrix,
    top_bitstrings,
    z_expectations,
    zz_expectations,
)
from qaoa.statevector import cost_vector, expectation, qaoa_state


def state_and_probs(kind: str = "wan", n: int = 12, weighted: bool = True):
    g = make_graph(kind, n, seed=2, weighted=weighted)
    c = cost_vector(g)
    psi = qaoa_state(c, n, [0.4, 0.7], [0.3, 0.2])
    return g, c, psi, np.abs(psi) ** 2


def test_sign_matrix() -> None:
    S = sign_matrix(2)
    assert S.dtype == np.int8
    np.testing.assert_array_equal(S, [[1, 1], [1, -1], [-1, 1], [-1, -1]])


def test_edge_sign_matrix() -> None:
    g = make_graph("ring", 4, seed=0)
    S = sign_matrix(4)
    ES = edge_sign_matrix(S, g)
    assert ES.dtype == np.int8
    assert ES.shape == (16, len(g.edges))
    for e, (i, j, _) in enumerate(g.edges):
        np.testing.assert_array_equal(ES[:, e], S[:, i] * S[:, j])


def test_z_expectations_definition() -> None:
    g, _, _, probs = state_and_probs()
    z = z_expectations(probs, sign_matrix(g.n))
    assert z.shape == (g.n,)
    for i in range(g.n):
        p_one = sum(probs[k] for k in range(2**g.n) if (k >> (g.n - 1 - i)) & 1)
        assert abs(z[i] - (1 - 2 * p_one)) < 1e-12


def test_observables_consistency() -> None:
    g, c, psi, probs = state_and_probs()
    zz = zz_expectations(probs, edge_sign_matrix(sign_matrix(g.n), g))
    assert zz.shape == (len(g.edges),)
    cut_prob = (1 - zz) / 2
    weights = np.array([w for *_, w in g.edges])
    assert abs(float(cut_prob @ weights) - expectation(psi, c)) < 1e-10


def test_top_bitstrings() -> None:
    g, c, _, probs = state_and_probs()
    top = top_bitstrings(probs, c, g.n, 8)
    assert len(top) == 8
    assert [p for _, p, _ in top] == sorted((p for _, p, _ in top), reverse=True)
    assert top[0][1] == probs.max()
    for bits, prob, cut in top:
        k = int(bits, 2)  # node 0 is the first character: the most significant bit
        assert len(bits) == g.n
        assert prob == probs[k]
        assert cut == c[k]


def test_top_bitstrings_ties_prefer_lower_index() -> None:
    probs = np.full(8, 1 / 8)
    top = top_bitstrings(probs, np.zeros(8), 3, 3)
    assert [bits for bits, _, _ in top] == ["000", "001", "010"]


def test_top_bitstrings_order_ignores_rounding_noise() -> None:
    """States that tie by symmetry differ in the last bits, and by how much depends on the
    CPU, so the order must not: the fixtures are compared byte for byte on every platform."""
    g = make_graph("ring", 8, seed=7)
    c = cost_vector(g)
    probs = np.abs(qaoa_state(c, g.n, [0.4], [0.3])) ** 2
    expected = [bits for bits, _, _ in top_bitstrings(probs, c, g.n, 32)]
    rng = np.random.default_rng(0)
    for _ in range(20):
        noisy = probs * (1 + rng.integers(-4, 5, probs.size) * np.finfo(float).eps)
        assert [bits for bits, _, _ in top_bitstrings(noisy, c, g.n, 32)] == expected


# --- the partition mode: what a frame's `z` carries, because <Z_i> itself is always zero


def cut_and_complement(n: int, k: int, spread: float = 0.0) -> np.ndarray:
    """Probability `spread` uniform over all bitstrings; the rest split between k and ~k."""
    probs = np.full(2**n, spread / 2**n)
    probs[k] += (1 - spread) / 2
    probs[(2**n - 1) ^ k] += (1 - spread) / 2
    return probs


def test_partition_mode_is_exact_for_one_cut() -> None:
    n, k = 5, 0b01101
    signs = sign_matrix(n).astype(float)
    z = partition_mode(cut_and_complement(n, k), signs, reference=0)
    np.testing.assert_allclose(z, signs[k] * signs[k, 0], atol=1e-12)


def test_partition_mode_is_zero_without_structure() -> None:
    n = 6
    z = partition_mode(np.full(2**n, 2.0**-n), sign_matrix(n).astype(float), reference=0)
    np.testing.assert_allclose(z, 0, atol=1e-6)


def test_partition_mode_measures_how_decided_the_state_is() -> None:
    # C = (1 - q) b b^T + q I, so z_i z_j = <Z_i Z_j> has the solution z = sqrt(1 - q) b
    n, k, q = 6, 0b010011, 0.36
    signs = sign_matrix(n).astype(float)
    z = partition_mode(cut_and_complement(n, k, spread=q), signs, reference=2)
    np.testing.assert_allclose(z, 0.8 * signs[k] * signs[k, 2], atol=1e-9)


def test_partition_mode_explains_the_pair_correlations() -> None:
    g, _, _, probs = state_and_probs(weighted=False)
    signs = sign_matrix(g.n).astype(float)
    z = partition_mode(probs, signs, reference=0)
    corr = (signs * probs[:, None]).T @ signs
    off_diagonal = ~np.eye(g.n, dtype=bool)
    # no other vector fits the off-diagonal correlations better than a small margin
    fit = np.linalg.norm((np.outer(z, z) - corr)[off_diagonal])
    assert fit < np.linalg.norm(corr[off_diagonal])


def test_partition_mode_ignores_a_global_flip() -> None:
    rng = np.random.default_rng(3)
    n = 6
    probs = rng.dirichlet(np.ones(2**n))
    signs = sign_matrix(n).astype(float)
    np.testing.assert_allclose(
        partition_mode(probs, signs, 0), partition_mode(probs[::-1], signs, 0), atol=1e-12
    )


def test_partition_mode_sign_and_range() -> None:
    rng = np.random.default_rng(4)
    n = 7
    signs = sign_matrix(n).astype(float)
    for reference in (0, 3, 6):
        for _ in range(20):
            z = partition_mode(rng.dirichlet(np.full(2**n, 0.05)), signs, reference)
            assert z.shape == (n,) and z[reference] >= 0
            assert np.all(np.abs(z) <= 1)
