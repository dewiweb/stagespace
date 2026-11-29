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
- OSC: `/stagespace/pose/capture|snap|goto|morph|list` (see the [OSC show-control reference](osc-show-control.md)).
