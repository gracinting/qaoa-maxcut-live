# Script for the 90-second narrated recording

The recording itself is not in this repository: the voice has to be the author's. This is the script and the shot list for it, timed against the recorded runs so that each sentence lands on the thing it describes.

## Setup

- Record a browser window at 1600 × 900 or larger, with the page from `make dev` (`http://localhost:5173`) or the published copy.
- Add `grain=0` to every URL. Film grain changes every pixel on every frame and makes the video several times larger.
- Three takes, one per URL below, cut together. Each take is driven from the keyboard, so the pointer can stay out of the picture: Space plays or pauses, and the keys 1 to 9 set the speed.

| Take | URL | Before recording |
| --- | --- | --- |
| A | `/?autoplay=0&grain=0` | Nothing. The run waits at step 0. |
| B | `/?run=wan-12-p1-s29&autoplay=0&grain=0` | Press **Details** to open the drawer. |
| C | `/?run=wan-12-p3-s29-spsa&autoplay=0&speed=30&grain=0` | Nothing. |

## Shot list

The hero run in take A is 200 steps at 12 steps per second, so it plays for 17 seconds. Its ratio crosses 0.90 at step 83, seven seconds after Space.

| Time | Take | On screen | Narration |
| --- | --- | --- | --- |
| 0:00 | A | The tangle, paused at step 0. Ratio 0.603. | This is QAOA, a quantum optimization algorithm, working on a small network. The simulator is written from scratch. What you see is its state, streamed one step at a time. |
| 0:12 | A | Still paused. | The problem is Max-Cut. Put every node on one of two channels, so that as many links as possible join nodes on different channels. At the start the state has no opinion, so every node is grey. |
| 0:25 | A | Press Space. The graph separates into amber and cyan. | The optimizer is tuning six angles. Colour is the side a node leans toward, and glow is how firmly it leans. Nothing tells the graph to split. Each node is pulled by its own lean, and links that are likely to be cut go slack. |
| 0:42 | A | The run ends: two columns, the plane between them, "best cut sampled 15 of 15". | When the run ends, the picture changes from averages to one answer. It cuts fifteen of the eighteen links, which is the true maximum. The state gives that outcome about a ten percent chance. |
| 0:56 | B | Drawer open on the one-layer run. Press Space. The line climbs the bright region of the heatmap. | With one layer there are only two angles, so the whole cost surface fits in one picture. The line is the optimizer climbing it. |
| 1:08 | C | Press Space. The ratio curve and the angle trails are jagged. | This run sees the cost the way hardware would, as an average over a thousand measurements. It reaches the same place by a rougher road. |
| 1:20 | C | The finished split. | It stops at sixteen nodes, because the state doubles with every node. The point is to watch what the algorithm knows, at a size where every number can be checked. |

That is about 235 words. At an unhurried pace it runs a little over 90 seconds; the row at 1:08 is the one to drop if it has to be shorter.

## Numbers the narration relies on

| Claim | Where it comes from |
| --- | --- |
| Ratio 0.603 at step 0 and 0.905 at step 200 | `frontend/public/runs/wan-12-p3-s29.json` |
| Six angles | Three layers, one γ and one β each |
| Fifteen of eighteen links is the maximum | Brute force over all 4,096 cuts, in `graphs.py` |
| About a ten percent chance | The best-cut chance in the stats panel at step 200, 10.5% |
| A thousand measurements | `SPSA_SHOTS = 1024` in `optimize.py` |
| Sixteen nodes | The limit in the project contract: 65,536 amplitudes |
