# Files & persistence

STAGESPACE has three persistence layers with different lifetimes — the
backend's live memory (canonical while the app runs), the `.hfg` show
file (portable, survives everything), and the browser's localStorage
(session continuity on this machine).

| What | Where | Lifetime |
|------|-------|----------|
| Full show (graphs, slots, cues, poses, score, OSC config, FX, mappings, setlist) | `.hfg` file — File menu (`Ctrl+S`/`Ctrl+O`) or `/stagespace/show/load <path>` | permanent, portable |
| Live canonical state — every connected window syncs to it | backend memory | until the app quits |
| Move slots | localStorage `stagespace-move-slots` — hydrated at boot, auto-saved on every edit (debounced while dragging) | survives restart without saving |
| Setlist order | localStorage `stagespace-move-setlist` | survives restart |
| Cue list | localStorage `stagespace-cuelist` — frontend-owned | survives restart |
| Global FX graph | localStorage `stagespace-global-graph-v4` | survives restart |
| OSC output/input config | localStorage `stagespace-osc-config` | survives restart |
| Graph library (named saved graphs) | localStorage `stagespace_graph_<name>` | survives restart |
| UI & viewer preferences (legend, snap, orientation…) | localStorage `stagespace.*` | survives restart |
| **Score, poses, OSC-IN mappings, spatial FX** | `.hfg` / backend **only** — no localStorage mirror | **lost on quit if not saved** |
| Holophonix project | `.hol` (import — source of truth for tracks) | external |

## The asymmetry that matters

Slots, cue list, setlist, graphs and OSC config survive a restart even
if you never save — they are rehydrated from localStorage at boot.
**The score, poses, OSC-IN mappings and spatial FX do not**: they live
in the backend's memory and are written into the `.hfg` envelope only
when you save. If you built a score or captured poses you care about,
save the show file — quitting without `Ctrl+S` loses them.

Loading a `.hfg` replaces the current state everywhere: backend memory,
all connected windows, and the localStorage mirrors are rewritten in the
same movement — there is never a split-brain between the file and the
session.

Graph editing auto-saves continuously into the slot being edited (which
lands in the slots mirror) — but that is still localStorage, not the
show file. The `.hfg` is written only when you save.
