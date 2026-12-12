"""Sign matrices, <Z_i>, <Z_i Z_j>, the partition mode and top bitstrings (Phase 1).

With P_k = |psi_k|^2 and s_i(k) = 1 - 2 b_i(k) the Z eigenvalue of qubit i in basis
state k (+1 for bit 0, -1 for bit 1):

    <Z_i> = sum_k P_k s_i(k),    <Z_i Z_j> = sum_k P_k s_i(k) s_j(k),
    Pr[edge (i, j) cut] = (1 - <Z_i Z_j>) / 2.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

import numpy as np
from numpy.typing import NDArray

from .statevector import basis_bits

if TYPE_CHECKING:
    from .graphs import Graph


def sign_matrix(n: int) -> NDArray[np.int8]:
    """S[k, i] = +1 for bit 0, -1 for bit 1, shape (2**n, n)."""
    return (1 - 2 * basis_bits(n).astype(np.int8)).astype(np.int8)


def edge_sign_matrix(S: NDArray[np.int8], g: Graph) -> NDArray[np.int8]:
    """ES[k, e] = s_i(k) s_j(k) for edge e = (i, j), in graph edge order."""
    i = np.array([e[0] for e in g.edges], dtype=np.intp)
    j = np.array([e[1] for e in g.edges], dtype=np.intp)
    return (S[:, i] * S[:, j]).astype(np.int8)


def z_expectations(probs: NDArray[np.float64], S: NDArray[np.int8]) -> NDArray[np.float64]:
    """<Z_i> for every node, shape (n,)."""
    return probs @ S


def zz_expectations(probs: NDArray[np.float64], ES: NDArray[np.int8]) -> NDArray[np.float64]:
    """<Z_i Z_j> for every edge in graph edge order, shape (|E|,)."""
    return probs @ ES


def partition_mode(
    probs: NDArray[np.float64], S: NDArray[np.float64], reference: int = 0
) -> NDArray[np.float64]:
    """Which side each node is on, and how decided it is: what a frame's `z` carries.

    <Z_i> cannot do this job. Flipping every bit leaves a cut unchanged and the QAOA
    state keeps that symmetry, so <Z_i> = 0 for every node at every step. The pair
    correlations C_ij = <Z_i Z_j> survive, and this returns the vector z whose outer
    product fits them best, z_i z_j ~ C_ij: the leading eigenvector v of C (eigenvalue
    lam), scaled to

        z = v sqrt(n) sqrt((lam - 1) / (n - 1)),   clipped to [-1, 1].

    A structureless state has C = I, lam = 1 and z = 0. A state holding one cut b and its
    complement has C = b b^T, lam = n and z = b exactly. In between, |z_i| says how firmly
    node i sits on its side. The overall sign is a convention: `reference` is non-negative.

    `S` is the sign matrix as floats, shape (2**n, n).
    """
    n = S.shape[1]
    corr = (S * probs[:, None]).T @ S
    eigenvalues, eigenvectors = np.linalg.eigh(corr)  # ascending
    v = eigenvectors[:, -1]
    if v[reference] < 0:
        v = -v
    decided = np.sqrt(max(float(eigenvalues[-1]) - 1.0, 0.0) / (n - 1))
    return np.clip(v * np.sqrt(n) * decided, -1.0, 1.0)


def top_bitstrings(
    probs: NDArray[np.float64], c: NDArray[np.float64], n: int, k: int
) -> list[tuple[str, float, float]]:
    """The k most probable basis states as (bits, probability, cut value).

    Highest probability first; ties go to the lower basis index, so the output is
    fully determined by its input (run files must be byte-identical per seed). States
    that tie by symmetry come out about 1e-18 apart, by an amount that depends on the
    CPU, so the sort compares probabilities rounded to 12 decimals.
    Character i of `bits` is node i, so the string reads most significant bit first.
    """
    order = np.argsort(-np.round(probs, 12), kind="stable")[: min(k, probs.size)]
    return [(format(int(i), f"0{n}b"), float(probs[i]), float(c[i])) for i in order]
