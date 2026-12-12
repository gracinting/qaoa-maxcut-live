# Decisions

Every deviation from an interface in the master prompt, and every non-obvious choice a later phase inherits, gets one line here with its reason. Append only.

## Phase 0: Scaffold

- **uv workspace at the repo root.** The root `pyproject.toml` is a virtual workspace whose only member is `backend/`, because the acceptance commands run `uv run` from the repo root while the layout keeps the project in `backend/pyproject.toml`.
- **`backend/qaoa/observables.py` added to the scaffold.** The Phase 1 interfaces define it, though the layout tree omits it.
- **TypeScript 6.0.3, not the Vite template's 7.x.** typescript-eslint 8.72 supports `typescript <6.1`, and the contract requires eslint.
- **R3F family pinned to fiber 8.18, drei 9.122, postprocessing 2.19.** The contract says React 18, and the next major of each requires React 19.
- **`three` pinned to 0.187.0, and `stats-gl` overridden to use it.** postprocessing 6.39 supports `three <0.188`, and stats-gl otherwise installs a second three (0.170).
- **Vitest aliases `@react-three/fiber` to its ESM entry.** The package has no `exports` map, so tests would otherwise load its CJS build and a second copy of three.
- **Vite proxies only `/ws`, to `127.0.0.1:8000`.** Vite serves `public/runs/` at `/runs`, so the backend's `GET /runs` must be reached via CORS; and Node resolves `localhost` to IPv6 first while uvicorn listens on IPv4.
- **`tokens.css` created now, with the Phase 4 values (Prettier lowercases hex and single-quotes font names; the values are unchanged) plus four type-scale tokens** (`--size-micro`, `--size-body`, `--size-headline`, `--tracking-micro`). Type sizes belong in the one swappable file too. Phase 4 owns the file.
- **Two placeholders are not empty.** `qaoa/cli.py` has a `main()` that exits 2, and `server/app.py` has a bare `FastAPI()`, because the `qaoa` console script and `make dev` need something to point at. Phases 2 and 3 replace them.
- **`CLAUDE.md` at the repo root holds the Global contract and agent rules.** Every session loads it, so only the phase section needs pasting.
- **Pre-commit is a plain git hook** (`.githooks/pre-commit` runs `make lint`, enabled by `make hooks`), not the pre-commit framework, so it runs the project's own pinned tools with no second set of versions.
- **TypeScript or JSON configs only.** ESLint uses `eslint.config.ts` (loaded via jiti), Prettier uses `.prettierrc.json`, and `make lint` fails on any `.js`, `.jsx`, `.mjs` or `.cjs` file under `frontend/`, because the contract says no JavaScript files.
- **Ruff ignores E741 and RUF001 to RUF003.** The contract names the layer index `l`, and docstrings use γ, β and ⟨Z⟩.
- **Prettier ignores `frontend/public/runs`.** Phase 2 requires byte-identical run files for a given seed.
- **`make dev` runs both servers with `concurrently`.** macOS ships bash 3.2 and make 3.81, so `wait -n` is unavailable, and concurrently stops both servers when either exits.

## Phase 1: Math foundation

- **The `wan` topology**: hubs 0 and 1 (linked), regional ring 2 to 11, three spokes per hub, one chord (2, 10); 18 edges. Picked by search for a unique optimum up to complement, c_max = 15, and a start ratio of 0.60.
- **p = 2 cannot reach a 0.90 ratio on a 12-node graph that starts at 0.62 or below.** Across about 1,000 such graphs (ring families, hub-and-spoke, random), the best p = 2 ratio was 0.876; the chosen `wan` reaches 0.871 at p = 2 and 0.905 at p = 3. The Phase 5 hero row (`wan-12-p2`, final at least 0.90) conflicts with itself; expect the hero to be p = 3.
- **Weighted edges work for every kind**, not only `wan`: integer weights 1 to 3 from `default_rng(seed)`. That covers the weighted stretch item.
- **`make_graph` accepts n from 3 to 16.** `wan` is fixed at 12 and `regular3` needs an even n, so `test_cost_vector_matches_loop` checks `wan` at n = 12 instead of n up to 8.
- **Random kinds redraw from one seeded stream until connected**: erdos with edge probability min(0.6, 3.5 / (n - 1)), small world with k = 4 for n of 8 or more (else 2) and rewiring 0.3.
- **`basis_bits(n)` is a public helper in `statevector.py`**, shared by `cost_vector` and `sign_matrix`.
- **`top_bitstrings` breaks probability ties by the lower basis index** (stable sort), so run files stay byte-identical per seed.
- **The PennyLane parity test also compares the full probability distribution**, because the expectation alone can hide a bit-order bug on a symmetric graph.

## Phase 2: Quantum loop

- **`run(model, cfg, top_k=8)` takes an optional `top_k`.** The server's StartRequest allows up to 32 top bitstrings, and the sweep asks for 1 to stay fast. The default keeps the phase interface's two-argument call working.
- **`initial_params(p, cfg)` is public in `optimize.py`**, so tests and Phase 3 can check frame 0 without duplicating the random and tqa schedules.
- **Each frame's `grad_norm` is the gradient at that frame's own parameters**, which is also the gradient the next update uses, so every step costs exactly 4p state preparations plus one for the observables.
- **Byte-identical files use `SOURCE_DATE_EPOCH`.** `created` and `wall_ms` are the only nondeterministic fields. With the variable set (the reproducible-builds convention), `created` is that instant and `wall_ms` is 0; without it they hold the real UTC time and drain time.
- **The run file is compact JSON with one frame per line**, so a changed seed produces a readable diff. `-0.0` becomes `0.0` when rounding, because `z` is often exactly zero at frame 0.
- **`frame_record(frame)` in `recorder.py` is the single definition of a frame as a dict.** Phase 3 sends exactly what it returns, which keeps the file and the wire byte-for-byte the same.
- **`read_run` rebuilds `zz` as `1 - 2 * cut_prob`** (zz is not stored), so a frame read from disk has the same `Observables` fields as a live one, to within 2e-5.
- **One `--seed` sets both the graph seed and the optimizer seed**, as the run id `wan-12-p2-s7` implies. For `wan` (a fixed topology) the seed moves only the initial angles, so the p = 2 sweep ends at 0.8712 for all 64 seeds; at p = 3 every seed ends at 0.9054 and crosses 0.90 between steps 27 and 39.
- **The CLI enforces the contract limits through argparse** (n at most 16, p at most 4, steps at most 1,000, top-k at most 32), so a bad value exits with a usage error before any work.

## Phase 3: WebSocket streaming

Interface additions, recorded before they were made:

- **The protocol adds `ping` (client) and `pong` (server).** Browsers cannot send WebSocket control pings from JavaScript, so the required 15-second ping has to be an application message. `WebSocketSource` filters `pong` out of the subscriber stream, so Phase 4 never sees it.
- **`protocol.py` also models the run file (`RunFile`, `RunFileMeta`), `GET /health` (`Health`, `Limits`) and `GET /runs` (`RunList`, `RunSummary`).** All of them are generated into TypeScript, so the replay path and the HTTP endpoints cannot drift from the backend either. A backend test validates a real run file against `RunFile`.
- **With explicit `edges`, `n` is inferred and may be as small as 2.** The 4-to-16 range applies to `n` with `kind`. Node indices are capped at 15, so an explicit graph can never exceed 16 nodes.
- **`steps_per_s` is a number from 1 to 60, not only an integer**, matching `number` in the appendix types.
- **`done.best.ratio` is `cut / c_max`, not rounded.** Both the server and `ReplaySource` compute it from the last emitted frame's rounded `top` entries, and IEEE division gives the same double in Python and JavaScript, so live and replay agree exactly.
- **Error classification:** a range or length violation on `graph.n`, `graph.edges`, `p`, `optimizer.steps`, `steps_per_s` or `top_k` is `limit_exceeded`. Every other invalid message, including a wrong `v`, an unknown `type`, an extra field, or a graph `make_graph` rejects (such as `wan` with n other than 12), is `bad_request`.
- **Untimely controls:** `pause`, `resume` and `stop` with no run in progress answer `bad_request`. `pause` while paused and `resume` while running are no-ops. `start` while running or paused answers `already_running`. After `done` a new `start` is accepted on the same socket.
- **Frame 0 is computed and sent while `start` is handled, right after `hello`**, so every `done` follows at least one frame. A frame computed while paused is held and sent on `resume`; a frame computed after `stop` is dropped, so `done.step` is always the last step the client received.
- **`/ws` rejects a browser `Origin` that is not an allowed origin** (the Vite dev origins, plus `QAOA_CORS_ORIGINS`). Otherwise any web page the user visits could start 16-qubit runs on their machine. Clients that send no `Origin`, such as tests and scripts, are accepted.

Decisions made while building it:

- **The TypeScript types come from a 150-line generator in `server/codegen.py`, not from `json-schema-to-typescript`.** Pydantic emits tuples as JSON Schema 2020-12 `prefixItems`, which that package does not turn into labelled tuples, and the appendix types need `[i: number, j: number, w: number]`. The generator reads only the JSON schema, and fails if a named type is not placed in its `SECTIONS` list.
- **Generated files are committed**: `docs/PROTOCOL.md`, `frontend/src/transport/protocol.gen.ts` and two replay fixtures. `make types` writes them, `make build` runs it first, and three backend tests fail when any is stale. Prettier ignores the generated TypeScript and fixtures so the comparison can be byte for byte.
- **The replay fixtures are one run seen both ways**: `run.json` from the recorder and `live.json` captured from a real `Session`, with `done.wall_ms` set to 0 to match the pinned run file. `ReplaySource.test.ts` requires the replayed messages to equal the live ones exactly.
- **Pacing follows a schedule of due times** (due, due + interval, and so on) instead of sleeping "interval minus elapsed" after each frame. The literal rule adds every timer overshoot: 60 steps per second measured 56 in the browser. A stall under 250 ms is made up; a pause or a longer stall starts a new schedule, so there is never a burst of frames. `set_speed` and `stop` wake the sleep at once.
- **`RunSource.subscribe` delivers `RunMessage`, which is `ServerMessage` without `pong`**, so Phase 4 switches over four message types.
- **`ReplaySource` follows the server's rules**: `hello` and frame 0 are emitted synchronously inside `start`, a second `start` is `already_running`, controls with no run are `bad_request`. `seek` after `done` moves to paused, so `resume` plays on and ends with a second `done`. The graph in a replay `start` request is ignored.
- **`WebSocketSource.connect()` rejects if the first attempt fails and reconnects forever only after a connection has been open** (500 ms, doubling to 8 s). A page with no backend can then fall back to replay instead of waiting. A reconnect returns to an idle session, because the server cancels a run when its socket closes. A connection silent for more than two ping intervals is replaced without waiting for the browser to report it closed. Sending while disconnected throws.
- **The debug page is `frontend/debug.html`, served by Vite in development only** (`http://localhost:5173/debug.html`). It is not a build input.
- **`tsconfig.app.json` gained `resolveJsonModule`** so tests can import the fixtures.
- **Server tests run a real uvicorn in a thread and use the `websockets` client** that `uvicorn[standard]` already installs, so no test dependency was added. Timing tests were repeated 30 times without a failure.

## Phase 4: Frontend

An interface change to Phases 1 to 3, recorded before it was made:

- **The frame's `z` is no longer ⟨Z_i⟩, because ⟨Z_i⟩ is exactly zero.** Max-Cut is unchanged by flipping every bit, and the QAOA state keeps that symmetry (|+⟩ⁿ, the cost layer and the mixer all commute with X on every qubit), so ⟨Z_i⟩ = 0 for every node at every step: over whole recorded runs the largest value was 1e-15. As specified, every node would stay grey and the partition force would never act.
  `z` now carries the **partition mode**: the leading eigenvector v of the correlation matrix C_ij = ⟨Z_i Z_j⟩, scaled as z = v · sqrt(n) · sqrt((λ1 − 1) / (n − 1)) and clipped to [−1, 1]. It is the vector for which z_i z_j best explains ⟨Z_i Z_j⟩: it is 0 for a structureless state and exactly ±1 when the state holds one cut and its complement. Its overall sign is a convention: the highest-degree node is non-negative on frame 0, and later frames keep the sign that agrees with the frame before, so colours never flip mid-run.
  Two alternatives were measured on the showcase graphs and rejected. Correlation with one reference node, ⟨Z_r Z_i⟩, pins that node at 1 from frame 0 and is exactly zero outside its light cone (on a ring at p = 1, four of eight nodes). Aligning each sample to the known optimum shows colour at step 0 where there is no information, and uses the answer to draw the question. On `wan` at p = 3 the mode's signs agree with the optimum for 11 of 12 nodes, against 10 for the reference node.
  The frame shape, the run-file version and the field name are unchanged. `z_expectations` stays in `observables.py` as the plain ⟨Z_i⟩. "+1 is partition A" still holds, and a bitstring is compared with `z` up to a global flip, since a cut and its complement are the same cut.

Decisions made while building it:

- **Layout constants: R = 80 and k = 0.6, with the brief's springs and repulsion unchanged, plus a fifth force.** With the brief's four forces the graph spread 200 units wide in the two directions nothing constrains, and the split along x was about 15 units. The reason is structural: in a good cut nearly every link crosses between the sides (15 of 18 on `wan`), so a side has almost no springs of its own and repulsion flattens it into a disc. A weak pull of every node toward the centre (`gather`, 0.08) fixes that. Measured on recorded runs of `wan` 12, `regular3` 14 and `small_world` 16: the start is a ball about 90 units across, a finished run is two lobes centred near x = ±60, and the two decisive graphs show a gap of about 35 units between the sides during the run.
- **On the last frame of a finished run the scene shows the best sampled bitstring, not the expectations.** Positions, colours and edges go to that definite cut, and the plane fades in between the lobes, so cut edges pass through it as the brief describes. The best bitstring is flipped to its complement when that matches where the nodes already are. Stepping back from the last frame returns to the expectations and hides the plane.
- **Opacities are specified as seen.** The scene is blended in linear light, where an opacity of 0.12 displays as about 0.38, so blend values are raised to the power 2.2. The noise effect is 0.004 for the same reason, which displays as roughly the brief's 0.025; at 0.025 it turned the page grey.
- **A neutral tone-mapping pass follows the bloom.** A certain node is brighter than the display can show, which is what makes it bloom. Clipping each channel turned amber into yellow, so it no longer matched the legend.
- **The scene is a plain class, `GraphView`, that a thin component updates every frame.** React's compiler lint rules forbid mutating a value returned from a hook, and a three.js scene is mutated sixty times a second. As a class it is also tested without WebGL: seven tests cover the split, the colours, the plane and coming to rest.
- **Physics ticks at a fixed 60 Hz and easing is written per second**, so a 120 Hz display does not run the layout twice as fast.
- **The partition axis stays horizontal on every screen.** On a narrow screen the panels stack at the top, so the camera's view offset moves the graph into the free band below them. The camera distance comes from the viewport's aspect ratio.
- **The store keeps one frame per step.** A frame for a step it already holds only moves `cursor`, which is how a replay seek looks to the page. `runSeq` counts runs so a restart of the same run id rebuilds the layout. `problem` holds failures on this side of the wire (a file that did not load, a lost connection), apart from server `error` messages.
- **Stepping: a replay may step one frame past what has played, never further**, so `frames` has no gaps. A live run cannot step back; stepping forward resumes for exactly one frame.
- **The cost chart draws a "random guess" line** at half the total edge weight over `c_max`. A run starts close to it, so it is the baseline the curve is read against.
- **Parameter trails are drawn in the (γ, β) plane, one trail per layer.**
- **`public/runs/index.json` is `{ default, runs: [{ id, file, title, caption }] }`.** One run (`wan-12-p3-s7`) was recorded now so the default source could be accepted; Phase 5 chooses the showcase set.
- **Geist and Geist Mono are self-hosted** through `@fontsource-variable/geist` and `@fontsource-variable/geist-mono`, whose family names are "Geist Variable" and "Geist Mono Variable"; `tokens.css` lists those first. `postprocessing` became a direct dependency because the code imports its blend and tone-mapping enums.
- **In development `window.qaoa` exposes the store and the controller**, for the console and for scripts that wait on a frame.
- **Vitest aliases `maath` to its ESM build and imports `OrbitControls` from its own module**, for the same reason Phase 0 aliased fiber: both otherwise load three.js a second time through CommonJS.

## Phase 5: Ship

- **The hero run is `wan-12-p3-s29`, at three layers and a learning rate of 0.015.** The brief's hero row asks for p = 2 and a final ratio of at least 0.90, which Phase 1 showed cannot both hold (0.871 at p = 2). At p = 3 all 32 seeds swept end at 0.9054, so the choice is about timing. At the default rate of 0.05 the ratio crosses 0.90 by step 27, two seconds into a clip; at 0.015 it crosses at step 83, about seven seconds in. Seed 29 has the lowest start of the seeds that meet the rule, 0.603.
- **`regular3-14-p3-s20`** (0.564 to 0.907, learning rate 0.02) has the biggest climb of 24 seeds. **`small_world-16-p2-s5`** (0.661 to 0.875) was chosen over seed 8 (0.890) because its partition is more decided, a mean |z| of 0.34 against 0.28. Eleven cuts tie for best on it, so several nodes stay grey.
- **`make showcase` re-records the three runs**, and `make record` now defaults to the hero. Run ids do not include the learning rate; it is in each file's `meta.optimizer`.
- **The "Connect live" dialog always asks for the socket address**, defaulting to `ws://localhost:8000/ws`, in development too. It refuses an address the browser would block (`ws://` to a host other than localhost from an HTTPS page) and says why. On a page that is not local it also shows the `QAOA_CORS_ORIGINS` value the backend needs, because the backend rejects sockets from origins it has not been told about.
- **`chrome=min` hides the controls and the introduction but keeps the title, the ratio and the curve.** They are what the page says; an embed without them is a graph with no meaning attached.
- **`grain=0` was added to the URL parameters.** Film grain changes every pixel on every frame: with it, the 20-second clip was a 63 MB MP4 and a 20 MB GIF; without it, 2.7 MB and 5.0 MB. The recording script sets it, and the live page keeps its grain.
- **The media is recorded with `playwright-core` driving the installed Chrome**, so nothing is downloaded. Frames come from Chrome's screencast API and the system ffmpeg assembles them, because Playwright's own video recorder needs a separate ffmpeg download and encodes at a low bitrate. The capture ran at 60 frames per second at 1600 × 900.
- **The media in `media/` was recorded from a local production build**, not from a deployed URL as the brief asks, because nothing is deployed yet. `make media URL=<public URL>` re-records it.
- **The Pages build does not run `make types`.** The generated types are committed and the backend CI job fails when they are stale, so the Pages job needs Node only. `BASE_PATH` sets Vite's `base` to the repository path.

## Stretch items (2026-11-13)

Built after every Must list was closed. Interface changes first, each recorded before it was made; all of them add to protocol v1 and none changes what an existing client sees.

- **`OptimizerSpec.name` accepts `spsa`**, next to `adam` and `gd`.
- **A run file's `meta` may carry `landscape`**: `{ gamma: [0, π], beta: [0, π/2], cost: 64 × 64 }`, the exact ⟨C⟩ on a grid, written by `qaoa landscape FILE`. The file version stays 1 because the field is optional. A replay passes it on in `hello.landscape`; a live `hello` never has it.
- **`start.record` and `done.recorded`.** A run started with `record: true` is written as a run file when it ends, and `done.recorded` is its path under `/runs/`. A run that is stopped is saved too, with the frames that were sent.
- **WebSocket subprotocols `qaoa.v1.json` and `qaoa.v1.msgpack`.** A client that offers neither gets JSON text as before. One that offers msgpack gets binary frames and may send them.

Decisions made while building them:

- **SPSA measures; the page does not.** The optimizer's cost is the mean cut of 1,024 bitstrings sampled from the exact distribution, and its gradient estimate comes from two such costs with every angle shifted at once by ±0.15 radians. The frame's observables are still exact. The alternative, sampling the observables as well, would make every figure on the page flicker and would say less: the point of the run is where a hardware-style optimizer goes, and that is only readable against exact numbers.
- **SPSA's first step is calibrated to the learning rate.** Spall's gains (α = 0.602, γ = 0.101, stability constant a tenth of the steps) leave one free scale. It is set from five gradient estimates at the starting point so that the first step moves each angle by about `lr`, which makes `--lr` mean roughly what it means for Adam. The sampler has its own random stream, so a seed gives the same starting angles under both optimizers.
- **A claim about SPSA that the tests would not support was dropped.** The first test asserted that SPSA steps downhill more often than Adam. It does not: Adam on exact gradients also loses ground on about 30 steps in 100, because of momentum. The tests now assert what is true: the path depends on what was measured, every angle moves by the same amount in a step, and a step prepares three states (two measured, one observed).
- **The landscape is for one layer only.** `qaoa landscape` refuses a deeper run, because a surface over two of six angles would be a slice that the optimizer's path leaves at once. The path is folded into the plotted window with the surface's own symmetries (β has period π/2; with integer weights (γ, β) and (2π − γ, π/2 − β) cost the same), and a test checks the engine has those symmetries.
- **The one-layer showcase run uses a learning rate of 0.01**, so the path takes about 100 steps to climb instead of 20.
- **msgpack is not smaller, and the documents say so.** On the hero run a frame is 674 bytes as JSON and 697 as msgpack, because a float rounded to five decimals is shorter as text than as eight bytes. It stays as a seam for clients that prefer binary. The brief's premise that it would shrink the stream was wrong for this data.
- **Recordings go to `recordings/` at the repository root** (`QAOA_RECORD_DIR`), which git ignores, not to `frontend/public/runs/`: a visitor's run should not appear in the published showcase. `/runs` serves both. The server refuses `record` once it holds 200 files, so an open socket cannot fill the disk. File names are `<run id>-<UTC time to the millisecond>.json`.
- **The drawer's order is slider, cost surface, cuts, link.** The surface was first built below the cuts and sat under the fold at 900 px of height, on the one run that exists to show it.
- **The cut list merges a cut with its complement** and draws it oriented to match the scene, since the two bitstrings are one cut and the state gives them equal probability.
- **Scrubbing is replay only.** A live run cannot be rewound, so the slider is disabled there and says why. A recorded live run can be replayed and then scrubbed.
- **URL state is `step` and `theme`, plus `wire`.** A link to a step opens paused on it. The copied link keeps the run, the step and the theme and drops everything else.
- **The light theme is one file of token overrides**, `tokens.light.css`. Three tokens tell the scene what cannot be expressed as a colour: edges blend by multiplying instead of adding, bloom is off, and glow is a quarter of its dark value. On a light ground added light does not show and bloom washes the page out.
- **The graph is centred in the part of the stage that no panel covers.** This replaces the narrow-screen rule from Phase 4 with a general one. The graph has the middle half of the height. A panel in the top or bottom quarter is out of its way; one that comes an eighth of the height into the band takes its whole width from the stage, and on the way in it takes a share. So the graph moves left when the drawer opens and when live mode makes the controls taller, and the camera eases over instead of jumping. Before this the right lobe of a finished run sat under the controls in live mode.
- **A slider's label no longer contains an `<output>`.** The output element is labelable, so it took the label and left the slider with no accessible name. The value is a `<span>`, and the slider has `aria-valuetext`.
- **The narrated recording is not in the repository.** `docs/NARRATION.md` is its script and shot list; the voice has to be the author's.

## Publication (2026-12-12)

- **`top_bitstrings` ranks probabilities rounded to 12 decimals.** The first CI run on Linux failed `test_replay_fixtures_fresh`: cuts that tie by symmetry come out about 1e-18 apart, differently on each CPU, so the tie rule from Phase 1 never applied to them. The fixtures were regenerated; only the order of tied cuts changed.
