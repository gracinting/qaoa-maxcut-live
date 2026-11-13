# A bug that every end-to-end check passes

A note on the smallest test in this repository, and why it is the one I would keep if I could keep only one.

## The symptom that is not there

A QAOA simulator has two unitaries, and each has an angle convention that is easy to get wrong by a factor of two or a sign. Here is what happens to the showcase run (the 12-node network, three layers, seed 29) when the simulator is broken in each of the three usual ways:

| Simulator | Ratio at step 0 | Ratio at step 200 | Final γ | Final β |
| --- | --- | --- | --- | --- |
| Correct | 0.6026 | 0.9054 | 0.395, 0.769, 0.927 | 0.531, 0.362, 0.185 |
| Mixer rotates by β instead of 2β | 0.6013 | 0.9054 | 0.396, 0.770, 0.927 | 1.061, 0.724, 0.370 |
| Cost phase has the wrong sign | 0.5974 | 0.9054 | 0.395, 0.769, 0.926 | −0.530, −0.362, −0.185 |
| Cost phase is missing its ½ | 0.6050 | 0.9054 | 0.198, 0.385, 0.464 | 0.531, 0.362, 0.185 |

All four reach 0.9054. The curve climbs, the graph on the page pulls itself into two groups, and the best cut sampled at the end is the true optimum. Nothing a person would look at is wrong.

The reason is that each mistake is a change of variables. Halving the mixer angle is the same circuit with β replaced by β/2, so the optimizer finds angles twice as large. Flipping the sign of the cost phase conjugates the whole state, and the optimizer finds the mirror image. An optimizer does not care what its parameters are called. It absorbs the error and reports a correct cost at wrong angles.

What is wrong is everything that depends on the angles meaning something: the parameter trails on the page, the axes of the cost landscape, any comparison with angles published in a paper, and any attempt to run the same angles on another simulator or on hardware.

## One edge, two qubits

The fix is a case small enough to solve on paper. Take a graph with one edge. The conventions used here are

```math
H_C = \frac{1 - Z_0 Z_1}{2}, \qquad
|\gamma, \beta\rangle = e^{-i\beta (X_0 + X_1)} \, e^{-i\gamma H_C} \, |{+}{+}\rangle
```

and the quantity wanted is ⟨*C*⟩ = ½ − ½⟨*Z*<sub>0</sub>*Z*<sub>1</sub>⟩. It is easiest to push the observable backwards through the circuit instead of pushing the state forwards.

**Through the mixer.** Conjugating *Z* by e<sup>−iβX</sup> rotates it toward *Y* by twice the angle:

```math
e^{i\beta X} Z \, e^{-i\beta X} = Z\cos 2\beta + Y\sin 2\beta
```

so *Z*<sub>0</sub>*Z*<sub>1</sub> becomes cos² 2β · *ZZ* + sin² 2β · *YY* + sin 2β cos 2β · (*ZY* + *YZ*).

**Through the cost layer.** Up to a phase, e<sup>−iγH<sub>C</sub></sup> is e<sup>iγZZ/2</sup>. It commutes with *ZZ* and *YY* and leaves them alone. It anticommutes with *ZY* and *YZ*, and turns each into itself times cos γ, minus sin γ times a single *X*:

```math
Z_0 Y_1 \;\to\; Z_0 Y_1 \cos\gamma - X_1 \sin\gamma
```

**In the starting state.** |++⟩ has ⟨*X*⟩ = 1 on each qubit and zero for every other term above. Two *X* terms survive, each with the coefficient −sin 2β cos 2β sin γ, so ⟨*Z*<sub>0</sub>*Z*<sub>1</sub>⟩ = −sin 4β sin γ and

```math
\langle C \rangle = \frac{1}{2} + \frac{1}{2} \sin 4\beta \, \sin\gamma
```

At γ = π/2 and β = π/8 this is exactly 1: one layer solves one edge with certainty.

## Where each factor of two lives

The formula is a list of the conventions.

- The **4** in sin 4β is two twos. One is the mixer rotating by 2β, because e<sup>−iβX</sup> is the gate most libraries call RX(2β). The other is the double-angle identity.
- The **1** in sin γ is a two that cancelled. The cost phase is e<sup>iγZZ/2</sup>, and the ½ comes from writing "this edge is cut" as (1 − *ZZ*)/2.
- The **+** sign is the sign of the phase.

So each mistake in the table changes the formula in its own way, and at the point where the correct simulator returns 1 they return three different wrong numbers:

| Simulator | ⟨*C*⟩ at γ = π/2, β = π/8 | Formula it obeys |
| --- | --- | --- |
| Correct | 1.0000 | ½ + ½ sin 4β sin γ |
| Mixer rotates by β | 0.8536 | ½ + ½ sin 2β sin γ |
| Cost phase has the wrong sign | 0.0000 | ½ − ½ sin 4β sin γ |
| Cost phase is missing its ½ | 0.5000 | ½ + ½ sin 4β sin 2γ |

The test in [`test_statevector.py`](../backend/tests/test_statevector.py) checks 25 points, none of them the optimum, to a tolerance of 10<sup>−10</sup>. Against the three broken simulators its largest error is 0.87, 1.00 and 0.87. A test that only asked "does the optimizer reach the best cut?" would pass all four.

## What the test is for

The project's contract has one line about this test: if it fails by a factor of two inside a sine, the simulator is wrong, not the test. That line exists because the tempting repair is the other one. The formula is one line, the simulator is eighty, and editing the formula until the test goes green takes ten seconds.

The single edge cannot catch everything. It is symmetric under swapping its two qubits, so it says nothing about bit order, and it has one edge, so it says nothing about weights. Those are covered by the second independent check, a PennyLane circuit built from different gates (CNOT, RZ(−γ*w*), CNOT for each edge and RX(2β) for each qubit) on a weighted six-node graph, compared over the full probability distribution so that a reversed bit order cannot hide inside a symmetric expectation.

The general lesson is about where to put a test. An optimizer downstream of a model hides errors in the model, because finding the best parameters under any parametrization is what an optimizer is for. The checks that count sit upstream of it, at fixed parameters, against a number worked out by other means.
