"""Phase 1: parity with an independent PennyLane circuit. Needs the `verify` extra."""

import numpy as np
import pytest

from qaoa.graphs import make_graph
from qaoa.statevector import cost_vector, expectation, qaoa_state

qml = pytest.importorskip("pennylane")
pytestmark = pytest.mark.verify


def test_pennylane_parity() -> None:
    n, p = 6, 2
    g = make_graph("erdos", n, seed=4, weighted=True)
    rng = np.random.default_rng(7)
    gammas = rng.uniform(0, np.pi, p)
    betas = rng.uniform(0, np.pi / 2, p)
    dev = qml.device("default.qubit", wires=n)

    def layers() -> None:
        for w in range(n):
            qml.Hadamard(wires=w)
        for gamma, beta in zip(gammas, betas, strict=True):
            # exp(-i gamma w (1 - ZZ) / 2) equals exp(-i phi/2 ZZ) with phi = -gamma w,
            # up to a global phase; CNOT, RZ(phi), CNOT realizes exp(-i phi/2 ZZ).
            for i, j, w in g.edges:
                qml.CNOT(wires=[i, j])
                qml.RZ(-gamma * w, wires=j)
                qml.CNOT(wires=[i, j])
            for w in range(n):
                qml.RX(2 * beta, wires=w)

    @qml.qnode(dev)
    def zz_terms():
        layers()
        return [qml.expval(qml.PauliZ(i) @ qml.PauliZ(j)) for i, j, _ in g.edges]

    @qml.qnode(dev)
    def probs():
        layers()
        return qml.probs(wires=range(n))

    c = cost_vector(g)
    psi = qaoa_state(c, n, gammas, betas)

    zz = zz_terms()
    pl_cost = sum(w * (1 - float(v)) / 2 for (_, _, w), v in zip(g.edges, zz, strict=True))
    assert abs(expectation(psi, c) - pl_cost) < 1e-9
    # The expectation alone can hide a bit-order bug on a symmetric graph; the
    # full distribution cannot. PennyLane's wire 0 is the most significant bit.
    np.testing.assert_allclose(np.abs(psi) ** 2, np.asarray(probs()), atol=1e-9)
