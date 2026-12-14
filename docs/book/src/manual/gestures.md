# Spatial gestures & live expression

Direct expression commands — usable from the console or busking:

| Message | Effect |
|---------|-------|
| `/stagespace/throw <obj> <vx> <vy> <vz>` | throws object *obj* with a velocity in m/s — ballistic, damped (~2/s): it drifts and **settles where the damping leaves it**, as a manual position (clearable like any other) |
| `/stagespace/spatial <k>` | global spatial compressor: `k<1` tightens the field, `k>1` expands it — live gesture |
| `/stagespace/attention <obj>` | freezes all other objects — a single one moves (*change blindness*); `/attention/clear` releases |
| `/stagespace/gesture <name> [strength]` | composed gesture in one command: `explode` · `converge` · `orbit` · `front` — velocity computed per object |
| `/stagespace/soundcheck [start\|stop\|next\|prev]` | cyclic per-track probe — walks a ping through each track (spatial identification); default `start` |
| `/stagespace/rehearsal <action>` | Score recorder — alias `/stagespace/record` (see below) |

![Explode gesture](../screenshots/16-gesture-explode.png) ![Attention stasis](../screenshots/17-attention.png)

**Score recorder** (`/stagespace/rehearsal <action>`, or the ⏺ button
in the Score transport) — busking capture:

- `record` — starts capturing the live actions (slots, cues, gestures,
  positions, macros) as timestamped references
- `stop` — closes the take and **materializes it as clips/curves of the
  Score timeline** (appended at the end of the partition, editable —
  saved in the `.hfg`); outside a recording, `stop` stops the score
- `play` — plays the partition (Score transport)
- `clear` — empties the partition

**Pos-tape** (*Show menu → Position tape* — UI-only, no OSC command) —
raw position stream for a remote rehearsal or a renderer-side bounce:
`record` captures the positions actually emitted @30 Hz, `play back`
replays the tape at real pace (injected into the merge), `export JSON`
writes a `.sstape.json`, `import & play` replays a tape file. The toggle
entry shows ● REC while rolling — and the Jeu bar carries a global REC
indicator whenever either recorder is running.
