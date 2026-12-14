# Poses — position presets

A **pose** is a named snapshot of track positions (backend-owned,
saved in the `.hfg`). Poses are busking material: instant or animated
recall, partial by nature — tracks outside the pose don't move.

![Pose-pads wall — tap = snap, hold = goto, capture in the header](../screenshots/19-pose-pads.png)

- **Capture**: type a name in the left-column **POSES** tab (`● cap`) or
  hit **+ capture** in the pad wall header — the capture modal embeds a
  track picker (all checked = capture every known position, including
  tracks added later). Captured positions are the live ones: manual,
  move holds, or moving objects.
![Poses tab — capture row, per-pose snap/goto/morph](../screenshots/20-poses-left-tab.png) ![Capture modal — name + track picker](../screenshots/21-pose-capture.png)

- **Recall** per pose row (Poses panel): **snap** = instant (manual
  positions) · **goto** = animated ramp, duration and easing chosen in
  the panel header · **A→B morph** = pick a source pose `A`, then morph
  it into any other pose (objects absent from the source start from
  their live positions).
- **Pose-pads wall** (center, **Poses** tab — console-light palette
  spirit): **tap** = snap · **hold ≥350 ms** = goto with the wall's
  duration · **name strip** = ghost preview (targets shown as dotted
  circles in the 3D and radar viewers — requires the *Fantômes* viewer
  setting, on by default).
- **Easings** for goto/morph: 8 curves selectable in the pad wall header
  and the Poses panel — `smooth` (default, zero velocity at both ends),
  `linear`, `ease_in`, `ease_out`, `ease_in_out`, `expo_in`, `expo_out`,
  `overshoot` (elastic arrival — overshoots the target).
- A pad/row warns `patched/total ⚠` when some of the pose's tracks are no
  longer patched — those are skipped at recall.
- Composing poses with nothing playing: enable **Idle tracks** in the
  *View* menu — objects without a move stay visible (ghosted at their
  origin) so you can drag them into place before capturing.

## Entity maintenance — update, duplicate, delete

Each pose row carries three maintenance verbs next to the recall verbs
(line 2 of the row):

- **upd** — re-captures the live positions into the pose, atomically.
  Member tracks only: membership never changes (adding or removing a
  track is editing — use the inspector). Merge-keep semantics: a member
  whose live position is unknown (never emitted, no origin, unpatched)
  **keeps its stored value** — nothing is silently lost, and the toast
  reports the truthful counts (`3 refreshed — 1 kept`).
- **dup** — copies the pose as `<name> copy` (numbered suffix on
  collision). Also available on `origins`: duplicating it freezes the
  current rest positions into a normal, editable pose.
- **×** — delete. The entity verbs stay dimmed-but-visible at rest
  (hover raises them) — maintenance is discoverable without hunting.

Fine-grained editing (per-track values, membership) lives in the pose
inspector — click the pose name to open it.

## The system pose `origins`

The track **rest positions** (trackpos — imported with the `.hol` or set
via `/stagespace/trackpos`) are exposed as a built-in pose named
`origins`, pinned at the top of the poses list with a `⌂` marker. It is
**live, never a snapshot**: it always reflects the current rest
positions, so editing a trackpos is immediately reflected at the next
recall. It appears only when at least one track has a defined origin.

- Full recall citizen: **snap**/**goto**/**morph** target or source —
  `morph origins → X` is the spatial curtain-raiser, `goto origins` is
  the animated way home (where panic is the brutal instant one).
- Read-only by design: it cannot be captured over, renamed or deleted —
  a frozen copy of the origins would go stale by construction. Capture
  under the reserved name is refused.
- OSC-addressable like any pose: `/stagespace/pose/goto origins 4`.

- OSC: `/stagespace/pose/capture|snap|goto|morph|list` (see the [OSC show-control reference](osc-show-control.md)).
