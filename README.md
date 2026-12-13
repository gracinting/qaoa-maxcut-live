# QAOA Max-Cut Live

A quantum optimization algorithm, simulated from scratch and streamed step by step into a 3D graph that pulls itself apart into the two groups the algorithm is finding.

**[Watch the live demo](https://gracinting.github.io/qaoa-maxcut-live/)**. It plays recorded runs in the browser, with nothing to install.

![A tangled grey graph of twelve nodes separates into an amber group and a cyan group while the approximation ratio climbs from 0.603 to 0.905.](media/hero.gif)

The problem is Max-Cut: put each node of a network on one of two channels so that as many links as possible join nodes on different channels. The algorithm is QAOA, the Quantum Approximate Optimization Algorithm. The simulator, the optimizer and the streaming protocol are written from scratch; no quantum framework is involved except in one test that checks the simulator against PennyLane.

## What you are looking at

- **Colour** is the side of the cut a node leans toward: cyan for channel A, amber for channel B, grey while it is undecided.
- **Glow** is how firmly it leans, from 0 for no preference to 1 for certain.
- **Edge brightness** is the probability that the edge is cut, (1 − ⟨Z<sub>i</sub>Z<sub>j</sub>⟩) / 2, and a likely cut also takes its two endpoints' colours.
- **The split** is physics, not animation: every node is pulled sideways in proportion to its lean and every likely cut goes slack, so the graph separates as the quantum correlations sharpen.

A node's lean is its entry in the leading eigenvector of the correlation matrix ⟨Z<sub>i</sub>Z<sub>j</sub>⟩, scaled so that 0 means a structureless state and ±1 means a single cut. The obvious quantity, ⟨Z<sub>i</sub>⟩, cannot be used: swapping the two channels leaves a cut unchanged, QAOA preserves that symmetry, and so ⟨Z<sub>i</sub>⟩ is exactly zero for every node at every step.

When a run ends, the scene changes from expectations to an answer. It takes the best cut among the most probable bitstrings, moves every node fully to its side, and draws the plane that the cut links cross.

**Details**, in the controls, opens a drawer with what the picture leaves out: a slider that scrubs a recording to any step, the most likely cuts at that step with their probabilities, and a button that copies a link to it. The run "One layer, with its landscape" has only two angles, so the drawer also shows its entire cost surface with the optimizer's path drawn over it.

## The math

**Max-Cut.** Give node *i* a bit *z<sub>i</sub>*. An edge with weight *w<sub>ij</sub>* is cut when its two bits differ, and the cut *C(z)* is the total weight of the cut edges. Finding the largest cut is NP-hard.

**The cost is diagonal.** Writing each bit as a spin *Z<sub>i</sub>* = ±1 turns "the bits differ" into (1 − *Z<sub>i</sub>Z<sub>j</sub>*) / 2. The cost Hamiltonian is a sum of such terms, so it is diagonal in the computational basis: its 2<sup>*n*</sup> diagonal entries are simply *C(z)* for every bitstring. The simulator computes that vector once.

**One layer.** QAOA starts from the uniform superposition and alternates two unitaries *p* times:

```math
|\gamma, \beta\rangle = \prod_{l=1}^{p} e^{-i \beta_l \sum_i X_i} \, e^{-i \gamma_l H_C} \, |+\rangle^{\otimes n},
\qquad H_C = \sum_{(i,j)} w_{ij} \, \frac{1 - Z_i Z_j}{2}
```

Because *H<sub>C</sub>* is diagonal, the cost unitary multiplies amplitude *k* by the phase e<sup>−iγC<sub>k</sub></sup>, which is one elementwise product.

**Why the mixer factorizes.** The mixer's terms act on different qubits and commute, so its exponential is a product of one 2 × 2 rotation per qubit, with cos β on the diagonal and −i sin β off it. Reshaping the state into *n* axes of length 2 applies that rotation along one axis at a time. A layer costs O(*n* 2<sup>*n*</sup>), and no 2<sup>*n*</sup> × 2<sup>*n*</sup> matrix is ever built.

**Optimizing.** The quantity maximized is ⟨*C*⟩, the cut averaged over the state's probabilities. Dividing by the true maximum, found by brute force, gives the approximation ratio on screen. Adam climbs it using central finite differences with *h* = 10<sup>−5</sup>.

**Why finite differences are enough.** On hardware they would drown in sampling noise. Here the expectation is computed exactly, so the only error is the O(*h*<sup>2</sup>) truncation, about 10<sup>−9</sup>. The usual two-term parameter-shift rule does not apply directly, because each β is shared by *n* terms and each γ by every edge.

**A second optimizer, for contrast.** `spsa` sees the cost the way hardware reports it: as the average cut of 1,024 sampled bitstrings. It shifts every angle at once, in a random direction, and estimates a gradient from two such averages, so a step costs two state preparations at any depth where finite differences cost 4*p*. Its path depends on what it happened to measure. The numbers on screen are still exact, so the page shows where such an optimizer really is.

The simulator is checked three ways: against the closed form for a single edge, ⟨*C*⟩ = ½ + ½ sin 4β sin γ; against the known optimum of 0.6924 for one layer on triangle-free 3-regular graphs; and against PennyLane, over the full probability distribution. The first of these catches a class of bug that a working optimizer hides, which is the subject of [a short note](docs/factor-of-two.md).

## Architecture

![The Python engine produces one frame per optimizer step. Frames reach the browser live over a WebSocket or from a recorded run file, through one RunSource interface, into one store that drives the 3D scene and the HUD.](docs/architecture.svg)

The optimizer is a generator: each `next()` performs one step and yields one frame, so whoever calls it sets the pace. The server calls it on a schedule and sends each frame over a WebSocket. The recorder drains it into a JSON file. A recording is therefore the same frames a live run streams, and the browser reads both through one interface.

The wire format is specified in [docs/PROTOCOL.md](docs/PROTOCOL.md). That file, the TypeScript types and the replay test fixtures are all generated from the server's pydantic models, and a test fails when any of them is stale.

Because a recording is only the frames that were sent, the server can write one itself: a live run started with `record` is saved when it ends, and the page can replay it at once, with the slider. Frames are JSON by default. A client can ask for msgpack through the WebSocket subprotocol; for this data it is no smaller (697 bytes a frame against 674 on the hero run, because a float rounded to five decimals is shorter as text than as eight bytes), and the protocol document says so.

## Honest limits

- **Sixteen nodes is the ceiling.** The simulator stores all 2<sup>*n*</sup> amplitudes, 65,536 at *n* = 16. Nothing here scales, and the sizes where QAOA would matter are sizes no statevector can hold.
- **QAOA gives an approximation ratio, not a proof.** The "best possible" line on the chart exists only because brute force still works at this size. On the 12-node network two layers reach 0.871 and three reach 0.905; the state at 0.905 puts about 10% of its probability on a best cut.
- **The layout is a metaphor.** Colour, glow and edge brightness are expectations of the simulated state. Position is not a quantum quantity: it is a force layout driven by those expectations.
- **There is no hardware noise.** The `spsa` run steers by sampled costs, so its path is jagged where Adam's is smooth, but that is the only noise here. Gates are perfect, nothing decoheres, and every number on screen is an exact expectation.
- **The final picture is a sample.** After a run the scene shows the best cut among the eight most probable bitstrings. In the recorded runs that is an optimal cut, but the algorithm does not know that.

## Run it

Needs [uv](https://docs.astral.sh/uv/) and Node 22.12 or newer.

```bash
git clone https://github.com/gracinting/qaoa-maxcut-live.git
cd qaoa-maxcut-live
make install
make dev        # then open http://localhost:5173
```

**Replay and live.** The page plays a recording by default, so a published copy needs no backend. To watch a run while it is computed, press **Live backend** in the controls and connect to `ws://localhost:8000/ws`, which `make dev` serves. Live adds what a recording cannot: pick the graph, its size, the number of layers, the seed and the optimizer, and run it now. Tick **Record on the server** and the run is kept in `recordings/`, where **Replay the recording** plays it back.

A page that is not served from localhost, such as a published copy, has to be named before the backend accepts its socket:

```bash
QAOA_CORS_ORIGINS=https://<user>.github.io make dev
```

Browsers let an HTTPS page open an insecure `ws://` socket to localhost only. Any other host needs `wss://`.

**Keys.** Space plays or pauses. The arrow keys step one frame. Keys 1 to 9 set the speed, from 1 to 60 steps per second.

**URL parameters**, for linking to a run or embedding the page in an iframe:

| Parameter | Values | Effect |
| --- | --- | --- |
| `run` | an id from [`runs/index.json`](frontend/public/runs/index.json) | Which recording to play |
| `step` | `0` to the run's last step | Open on that step and hold there |
| `autoplay` | `0` | Load the run and wait for play |
| `speed` | `1` to `60` | Steps per second |
| `chrome` | `min` | Hide the controls |
| `grain` | `0` | Turn off the film grain, which video encoders cannot compress |
| `theme` | `light` | The light theme |
| `wire` | `msgpack` | Ask a live backend for msgpack frames instead of JSON |

**Commands.**

| Command | Does |
| --- | --- |
| `make test` | 295 backend tests (pytest) and 190 frontend tests (Vitest) |
| `make lint` | ruff, eslint, prettier and `tsc` |
| `make showcase` | Re-records the five runs the page plays |
| `make record` | Records one run: `make record KIND=regular3 N=14 P=3 SEED=20 LR=0.02` |
| `uv run qaoa landscape FILE` | Adds the cost surface to a one-layer run file |
| `make types` | Regenerates the protocol document, the TypeScript types and the test fixtures |
| `make build` | Builds the static site into `frontend/dist` |
| `make media URL=...` | Records `media/` from a running copy of the page; needs Chrome and ffmpeg |

Every decision that departs from the original plan, and the reason for it, is in [docs/DECISIONS.md](docs/DECISIONS.md).

The project was built with Claude Code, in phases; [CLAUDE.md](CLAUDE.md) is the contract those sessions worked from.

## References

- E. Farhi, J. Goldstone and S. Gutmann, "A Quantum Approximate Optimization Algorithm", [arXiv:1411.4028](https://arxiv.org/abs/1411.4028) (2014). The algorithm.
- Z. Wang, S. Hadfield, Z. Jiang and E. G. Rieffel, "Quantum approximate optimization algorithm for MaxCut: A fermionic view", *Phys. Rev. A* 97, 022304 (2018), [arXiv:1706.02998](https://arxiv.org/abs/1706.02998). The analytic one-layer formula the tests use.
- S. H. Sack and M. Serbyn, "Quantum annealing initialization of the quantum approximate optimization algorithm", *Quantum* 5, 491 (2021), [arXiv:2101.05742](https://arxiv.org/abs/2101.05742). The Trotterized-annealing starting point, `--init tqa`.
- L. Zhou, S.-T. Wang, S. Choi, H. Pichler and M. D. Lukin, "Quantum Approximate Optimization Algorithm: Performance, Mechanism, and Implementation on Near-Term Devices", *Phys. Rev. X* 10, 021067 (2020), [arXiv:1812.01041](https://arxiv.org/abs/1812.01041). How the optimal angles change with depth.

## License

[MIT](LICENSE).
