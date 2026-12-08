# Creating a move

![Atelier — moves, templates and 3D canvas](../screenshots/02-atelier-example.png)

`+ Move` creates a slot — pick a **template** (left), assign **tracks**
(numbered grid), set the **params** and **fades** (slot fade in/out),
then `▶ PLAY · Move n`.

## The trajectory library

Clicking a slot's template name opens the **trajectory browser** — the
full catalogue (50+ shapes), not a flat dropdown:

- **Preview** — every card draws the actual trajectory, sampled offline
  (nothing plays): top + front projections side by side, so vertical
  motion never masquerades as a flat orbit
- **Search** — matches names, descriptions and **tags**: the perceptual
  quality of movement (`rotating`, `calm`, `chaotic`, `swaying`…)
  rather than the technical structure
- **Categories** — orbits, gestures, shaped, transitions, physics,
  layers, spline, reactive, smalley — filter chips with counts

The category says how the shape is *built*; the tags say how it *feels*
and what it's *for* — that's the difference between a gallery and a
library.

### Perceptual meters

Every card also reads what the audience will actually perceive — not
what the engine computes:

- **angular speed at the sweet spot** (°/s) — the cardinal parameter of
  motion perception: below ~2°/s movement is imperceptible (MAMA),
  beyond ~30°/s the spatial image blurs. The chip is colored by band.
  The same metric move reads differently at different sizes — a fast
  orbit close in is a slow orbit far out.
- **loom** — shown when something approaches the listener at meaningful
  speed (≥0.3 m/s). The loom is the only spatial gesture with a proven
  emotional signature: approach is systematically overestimated.
- **vection** — shown when the whole field co-rotates around the
  listener: powerful self-motion illusion, to be dosed.

## Drawing your own trajectory — the spline studio

Beyond the library, you can draw trajectories freehand directly in the
3D viewer. The workflow needs a **drawable node** in the move graph —
`DrawSpline` (raw control points), `EvaluateSpline` or a `VectorField`
in drawn mode. The *Spline Path* template already carries one; otherwise
drop a `DrawSpline` node into the graph first (the pencil stays disabled
until then, and its tooltip says exactly that).

Enter the studio with the **pencil** in the viewer tool palette. If the
move already has a spline, it is **auto-loaded** for editing — the common
case is refining the existing shape, not redrawing. The top bar gains a
node picker (several `DrawSpline` nodes), a reload button (discard local
edits), and **Done / Cancel**. The status bar shows a contextual hint
and the control-point count.

Three tools, in the palette:

- **freehand** — draw a stroke; it is smoothed and fitted into control
  points automatically
- **place** — click to append control points one by one
- **edit** — drag points, marquee-select several, right-click deletes,
  double-click inserts

Plus one-click **primitives** — circle, ellipse, lemniscate, line, arc —
generated in the plane of the active view (a circle drawn in Front view
is vertical), an internal undo, and a closed/open toggle.

Shapes are **born where the objects are**: control points are stored
relative to the origin of the move's tracks, so the same spline plays
wherever the formation sits. **Done** writes the points back into the
node (hot-swapped live if the move is playing); **Cancel** discards the
draft. Editing is undoable inside the studio (dedicated undo button).
