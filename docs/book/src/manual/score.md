# The Score — the show as a timeline

Beyond the console conduite (§3.A) and busking (§3.B), the Score is the
**third way of working**: the show as a written timeline. A multitrack
sequencer where moves, cues, gestures, poses and automation are placed
in time — and **executed by the backend** at the 60 Hz merge tick. The
webview is only a view: the clock truth lives in the runtime, exactly
like the audio sequencer it is modelled on.

```
clips fire → same commands the operator/OSC would send → merge → OSC out
```

The score is *another controller*, not a parallel runtime — a clip
boundary emits `activate_move`, `cue/recall`, `park`… through the same
paths as your finger or the console. Conduite remains the manual
override when the show deviates; the score is the written plan.

![Score surface — dopesheet editor, lane headers, transport](../screenshots/22-score.png)

## Lanes — the objects, plus five global lanes

**Lanes ARE the objects** — one per patched `track_id`, derived from
the configuration (not stored entities: the document only keeps their
overrides — mute, mode). Above them, five pinned global lanes:

| Lane | Holds |
|---|---|
| **CONDUCTOR** | state barriers (cue recalls, stopAll, panic) + gesture/control events: `gesture`, `throw`, `park`/`unpark`, `attention`, `manualClear`, soundcheck, solo/unsolo, surface switching, cue arm/GO |
| **OSC** | arbitrary **OSC-out messages** fired at timestamps — drive the light desk, video, any external system, to an explicit `host:port` or the show's OSC output |
| **GLOBALFX** | automation curves of the merge macros (speed, scale, shift, rotation, radius, height) — whole-scene continuous writing |
| **SPATIALFX** | spatial FX structure clips (zones, channel-modulation rules, post-process graphs) + scalar curves rewriting their definitions |
| **MODULATION** | named-value curves (`/score/energy`…) read by the `SignalOsc` nodes of any modulation graph — the score acts as a modulation source |

- **Lane modes**: `exclusive` (last-wins, console model — default) or
  `stacked` (overlapping clips play together, their outputs compose in
  the merge — the overlap is an intention, video-editor style).
- **Mute** per lane — muted lanes are skipped at resolution.
- **Ghost lanes**: a lane whose track is no longer patched shows ⚠ —
  its clips are silent.

## Clips — living references, not snapshots

A clip **points at the living entity** — edit the move in the Atelier
and every clip referencing it replays the current version. Nothing is
snapshot (except flattened material, explicitly — see *Editing* below).

| Clip | Fires |
|---|---|
| `slot` | a move spawn — stop at the clip end, or **open clip** (no duration: plays until the next stop/panic) |
| `cue` | the recall of a cuelist cue |
| `stopAll` · `panic` | state barriers |
| `positions` | materialized positions (flattened cue material) |
| `postGraph` · `modGraph` | global FX / modulation graph states |
| `zones` · `chanMods` | spatial FX tables, installed clear+set like a recall |
| gesture/control events | `gesture` `throw` `park` `unpark` `attention` `manualClear` `soundcheck` `solo` `view` `cueArm` `cueGo` |
| `osc` | an arbitrary OSC message (address + typed args mini-language) |
| `pose` | pose recall — `snap` instant, `goto`/`morph` animated ramps |

Adding clips: **drag a move or a cue from the library** (left column)
onto the timeline, or use the lane's `+` / right-click on empty space —
the picker is filtered per lane.

### Coverage and linked copies

A clip carries its **coverage** (`trackIds` — the objects it drives)
and renders as a **linked copy on every covered lane**: one single clip
entity — editing one rendering (move, fades, curves) edits them all.

- **Following** (default): no frozen coverage — reassignment in the
  Atelier propagates to the score automatically.
- **Frozen** (toggle ⇄ in the clip panel): an explicit coverage —
  filtering objects out, or extending the move beyond its assignment.
- **Duplicating** a clip makes an independent copy whose coverage can
  diverge; **detaching** (`Détacher T<n>`) splits the coverage; **make
  unique** clones the underlying entity when several clips share it
  (`lié ×N` badge).

### Clip articulation

- **Fades** — triangular handles at the clip edges, DAW-style;
  `undefined` = inherits the slot's fades. Fade-out plays **in tail**
  after the clip boundary. Overlapping fades of consecutive clips are
  real crossfades.
- **Repeat** — the clip re-fires every `repeatEveryMs` inside its
  window: tiled re-articulated copies of the move (each copy a fresh
  spawn — distinct from the move's internal loop). Extending the clip
  adds copies.
- **Natural end boundary** — a oneshot clip longer than its move's
  natural duration (graph duration ÷ speed) shows a darkened zone
  beyond the point where the move dies by itself.
- **Orphan clips** — a clip whose slot/cue was deleted is flagged in
  editing (hatched/red border), not just at play time.

## Automation — curves at three scopes

Continuous writing, keyframe-based (`linear` · `step` · `smooth`
interpolation per segment):

| Scope | Time base | Targets |
|---|---|---|
| **Clip curves** | relative to the clip start | per-move macros of the spawned worker (`speed`, `scale`, `yaw/pitch/roll`, `shift_*`) — clip-envelope model, Live-style |
| **Lane curves** | absolute score time | GLOBALFX merge macros · SPATIALFX scalars (`ksmooth`, zone/rule fields) · object lanes (`depth`, spatial channels, positions `pos.x/y/z`) |
| **MODULATION curves** | absolute score time | free-named values (`/score/energy`…) injected like a controller — read by `SignalOsc` nodes in any modulation graph |

Nothing selected in the upper zone shows the **dopesheet**: every
curve of the score as one row per parameter — drag keyframes ◆
horizontally (retime) or vertically (value). Clicking a row opens the
curve editor for that context.

**The operator stays sovereign**: parked or manually-positioned objects
win over what the score writes — automation never fights a hand.

## Editing curves — the curve editor

Click empty space to place a keyframe, drag points to move them,
right-click to delete. The full grammar, modeless — what the gesture
does depends on what you touch:

- **Click a point** selects it (shift-click accumulates) — selection
  reveals the interpolation picker: **lin / step / smth / bez** per
  keyframe.
- **Shift+drag on empty space** marquee-selects a rectangle of points;
  dragging any selected point moves the whole group together.
- **bezier** gives the keyframe tangent handles (auto-created smooth,
  third-of-span horizontal). Drag a handle to shape the curve — the
  opposite handle pivots to stay collinear at its own length, the
  classic smooth-tangent behavior. The curve is evaluated as a true
  cubic bezier in time×value space — the editor renders exactly what
  the backend will play, down to the same clamping.
- **snap** toggles the 50 ms grid; **copier/coller** copies the whole
  curve onto any other curve (values clamped to the target parameter's
  range — copying a speed profile onto a scale curve stays sane);
  **undo** steps back through the edits of that curve.
- **hold / rel** (lane curves only) — the end mode. `hold` (default)
  rewrites the final value every tick forever: the curve pilots the
  parameter for life, overriding any operator takeover within 50 ms.
  `rel` (release) silences the curve past its last keyframe: the
  parameter is released to live control — the last written value
  persists until something else writes it. Release is not a snap back
  (a snap is a jump — the enemy live); it is the console release,
  for curves. Clip curves don't need it: a dead clip evaluates nothing.

## Clip editing — the full verbs

Beyond drag/resize (and `S` to split at the cursor, duplicated from the
toolbar), the timeline carries the standard editing grammar:

- **Ctrl+C / Ctrl+V** — copy/paste clips. Paste lands at the cursor:
  the first copied clip goes there, the others keep their relative
  offsets. Copies are deep — reference, fades, curves — and fully
  independent (like duplicate, not aliases).
- **Shift+click** accumulates a multi-selection (white ring on every
  member; the last clicked stays the "primary" the params panel edits).
  Dragging any member moves the whole group by the same delta; Ctrl+C
  copies the group; Delete removes it.
- **ripple** (toolbar toggle, DAW-style) — while active, moving a clip
  shifts every clip starting at its original position or later by the
  same delta: no hole opens, no overlap is created. Move-only in v1 —
  resize and group drags don't ripple yet.

## Recording — the sequencer listens too

![The recorder round-trip — improvisation becomes editable score](../diagrams/recorder-roundtrip.svg)

`record` (the ⏺ button in the Score transport, or
`/stagespace/rehearsal`) captures live busking —
slot plays, GOs, solos, gestures, drags, macros — as timestamped typed
references. The capture seam is the operator action layer: every slot
play/stop counts, whether it comes from a mouse pad, the Jeu transport,
Space, the atelier tables, OSC or the command console. Two honest
exclusions: system-triggered plays (score playback, cue recalls) are
not operator gestures and never enter the take — the score cannot
re-record itself in overdub; and preview slots produce no output, so
nothing is captured for a move that never sounded.

**Recording is a transport state — the tape-machine model.** There is
no record mode or placement toggle: the take is a punch-in at the
cursor. If the transport was stopped, `record` starts it rolling from
the cursor position — you hear the existing content while you play,
which is the musical context; if it was already playing, nothing
changes but the capture. The rolling cursor *is* the take clock (no
separate counter), the timeline canvas grows ahead of it, and the
transport survives the end of the content for as long as the take
rolls. `stop` is unambiguous: it materializes the take at the punch-in
point **and** halts the transport. "Appending at the end" is no longer
a mode — it is simply a cursor parked at the end before you hit record
(limitation: seeking or a loop wrap mid-take misaligns the visual
feedback — the capture itself stays correct). On `stop`, the take is
**materialized as clips and curves** at the punch-in point:

- paired slot play/stop become bounded clips; cues, panics, stop-alls
  close open clips;
- **dragged positions become editable `pos.x/y/z` keyframed curves** —
  not frozen clips: your hand movement becomes a trajectory you can
  retime and reshape;
- macros become GLOBALFX curves, spatial compression a SPATIALFX curve;
- anything not convertible is reported in `skipped` — never silently
  lost.

Recording while playing works (overdub): new clips join the playback
through hot-swap.

## Editing the arrangement

- **Flatten a cue clip** ("bounce to tracks") — explode the cue's
  snapshot into ordinary timeline primitives: moves become bank slots +
  following clips, macros become keyframes. The original cue stays
  intact in the cuelist; non-flattenable content is honestly reported.
- **Snapshot at cursor** (`+ cue`) — the inverse: evaluate the whole
  arrangement state at time *t* and capture it as a cuelist cue —
  respecting lane mutes, exclusive/stacked modes, live coverage.
- **Preflight** (`✓ check` in the transport) — dry resolution of the
  whole partition before the show: dead references, empty partition,
  invalid loops are errors; mute coverage or untriggerable clips are
  warnings. Nothing is executed.

## Transport

- **Scrub** — drag the ruler, *including while playing* (the backend
  transport re-bases in flight).
- **Loop region** — draggable edges and body on the ruler, `I`/`O` set
  bounds at cursor, `L` toggles. Hard-wrap of the whole partition —
  distinct from clip repeat.
- **Markers** — named structural cues (sections): `M` drops at cursor,
  drag to move, right-click to rename/delete, `,`/`.` navigate.
- **Snap** — free to 1 s grid, feeds every drag.
- **Follow** — playhead auto-scroll (page-flip re-anchoring).
- **Keyboard** — `Home`/`End` partition bounds · `←`/`→` nudge at snap
  step (`Shift` ×10) · `S` split selected clip · `Delete` remove.
- **TC chase** — the score clock can be driven by incoming timecode
  (`/stagespace/score/chase`): the partition becomes the SMPTE-synced
  master plan of the show. Drift correction is two-stage (S4): small
  drift (80 ms – 2 s) is absorbed by **varispeed** — the transport
  clock slews up to ±15 % proportional to the error and converges in
  about a second, so the cursor never jumps, no event is ever skipped
  or re-fired, and no playing move is killed by routine network
  jitter. Only a genuine locate (> 2 s) triggers the hard scrub that
  cuts and respawns score moves.
- **Timecode out** — with *Media sync* enabled (Settings → Network),
  the transport continuously emits `{prefix}/tc <seconds> <HH:MM:SS:FF>`
  to the light/video desk while playing (transport tick, ≤50 ms —
  consumers should interpolate). Silence when the transport stops:
  a chaser follows the partition, not a free-running clock. The frame
  rate of the SMPTE string is the TC fps setting (24/25/30, default 25).

Edits during playback are safe: slot playback parameters freeze
read-only while the transport runs, with an amber "applies at next
play" indicator when the underlying slot changed — the running
resolution is never corrupted mid-flight.

## Cursors — reading the same partition several times (poly-temporel)

One partition, several simultaneous readers. `+ curseur` in the
transport adds a cursor: a cyan playhead that crosses the *same*
material at its own speed — the spatial canon. Editing the partition
rewrites every reading at once, which is exactly the point.

- **Temporal canon** — a cursor at 2× plays the same moves twice as
  fast (classical augmentation); at 1× it is a phase-shifted unison
  copy. Two cursors at 1.00×/1.01× create a long phase beating — the
  material recombines continuously without ever repeating.
- **Entry** — a new cursor always enters at the top of the partition
  (position 0), even mid-play: the voice joins the canon from the
  beginning, without interrupting anyone.
- **Rate** — editable per cursor in its transport chip, applied
  *continuously* (varispeed re-anchoring): no move is ever killed by
  a rate change, nothing jumps.
- **Removal** — a removed cursor's moves fade out with their declared
  fades; every other reading plays on undisturbed.
- **Independence** — lane exclusivity applies *per cursor*: the fast
  cursor never cuts the slow layer's moves, they coexist in the merge.
  Absolute lanes (globalfx/modulation/spatialfx automation) belong to
  the master cursor alone — additional cursors only fire clips.
- **Seek** — the ruler scrub moves the master only; per-cursor seek
  exists in the engine (`score_cursor_seek`) and never disturbs the
  other readers.

Cursors are part of the composition: the arrangement (ids + rates)
is stored in the show file and restored on load — a saved canon comes
back exactly as written. Positions are never persisted (they are
transport state): restored cursors enter at the top of the partition,
as they did when first added. Reloading the same show mid-play does
not cut anything — cursors that survive the reload keep their thread
and position, only their rate is re-anchored if it changed.
