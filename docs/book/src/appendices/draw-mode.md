# B. Draw mode — drawing a trajectory

1. Add a drawable node to the edited graph (`DrawSpline`,
   `EvaluateSpline` or `VectorField` in `drawn` mode) — Expert palette or
   spline preset.
2. The canvas 3D's **Draw** button activates — click it: the canvas
   enters drawing input (Manipulate/Assign are excluded).
3. Draw with the mouse — captured points fill `DrawSpline.params.points`.
4. Wire `DrawSpline → EvaluateSpline → Output` if not already done.
5. **Exit Draw** (dedicated button or `Esc`) leaves the mode.
6. The drawn ghost trajectory disappears on exit — what you see next is
   the move's real trajectory.
