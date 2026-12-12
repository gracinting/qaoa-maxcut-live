# QAOA Max-Cut Live: project page draft

A draft for the portfolio page, about 600 words, with three stills from `media/`. The stills and the clip are recorded by `make media`.

---

## Watching a quantum algorithm make up its mind

Most pictures of quantum algorithms are circuit diagrams, which show what the algorithm does and nothing about what it knows. I wanted to see the second thing: a quantum optimizer's state, step by step, as it converges on an answer.

The problem is Max-Cut. Take a network and put every node on one of two channels so that as many links as possible join nodes on different channels. It is the textbook hard problem for QAOA, the Quantum Approximate Optimization Algorithm, and it has a property that makes it a good picture: the answer is a split into two groups.

![Twelve grey nodes in a tangle. The approximation ratio reads 0.603.](../media/still-1-tangle.png)

*Step 0. Every node is grey because its partition coordinate is near zero: the state has no preference yet. The approximation ratio, the expected cut divided by the best possible cut, is 0.603, almost exactly what random guessing gets.*

### Everything on screen is measured, not scripted

A simulator written from scratch in NumPy holds the full quantum state, 4,096 amplitudes for this 12-node network. After every optimizer step it computes a handful of expectations and streams them to the browser over a WebSocket.

The browser never touches the quantum state. It runs a 3D force layout whose forces are set by those expectations. A node that the state has assigned to a side is pulled toward that side. An edge that is likely to be cut goes slack. Nothing tells the graph to split in two; it splits because the correlations say so.

![The same graph with amber nodes on the left, cyan on the right and grey in between. The ratio reads 0.904.](../media/still-2-split.png)

*Step 97, just after the ratio crosses 0.90. Colour is the sign of each node's partition coordinate and glow is its size. A few nodes are still grey: the state is a superposition of several good cuts, and they disagree about those nodes.*

### The bug in the plan

The original design coloured each node by ⟨Z⟩, the expectation of its spin. That number turned out to be exactly zero for every node at every step. Swapping the two channels gives the same cut, the algorithm respects that symmetry, and so each node is equally likely to be on either side.

The information lives in the pairs: whether two nodes agree, not which side either is on. I replaced ⟨Z⟩ with the leading eigenvector of the correlation matrix ⟨Z<sub>i</sub>Z<sub>j</sub>⟩, scaled so that zero means no structure and one means a single definite cut. It recovers the picture the plan wanted and it is an honest one: nodes the state has not decided stay grey.

![Two clean groups, amber and cyan, with every link crossing a faint plane between them. Best cut sampled reads 15 of 15.](../media/still-3-cut.png)

*The end of the run. The scene now shows one sampled bitstring instead of expectations: the best cut among the eight most probable outcomes. It cuts 15 of the 18 links, which brute force confirms is the maximum. The state itself gives that outcome a probability of about 10%.*

### What it is built from

- A statevector simulator in under 80 lines of NumPy, checked against a closed-form result, a known optimum, and PennyLane.
- An optimizer written as a generator, so the same code feeds a live socket and a recorded file.
- A wire protocol whose documentation, TypeScript types and test fixtures are generated from one set of Python models.
- A React and three.js page with instanced nodes, per-edge line widths and a force layout, in 331 kB of gzipped JavaScript.
- A second optimizer that steers by sampled measurements, as hardware would, next to the exact one.
- 485 tests across the two halves.

### What it does not claim

The simulator stops at 16 nodes, because the state doubles with every node. The approximation ratio is checked against brute force, which is only possible at this size. The layout is a metaphor for the correlations, not a quantum quantity. The value of the project is in seeing what the algorithm's state looks like while it works, at a size where every number can be checked.
