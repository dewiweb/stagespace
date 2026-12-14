# OSC show-control reference (`/stagespace/*`)

Incoming port = `oscInPort` (default 8001). Reserved prefix — intercepted
before your user mappings.

| Message | Effect |
|---------|-------|
| `/stagespace/go` | setlist GO (= Enter) |
| `/stagespace/cue/next` · `/prev` | next / previous cue |
| `/stagespace/cue/recall <n> [fade]` | cue by number/name or index; optional `fade` |
| `/stagespace/slot <n>` · `/slot/stop <n>` · `/solo <n>` | busking: play / stop / solo slot `#n` |
| `/stagespace/unsolo` | restore slots stopped by the last solo |
| `/stagespace/park <i>` · `/unpark <i>` | object index *i* (0-based) out of recalls |
| `/stagespace/position <i> <x> <y> <z>` | manual position of object *i* (operator takeover) |
| `/stagespace/position/clear <i>` · `/position/clearall` | removes the manual position |
| `/stagespace/trackpos <t> <x> <y> <z>` | origin position of track *t* (where panic returns it) |
| `/stagespace/pose/capture <name> [track…]` | capture live positions into a named pose (all known tracks if none passed) |
| `/stagespace/pose/snap <name>` | instant pose recall (manual positions, partial — untouched tracks don't move) |
| `/stagespace/pose/goto <name> [dur]` | animated ramp to the pose (default 2 s, holds the target at the end) |
| `/stagespace/pose/morph <from> <to> [dur]` | animated morph pose A → pose B |
| `/stagespace/pose/list` | dump poses → `/stagespace/pose/state <name> <ntracks>` per pose (backend-direct) |
| `/stagespace/macro <name> <v>` | merge macro: speed, scale, shift_x/y/z, yaw/pitch/roll, radius_scale, height_offset |
| `/stagespace/cue/arm <n>` · `/cue/go` | arm a cue without firing it · fire the armed one (console model) |
| `/stagespace/cue/disarm` | un-arm the armed cue — explicit inverse (beware: `/disarm` alone is the OSC-output dry-run, a different beast) |
| `/stagespace/release <obj>` | unified release — whatever the object's state commands (manual/hold→clear, park→unpark, attention stasis→lift) |
| `/stagespace/clear` | whole-programmer clear — positions + held zones/modulations/channels + attention stasis. Parked objects always survive |
| `/stagespace/cmd <line>` | command-console passthrough — the line is dispatched by the console's own grammar (`trk 1+3 park`, `store myscene`, `zone sphere release`…). Full coverage, present and future. The echo is not returned (fire-and-forget) but appears in the console line if visible; machine commands never enter the operator's ↑ history |
| `/stagespace/positions` | dump emitted positions → `/stagespace/pos/state <obj> <x> <y> <z>` (backend-direct) |
| `/stagespace/view <s>` | switch the operator surface: `atelier` · `jeu` · `score` · `conduite` |
| `/stagespace/show/load <path>` | load a `.hfg` — **path local to the STAGESPACE machine** (alias `/stagespace/load`) |
| `/stagespace/timecode/chase <0\|1>` · `/timecode/fps <n>` | chase on/off · fps of the string format (24/25/30, default 25) |
| `/stagespace/score/chase <0\|1>` | score transport chases incoming timecode (locate/rebase/auto-start) |
| `/stagespace/spatial` `attention` `throw` `gesture` `soundcheck` `rehearsal` | spatial & rehearsal actions |
| `/stagespace/arm` · `/disarm` | OSC output / **dry-run** |
| `/stagespace/status` | re-send current/next cue to the requester |
| `/stagespace/timecode <s \| "HH:MM:SS:FF">` | timecode → chase |
| `/stagespace/panic` · `/stop` | blackout / stop all |

**Feedback**: `ack` on accepted command; `nack <reason>` on rejection;
`cue/current` + `cue/next` on every change and on `status`. The 4 most
recent controllers receive feedback.

## Keyboard shortcuts

`Space` play/stop selected slot · `Enter` setlist GO · `Shift+Enter`
recall next cue · `Backspace` previous cue · `Esc` **panic** ·
`Ctrl+S`/`Ctrl+O`/`Ctrl+N` save / load / new show (fire even while
typing, blocked while a modal is open) ·
`Ctrl+Z`/`Y` undo/redo · `Ctrl+K` quick-add node · `Ctrl+C/X/V/D` node clipboard ·
`Ctrl+C`/`Ctrl+V` copy/paste the **position** of the selected object · `?` cheatsheet
