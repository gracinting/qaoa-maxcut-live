"""Phase 2: QAOAModel, the finite-difference gradient and the run() generator."""

from itertools import pairwise

import numpy as np
import pytest

from qaoa.graphs import Graph, make_graph
from qaoa.observables import partition_mode, sign_matrix, z_expectations
from qaoa.optimize import Frame, OptimizerConfig, gradient, initial_params, run
from qaoa.qaoa import Observables, QAOAModel

SINGLE_EDGE = Graph(n=2, edges=((0, 1, 1.0),), kind="custom", seed=0)


def test_model_precomputes_ground_truth() -> None:
    model = QAOAModel(make_graph("ring", 6, seed=0), p=2)
    assert (model.n, model.p, model.c_max, model.n_optimal) == (6, 2, 6.0, 2)


def test_observe_fields() -> None:
    g = make_graph("wan", 12, seed=0)
    model = QAOAModel(g, p=2)
    obs = model.observe([0.3, 0.5], [0.4, 0.2], top_k=5)
    assert isinstance(obs, Observables)
    assert obs.z.shape == (12,)
    assert obs.zz.shape == obs.cut_prob.shape == (len(g.edges),)
    np.testing.assert_allclose(obs.cut_prob, (1 - obs.zz) / 2)
    assert obs.cost == pytest.approx(model.cost([0.3, 0.5], [0.4, 0.2]), abs=1e-12)
    assert obs.ratio == pytest.approx(obs.cost / model.c_max)
    assert 0 <= obs.p_opt <= 1
    assert len(obs.top) == 5


def test_plain_z_expectations_vanish_by_symmetry() -> None:
    # Flipping every bit leaves a cut unchanged and QAOA keeps that symmetry, so <Z_i> is
    # zero for every node at every angle. This is why Observables.z is not <Z_i>.
    model = QAOAModel(make_graph("wan", 12, seed=0, weighted=True), p=2)
    rng = np.random.default_rng(0)
    for _ in range(5):
        psi = model.state(rng.uniform(0, 2, 2), rng.uniform(0, 2, 2))
        probs = psi.real**2 + psi.imag**2
        np.testing.assert_allclose(z_expectations(probs, sign_matrix(12)), 0, atol=1e-12)


def test_observe_z_is_the_partition_mode() -> None:
    g = make_graph("wan", 12, seed=0)
    model = QAOAModel(g, p=2)
    degree = np.bincount([node for i, j, _ in g.edges for node in (i, j)], minlength=12)
    assert model.reference == int(np.argmax(degree))  # highest degree, lowest index
    gammas, betas = [0.3, 0.5], [0.4, 0.2]
    psi = model.state(gammas, betas)
    expected = partition_mode(
        psi.real**2 + psi.imag**2, sign_matrix(12).astype(float), model.reference
    )
    obs = model.observe(gammas, betas)
    np.testing.assert_allclose(obs.z, expected, atol=1e-12)
    assert obs.z[model.reference] >= 0 and np.abs(obs.z).max() > 0.05


def test_run_z_grows_and_keeps_its_sign() -> None:
    model = QAOAModel(make_graph("wan", 12, seed=7), p=3)
    frames = list(run(model, OptimizerConfig(steps=80, seed=7)))
    for before, after in pairwise(frames):
        assert np.dot(before.obs.z, after.obs.z) >= 0, f"z flipped at step {after.step}"
    first, last = frames[0].obs.z, frames[-1].obs.z
    assert np.abs(last).mean() > 2 * np.abs(first).mean() and np.abs(last).mean() > 0.3
    # the sign pattern is an optimal cut for nearly every node, up to a global flip
    best = sign_matrix(12)[model.optimal[0]]
    agree = max(np.sum(np.sign(last) == best), np.sum(np.sign(last) == -best))
    assert agree >= 10


def test_gradient_matches_coarse_fd() -> None:
    model = QAOAModel(make_graph("ring", 6, seed=0), p=2)
    gammas, betas = np.array([0.4, 0.9]), np.array([0.5, 0.2])
    fine_g, fine_b = gradient(model, gammas, betas, h=1e-5)
    coarse_g, coarse_b = gradient(model, gammas, betas, h=1e-3)
    np.testing.assert_allclose(fine_g, coarse_g, atol=1e-5)
    np.testing.assert_allclose(fine_b, coarse_b, atol=1e-5)


def test_gradient_single_edge_analytic() -> None:
    """d/dgamma and d/dbeta of 1/2 + 1/2 sin(4 beta) sin(gamma)."""
    model = QAOAModel(SINGLE_EDGE, p=1)
    gamma, beta = 0.7, 0.3
    dg, db = gradient(model, [gamma], [beta], h=1e-5)
    assert dg[0] == pytest.approx(0.5 * np.sin(4 * beta) * np.cos(gamma), abs=1e-8)
    assert db[0] == pytest.approx(2 * np.cos(4 * beta) * np.sin(gamma), abs=1e-8)


def test_initial_params() -> None:
    g_r, b_r = initial_params(3, OptimizerConfig(init="random", seed=5))
    assert np.all((g_r >= 0) & (g_r <= 0.1)) and np.all((b_r >= 0) & (b_r <= 0.1))
    g_t, b_t = initial_params(2, OptimizerConfig(init="tqa"))
    np.testing.assert_allclose(g_t, [0.375, 0.75])
    np.testing.assert_allclose(b_t, [0.375, 0.0])


def test_single_edge_converges() -> None:
    frames = list(run(QAOAModel(SINGLE_EDGE, p=1), OptimizerConfig(init="tqa", steps=100)))
    assert frames[-1].obs.ratio >= 0.99


def test_ring8_p2_reaches_light_cone_bound() -> None:
    model = QAOAModel(make_graph("ring", 8, seed=0), p=2)
    frames = list(run(model, OptimizerConfig(init="tqa", steps=300)))
    assert frames[-1].obs.ratio >= 0.80


def test_frames_count_and_monotone_steps() -> None:
    cfg = OptimizerConfig(steps=15, seed=3)
    frames = list(run(QAOAModel(make_graph("ring", 6, seed=0), p=2), cfg))
    assert len(frames) == cfg.steps + 1
    assert [f.step for f in frames] == list(range(cfg.steps + 1))
    assert all(isinstance(f, Frame) for f in frames)
    gammas, betas = initial_params(2, cfg)
    np.testing.assert_allclose(frames[0].gamma, gammas)  # step 0: no update yet
    np.testing.assert_allclose(frames[0].beta, betas)
    assert frames[1].gamma != frames[0].gamma


def test_run_is_a_lazy_generator() -> None:
    gen = run(QAOAModel(make_graph("ring", 6, seed=0), p=1), OptimizerConfig(steps=1000))
    assert next(gen).step == 0
    assert next(gen).step == 1


def test_gd_fallback_improves_cost() -> None:
    model = QAOAModel(make_graph("ring", 6, seed=0), p=1)
    frames = list(run(model, OptimizerConfig(name="gd", lr=0.02, steps=60, init="random")))
    assert frames[-1].obs.cost > frames[0].obs.cost


@pytest.mark.parametrize(
    "bad",
    [
        {"name": "sgd"},
        {"init": "zeros"},
        {"steps": -1},
        {"lr": 0.0},
    ],
)
def test_bad_config_rejected(bad: dict) -> None:
    with pytest.raises(ValueError):
        next(run(QAOAModel(make_graph("ring", 4, seed=0), p=1), OptimizerConfig(**bad)))


# --- SPSA (stretch): a third optimizer that sees the cost only through measurement samples


def spsa(steps: int = 150, seed: int = 4, **kwargs) -> OptimizerConfig:
    return OptimizerConfig(name="spsa", steps=steps, seed=seed, **kwargs)


def test_spsa_is_reproducible_per_seed() -> None:
    model = QAOAModel(make_graph("ring", 8, seed=0), p=2)
    first = [(f.gamma, f.beta) for f in run(model, spsa(steps=20))]
    again = [(f.gamma, f.beta) for f in run(model, spsa(steps=20))]
    other = [(f.gamma, f.beta) for f in run(model, spsa(steps=20, seed=5))]
    assert first == again
    assert first != other
    assert len(first) == 21


def test_spsa_improves_the_cut() -> None:
    for kind, n, p in (("ring", 8, 2), ("wan", 12, 3)):
        model = QAOAModel(make_graph(kind, n, seed=0), p=p)
        frames = list(run(model, spsa(steps=200)))
        start, end = frames[0].obs.ratio, np.mean([f.obs.ratio for f in frames[-20:]])
        assert end > start + 0.12, (kind, start, end)


def test_spsa_path_depends_on_what_it_measured() -> None:
    # tqa starts every seed at the same angles. Adam then always takes the same path;
    # SPSA's depends on the bitstrings it happened to sample.
    model = QAOAModel(make_graph("wan", 12, seed=0), p=2)

    def path(name: str, seed: int) -> list[list[float]]:
        cfg = OptimizerConfig(name=name, init="tqa", steps=10, seed=seed)  # type: ignore[arg-type]
        return [f.gamma + f.beta for f in run(model, cfg)]

    assert path("spsa", 1)[0] == path("spsa", 2)[0]
    assert path("spsa", 1)[1:] != path("spsa", 2)[1:]
    assert path("adam", 1) == path("adam", 2)


def test_spsa_moves_every_angle_by_the_same_amount() -> None:
    # the signature of a simultaneous perturbation: one measured difference, applied to
    # every angle with a random sign
    model = QAOAModel(make_graph("wan", 12, seed=0), p=3)
    frames = list(run(model, spsa(steps=12)))
    for before, after in pairwise(frames):
        moved = np.abs(np.array(after.gamma + after.beta) - np.array(before.gamma + before.beta))
        assert moved.max() > 0
        np.testing.assert_allclose(moved, moved[0], rtol=1e-9)


def test_spsa_costs_two_state_preparations_per_step_at_any_depth(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for p in (1, 4):
        model = QAOAModel(make_graph("ring", 6, seed=0), p=p)
        calls = 0
        prepare = model.state

        def counted(gammas, betas, prepare=prepare):
            nonlocal calls
            calls += 1
            return prepare(gammas, betas)

        monkeypatch.setattr(model, "state", counted)
        frames = run(model, spsa(steps=5))
        next(frames)  # frame 0 also calibrates the step size
        calls = 0
        next(frames)
        # two for the gradient estimate, one for the frame's exact observables; Adam needs 4p + 1
        assert calls == 3, p


def test_spsa_frames_report_exact_observables() -> None:
    model = QAOAModel(make_graph("ring", 8, seed=0), p=1)
    for frame in list(run(model, spsa(steps=10)))[::5]:
        assert frame.obs.cost == pytest.approx(model.cost(frame.gamma, frame.beta), abs=1e-12)
        assert np.isfinite(frame.grad_norm) and frame.grad_norm >= 0
