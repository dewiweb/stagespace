# "Continuous" move semantics

Two flags per move/slot (**Playback** scope of the live drawer, or
Playback section of the atelier Inspector):

- **`End: hold`** — at the end of a one-shot (or on operator stop), the
  last positions become manual positions: the object **stays where the
  move left it** (`revert` by default = return to base position). A hold
  move never runs the fade-out contraction; panic bypasses end_mode
  unconditionally.
- **`Anchor`** — where the trajectory starts from, four modes:
  - `origin` (default) — the move's own origin, as authored;
  - `current` — at launch, each object captures its current position as
    anchor (`delta = captured − traj(0)`): the move starts **from where
    the object is**, no jump — move→move chaining, release/peg-out style;
  - `follow` — the move's origin **continuously follows** a target track
    (track number field), re-read every frame — the orbit stays centered
    on a moving object (spatial follow-me);
  - `pose` — starts where a named pose places the objects (pose picker;
    objects absent from the pose fall back to their live position).

Combined, `hold` freezes the object at the arrival point and `current` (or
`pose`) starts the next move from that point — "continuous" conduite
without teleportations.

![Chaining moves — end:hold freezes at f(T), anchor:current continues without jump](../diagrams/hold-anchor-chaining.svg)

## Held is a memory, not a pin

A position written by `End: hold` is an **ephemeral memory**, not a
pinned position: when a new move starts on the same track, the hold is
consumed and the move takes over — otherwise the held position would win
the post-process priority (manual > move) and nail the object in place
for the whole move. In contrast, a manual position **you** placed (3D
drag, `/stagespace/position`) is operator intent: it is never consumed
and wins over any move until you clear it
(`/stagespace/position/clear`).

This is what makes chaining safe to improvise: hold-freeze an object,
then hand it to the next move whenever you want — it will pick up from
the frozen point (with `anchor: current`) instead of staying nailed
there.
