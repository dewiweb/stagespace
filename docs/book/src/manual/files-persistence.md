# Files & persistence

| What | Where |
|------|-----|
| Full show (graphs, slots, cues, poses, score, OSC, FX) | `.hfg` file — File menu save/load (`Ctrl+S`/`Ctrl+O`) or `/stagespace/show/load <path>` |
| Holophonix project | `.hol` (import — source of truth for tracks) |
| Graph auto-save while editing | on every structural change |
| Slots | localStorage (persisted between sessions) |
| UI & viewer preferences (legend, collapsed, orientation…) | localStorage `stagespace.*` |
