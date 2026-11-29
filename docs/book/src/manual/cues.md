# Cues in detail

- **Full** = replaces the whole state (moves, channels, graphs, macros,
  mappings). Any move absent from the cue is stopped.
- **Tracking** = merges into the live state — only touches what the cue
  records, restricted to its tracks and its scope categories. **A
  tracking cue never stops an unlisted move.**
- **Scope** — 8 independent categories: `moves`, `channels`, `positions`,
  `zones`, `global_graph`, `signal_graph`, `macros`, `osc_mappings`. A
  category left out of the scope is simply not touched by the recall —
  this is how light/video can run their own spatial cues independently
  (a positions-only cue never disturbs the formation graph).
- `pre_wait`: wait before execution, shown as a countdown on the cue.
  **Any new action cancels the pending timer** (GO/next/prev/recall/
  panic/stop) — a countdown never fires through a manual intervention.
- `follow`: automatic chaining to the next cue, N seconds after
  execution. If there is no next cue, a warning tells you at recall
  time — the follow silently does nothing otherwise.
- `timecode`: the cue fires when the TC arrives (fps 24/25/30).
  A TC-fired recall **skips the pre_wait** — the timecode *is* the wait.
- **Arm**: single click = arm; CUE GO fires the armed cue (or the next
  one if none is armed). **Firing the armed cue consumes the arm** —
  the next GO moves on, it does not re-fire the cue already current.

See [OSC show control](osc-show-control.md) for driving all of this
from a console, and the [SILLAGE](../use-cases/sillage-theatre.md) and
[TRAVERSE](../use-cases/traverse-multimedia.md) running sheets for
tracking cues and `pre_wait`/`follow` chaining in production.
