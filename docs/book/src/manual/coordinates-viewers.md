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

## Direct manipulation — the interaction grammar

There are no modes: what a gesture means depends on **what you touch**,
never on an armed state. Camera and content share nothing.

### Camera

| Gesture | Action |
|---|---|
| drag on empty space | orbit |
| ctrl+drag on empty space | pan |
| mouse wheel | zoom |

### Objects

| Gesture | Action |
|---|---|
| tap an object | select it (exclusive) |
| shift+tap | accumulate selection |
| tap empty space | deselect all |
| drag an object | move it — the object becomes a **manual override** and freezes there |
| ctrl+tap an object | release the manual override — the object **glides back** to its stream over ~1 s instead of snapping |
| shift+drag on empty space | marquee — selects every object inside the rectangle, in union with the current selection |

Drag a parked/frozen/tracker-driven object and nothing happens — but the
viewer tells you why: what is impossible is always said, never silently
inert.

### The multi-selection centroid

As soon as the marquee (or shift+tap accumulation) holds **two or more
objects**, a small **cyan octahedron** appears at their barycenter — the
selection's handle, visible only while the selection lives:

- **drag the body** — rigid translation of the whole constellation
  (relative positions preserved, every member becomes a manual override)

### The multi-selection menu

Right-click a member of the selection (two or more objects) and the menu
speaks for the **group** instead of the single object — same in the 3D
viewer and the Jeu radar (members show a dashed ring there):

| Entry | Action |
|---|---|
| **Capture pose — N tracks** | capture the live positions of the selection into a new pose, auto-named `capture-N` — rename it later in the pose inspector, at leisure |
| **Set origins here — N tracks** | the current positions become the track origins in one pass (where panic and revert return them). Members with no live position yet are skipped, never invented — the toast reports the count |
| **Park / Unpark — N objects** | freeze or release the whole selection |
| **Release — N objects** | clear every override in the group — manual/held positions cleared, parked members unparked, attention lifted. Disabled when nothing is overridden |

Right-clicking an object outside the selection keeps the familiar
single-object menu.

### Formations — a move as a manipulable body

Tap an object driven by a move — or tap the **trajectory line** itself —
and the move's formation is *designated*: an **orange octahedron** handle
appears at the formation's barycenter, tracking it even while the move
plays. The handle edits the move's transform (it writes the move macros,
not manual overrides — the formation stays alive).

### The faceted handle — one instrument, three verbs

Both octahedra (cyan for the selection, orange for the formation) carry
the same three facets. Everything is measured **around the pivot you
hold**:

| Facet | Gesture | Verb |
|---|---|---|
| **body** (octahedron) | drag | translation — camera-facing plane |
| **ring** (white circle) | drag circularly around it | rotation — grab at 3 o'clock, lead to 6 o'clock = 90° |
| **end knobs** (white dots) | drag outward / inward | scale — pull away to expand, push in to shrink |

Rotation is yaw around the vertical axis through the centroid; scale is
uniform around the centroid. Finer control (pitch, roll, per-axis scale,
numeric entry) lives in the Inspector's transform panels.

### Zones

Zones share the objects' grammar: **drag a zone's surface to move it**.
Resize and rotation are numeric (Zone inspector).

### The Jeu surface — press-and-hold

In the Jeu (live) surface, objects are usually in motion and grabbing
one by accident is costly: the drag **arms only after a ~300 ms press**.
A fast accidental touch-and-drag does nothing at all — no displacement,
no selection. The object tints as soon as you press, so an accidental
grab is visible before it has any consequence. Everywhere else the drag
is immediate.
