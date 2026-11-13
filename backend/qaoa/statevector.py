"""Cost vector, cost and mixer unitaries, expectation (Phase 1).

Conventions (CLAUDE.md): qubit 0 is the most significant bit of the basis index,
H_C = sum_(i,j) w_ij (1 - Z_i Z_j) / 2, one layer is exp(-i beta sum X) exp(-i gamma H_C).

H_C is diagonal in the computational basis, so the cost unitary is an elementwise
multiply by exp(-i gamma c). The mixer factorizes into n single-qubit rotations
RX(2 beta), each applied along one axis of the state reshaped to (2, ..., 2). No
matrix larger than 2 x 2 is ever formed.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

import numpy as np
from numpy.typing import ArrayLike, NDArray

if TYPE_CHECKING:
    from .graphs import Graph


def basis_bits(n: int) -> NDArray[np.uint8]:
    """bits[k, i] = (k >> (n - 1 - i)) & 1, shape (2**n, n)."""
    k = np.arange(2**n, dtype=np.int64)[:, None]
    return ((k >> (n - 1 - np.arange(n))) & 1).astype(np.uint8)


def cost_vector(g: Graph) -> NDArray[np.float64]:
    """c[k] = C(z_k), the cut value of every basis state, shape (2**n,)."""
    bits = basis_bits(g.n)
    c = np.zeros(2**g.n, dtype=np.float64)
    for i, j, w in g.edges:
        c += w * (bits[:, i] ^ bits[:, j])
    return c


def plus_state(n: int) -> NDArray[np.complex128]:
    """|+>^n: every amplitude 2**(-n/2)."""
    return np.full(2**n, 2 ** (-n / 2), dtype=np.complex128)


def apply_cost(psi: NDArray[np.complex128], c: NDArray[np.float64], gamma: float) -> NDArray:
    """exp(-i gamma H_C) |psi>, an elementwise phase."""
    return psi * np.exp(-1j * gamma * c)


def apply_mixer(psi: NDArray[np.complex128], n: int, beta: float) -> NDArray[np.complex128]:
    """prod_k exp(-i beta X_k) |psi>, one RX(2 beta) per qubit axis.

    exp(-i beta X) = cos(beta) I - i sin(beta) X, and X on a qubit swaps the two
    halves of that axis, which is `np.flip` along it.
    """
    cos, sin = np.cos(beta), np.sin(beta)
    out = psi.reshape((2,) * n)
    for axis in range(n):
        out = cos * out - 1j * sin * np.flip(out, axis=axis)
    return out.reshape(-1)


def qaoa_state(
    c: NDArray[np.float64], n: int, gammas: ArrayLike, betas: ArrayLike
) -> NDArray[np.complex128]:
    """|psi(gamma, beta)> for p = len(gammas) layers, starting from |+>^n."""
    gammas = np.asarray(gammas, dtype=np.float64)
    betas = np.asarray(betas, dtype=np.float64)
    if gammas.ndim != 1 or gammas.shape != betas.shape:
        raise ValueError(
            f"gammas and betas must be equal-length 1-D arrays, got {gammas.shape}, {betas.shape}"
        )
    psi = plus_state(n)
    for gamma, beta in zip(gammas, betas, strict=True):
        psi = apply_mixer(apply_cost(psi, c, gamma), n, beta)
    return psi


def expectation(psi: NDArray[np.complex128], c: NDArray[np.float64]) -> float:
    """<C> = sum_k |psi_k|^2 c_k."""
    return float(np.dot(psi.real**2 + psi.imag**2, c))


def landscape(
    c: NDArray[np.float64], n: int, gammas_grid: ArrayLike, betas_grid: ArrayLike
) -> NDArray[np.float64]:
    """<C> at p = 1 for every (gamma, beta) pair, shape (len(gammas_grid), len(betas_grid)).

    All gammas are carried as one batch of states, and the loop is over beta: the full
    grid as one array would be 64 x 64 x 2**n amplitudes, 4 GB at n = 16.
    """
    gammas = np.asarray(gammas_grid, dtype=np.float64)
    betas = np.asarray(betas_grid, dtype=np.float64)
    after_cost = plus_state(n)[None, :] * np.exp(-1j * gammas[:, None] * c[None, :])
    batch = (gammas.size, *(2,) * n)
    surface = np.empty((gammas.size, betas.size))
    for j, beta in enumerate(betas):
        cos, sin = np.cos(beta), np.sin(beta)
        psi = after_cost.reshape(batch)
        for axis in range(1, n + 1):  # axis 0 is the batch of gammas
            psi = cos * psi - 1j * sin * np.flip(psi, axis=axis)
        psi = psi.reshape(gammas.size, -1)
        surface[:, j] = (psi.real**2 + psi.imag**2) @ c
    return surface
