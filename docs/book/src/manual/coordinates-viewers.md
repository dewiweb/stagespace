# Coordinates & viewers

- **Coordinate convention**: the origin is the **sweet spot** in the
  audience; **+y** points in the direction of the audience's gaze toward
  the scene (upstage — the stage front is therefore at −y); **x** is the
  lateral axis, **z** is height (up). Units are meters.
![Coordinate system — origin at the sweet spot, +y upstage, x lateral, z up](../diagrams/coordinate-system.svg)

- **Viewer orientation** (Settings → *Show* → *Visualiseurs*): top and
  side views can put **+Y at the top of the screen** (`upstage-up`,
  default) or **−Y** (`downstage-up`) — the 3D viewer and the radar always
  stay consistent with each other.
- **View menu toggles**: **Trajectories** — sampled move paths in the 3D
  viewers (off = clean scene, no backend sampling) · **Idle tracks** —
  objects without a playing move stay visible (manual positions solid,
  origins as ghosts) — needed to compose poses when nothing plays.
- **Visualiseurs** settings: *Focus* dims objects outside the edited move
  (instead of hiding them) · *Fantômes* shows resting objects at their
  origin and the selected pose's targets as ghosts.
