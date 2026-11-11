"""QAOAModel: parameters to state, cost and observables (Phase 2)."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import ArrayLike, NDArray

from .graphs import Graph, brute_force_maxcut
from .observables import edge_sign_matrix, partition_mode, sign_matrix, top_bitstrings
from .observables import zz_expectations as zz_from_probs
from .statevector import cost_vector, expectation, qaoa_state

MAX_LAYERS = 4


@dataclass(frozen=True)
class Observables:
    cost: float  # <C>
    ratio: float  # <C> / c_max
    p_opt: float  # total probability on optimal bitstrings
    z: NDArray[np.float64]  # (n,)   partition mode: side and certainty per node, in [-1, 1]
    zz: NDArray[np.float64]  # (|E|,) <Z_i Z_j> in graph edge order
    cut_prob: NDArray[np.float64]  # (|E|,) (1 - zz) / 2
    top: list[tuple[str, float, float]]  # (bitstring, probability, cut), most probable first


class QAOAModel:
    """Everything that depends only on the graph is computed once, here."""

    def __init__(self, g: Graph, p: int) -> None:
        if not 1 <= p <= MAX_LAYERS:
            raise ValueError(f"p must be in [1, {MAX_LAYERS}], got {p}")
        self.graph = g
        self.n = g.n
        self.p = p
        self.c = cost_vector(g)
        self.S = sign_matrix(g.n)
        self.ES = edge_sign_matrix(self.S, g)
        self.weights = np.array([w for *_, w in g.edges], dtype=np.float64)
        self.c_max, self.optimal = brute_force_maxcut(g)
        self.n_optimal = int(self.optimal.size)
        # z's sign convention: the highest-degree node (lowest index on ties) is non-negative
        degree = np.bincount([node for i, j, _ in g.edges for node in (i, j)], minlength=g.n)
        self.reference = int(np.argmax(degree))
        # float copies, so every frame's matrix products skip an int8 -> float cast
        self._S = self.S.astype(np.float64)
        self._ES = self.ES.astype(np.float64)

    def state(self, gammas: ArrayLike, betas: ArrayLike) -> NDArray[np.complex128]:
        return qaoa_state(self.c, self.n, gammas, betas)

    def cost(self, gammas: ArrayLike, betas: ArrayLike) -> float:
        return expectation(self.state(gammas, betas), self.c)

    def observe(self, gammas: ArrayLike, betas: ArrayLike, top_k: int = 8) -> Observables:
        psi = self.state(gammas, betas)
        probs = psi.real**2 + psi.imag**2
        cost = float(probs @ self.c)
        zz = zz_from_probs(probs, self._ES)
        return Observables(
            cost=cost,
            ratio=cost / self.c_max,
            p_opt=float(probs[self.optimal].sum()),
            z=partition_mode(probs, self._S, self.reference),
            zz=zz,
            cut_prob=(1 - zz) / 2,
            top=top_bitstrings(probs, self.c, self.n, top_k),
        )
