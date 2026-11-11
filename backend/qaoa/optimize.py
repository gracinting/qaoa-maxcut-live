"""Adam, finite-difference gradient and the step-by-step run() generator (Phase 2).

The optimizer is a generator: each next() performs one parameter update and yields
one Frame, so whoever calls next() sets the pace (the server sleeps between calls,
the recorder just drains it). Nothing in here uses threads or clocks.

Gradients are central finite differences on the exact expectation. The simulator
is noiseless, so with h = 1e-5 they are accurate to about 1e-9. The two-term
parameter-shift rule does not apply directly here: each beta is shared by n
commuting X terms, and each gamma by every ZZ term.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass, replace
from typing import Literal

import numpy as np
from numpy.typing import ArrayLike, NDArray

from .qaoa import Observables, QAOAModel

MAX_STEPS = 1000
TQA_DT = 0.75
ADAM_BETA1, ADAM_BETA2, ADAM_EPS = 0.9, 0.999, 1e-8


@dataclass
class OptimizerConfig:
    name: Literal["adam", "gd"] = "adam"
    lr: float = 0.05
    steps: int = 200
    init: Literal["random", "tqa"] = "random"
    seed: int = 0
    fd_step: float = 1e-5


@dataclass(frozen=True)
class Frame:
    step: int
    gamma: list[float]
    beta: list[float]
    grad_norm: float
    obs: Observables


def gradient(
    model: QAOAModel, gammas: ArrayLike, betas: ArrayLike, h: float
) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """Central differences of <C> in every angle: 4p state preparations."""
    theta = np.concatenate([np.asarray(gammas, float), np.asarray(betas, float)])
    p = model.p
    grad = np.empty_like(theta)
    for k in range(theta.size):
        shift = np.zeros_like(theta)
        shift[k] = h
        plus, minus = theta + shift, theta - shift
        grad[k] = (model.cost(plus[:p], plus[p:]) - model.cost(minus[:p], minus[p:])) / (2 * h)
    return grad[:p], grad[p:]


def initial_params(p: int, cfg: OptimizerConfig) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
    """`random`: every angle uniform in [0, 0.1], so frame 0 is near |+>^n and visibly
    tangled. `tqa`: gamma_l = (l / p) dt, beta_l = (1 - l / p) dt for l = 1..p."""
    if cfg.init == "random":
        rng = np.random.default_rng(cfg.seed)
        return rng.uniform(0, 0.1, p), rng.uniform(0, 0.1, p)
    frac = np.arange(1, p + 1) / p
    return frac * TQA_DT, (1 - frac) * TQA_DT


def run(model: QAOAModel, cfg: OptimizerConfig, top_k: int = 8) -> Iterator[Frame]:
    """Yields the frame at step 0 (initial parameters, no update) and then one frame per
    update, steps + 1 frames total. Each frame reports the gradient at its own
    parameters, which is also the gradient the next update uses."""
    _validate(cfg)
    p = model.p
    gammas, betas = initial_params(p, cfg)
    theta = np.concatenate([gammas, betas])
    m = np.zeros_like(theta)
    v = np.zeros_like(theta)

    previous_z: NDArray[np.float64] | None = None

    def frame(step: int) -> tuple[Frame, NDArray[np.float64]]:
        nonlocal previous_z
        dg, db = gradient(model, theta[:p], theta[p:], cfg.fd_step)
        grad = np.concatenate([dg, db])
        obs = model.observe(theta[:p], theta[p:], top_k=top_k)
        # z is defined up to a global sign. Within a run, keep the sign that agrees with
        # the frame before, so a node never changes colour because of the convention.
        if previous_z is not None and float(np.dot(previous_z, obs.z)) < 0:
            obs = replace(obs, z=-obs.z)
        previous_z = obs.z
        f = Frame(step, theta[:p].tolist(), theta[p:].tolist(), float(np.linalg.norm(grad)), obs)
        return f, grad

    current, grad = frame(0)
    yield current
    for t in range(1, cfg.steps + 1):
        if cfg.name == "adam":  # ascent: the cost is maximized
            m = ADAM_BETA1 * m + (1 - ADAM_BETA1) * grad
            v = ADAM_BETA2 * v + (1 - ADAM_BETA2) * grad**2
            m_hat = m / (1 - ADAM_BETA1**t)
            v_hat = v / (1 - ADAM_BETA2**t)
            theta = theta + cfg.lr * m_hat / (np.sqrt(v_hat) + ADAM_EPS)
        else:
            theta = theta + cfg.lr * grad
        current, grad = frame(t)
        yield current


def _validate(cfg: OptimizerConfig) -> None:
    if cfg.name not in ("adam", "gd"):
        raise ValueError(f"optimizer must be 'adam' or 'gd', got {cfg.name!r}")
    if cfg.init not in ("random", "tqa"):
        raise ValueError(f"init must be 'random' or 'tqa', got {cfg.init!r}")
    if not 0 <= cfg.steps <= MAX_STEPS:
        raise ValueError(f"steps must be in [0, {MAX_STEPS}], got {cfg.steps}")
    if not cfg.lr > 0:
        raise ValueError(f"lr must be positive, got {cfg.lr}")
    if not cfg.fd_step > 0:
        raise ValueError(f"fd_step must be positive, got {cfg.fd_step}")
