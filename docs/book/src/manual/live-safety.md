# Live safety

- **Panic (Esc / PANIC)**: stops all moves + sends back origin positions.
- **Dry-run / ARM**: everything runs, nothing goes out to the renderer —
  the `LIVE`/`DRY-RUN` indicator is **always visible** in the StatusBar.

![DRY-RUN — topbar chip + status](../screenshots/18-dryrun.png)
- **BACKEND ✕**: a backend command failed silently — the engine is
  probably unresponsive. Returns to green on the first successful IPC.
- **Stream health chips** (StatusBar, permanent — a silently dead stream
  is a frozen follow-me without alert): **PSN ●/✕** while tracking is
  enabled (age of the last tracker frame, 2 s threshold), **OSC ●** while
  a show-control console is actively talking (last command < 10 s), and
  **TC ●/✕** once any timecode has been received — `TC ●` locked means
  the incoming timecode stream is live (fresh under 1 s), `TC ✕` pulsing
  means it stopped. The TC lock measures the *continuous stream*,
  deliberately distinct from the OSC chip which stamps any punctual
  command.
- **Confidence view** (LiveDrawer, scope `Conf`): the per-object readout
  of the control model — *why is this object where it is*. Each row
  shows the track, **what drives it** (park / psn / hold / freeze /
  manual / move / track, in the palette used everywhere), **since when**
  (the control source re-arms its clock on every transition), and for
  PSN-driven objects **the tracker freshness** — the age of the last
  frame of *that* tracker, not just the global stream. A stalled tracker
  reads orange past 1 s, red past 2 s: the object is holding a ghost
  position, and it shows before it bites.

- **Park**: a hand-held object escapes recalls — **PARKED** chip
  (StatusBar + conduite). `park` survives panic by design.
- **Confirmations**: every destructive action (delete slot/template,
  clear-all zones/modulations/channels, per-item remove) goes through a
  confirmation box — no more single-click deletes.

![Delete confirmation](../screenshots/09-confirm-delete.png)

- **Recall guards**: during a recall, slot/cue commands are rejected
  (`nack busy`) rather than interleaved — never an orphaned movement.
