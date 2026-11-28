# OSC API reference

Complete reference of the `/stagespace/*` OSC namespace — everything a
console, Companion, QLab or a custom controller can send to or receive
from STAGESPACE.

## Transport & conventions

- **Transport**: UDP datagrams, one OSC message per datagram, to the
  **OSC-in port** (default **8001**, configurable in Settings or
  *Edit → Preferences*).
- All addresses below start with the reserved prefix `/stagespace/`.
  They are intercepted **before** the user OSC-IN mappings — they never
  reach mappings or the `last_by_address` monitor.
- **Type coercion** — everywhere an argument is documented as *num*,
  the parser accepts OSC int32, int64, float32, float64 **and** numeric
  strings (consoles that only send strings or only floats both work).
  Booleans accept `1/0`, non-zero floats, and the strings
  `1/on/true` · `0/off/false`.
- Every accepted command is answered with `/stagespace/ack`;
  rejections get `/stagespace/nack` — see *Feedback* below.

## Index namespaces — read this first

STAGESPACE has **two distinct object index spaces**; mixing them up is
the classic off-by-one integration bug:

| Namespace | What it is | Commands using it |
|-----------|-----------|-------------------|
| **obj_index** — *0-based* | position in the `osc_ids` mapping list | `position`, `position/clear`, `park`, `unpark`, `throw`, `attention`, `/pos/state` feedback |
| **oscIndex / track_id** — *1-based* | stable operator-facing identity, the N in `/track/N` | `slot`, `slot/stop`, `solo`, `trackpos`, `pose/capture` track args |

`oscIndex` does not change when moves are reordered; `obj_index` is the
raw position in the mapping. When in doubt, prefer the 1-based commands.

## Show control

| Message | Arguments | Effect |
|---------|-----------|--------|
| `/stagespace/go` | — | setlist **GO** — advance to the next move (same as `Enter`) |
| `/stagespace/cue/next` | — | recall the next cue (same as `Shift+Enter`) |
| `/stagespace/cue/prev` | — | recall the previous cue (same as `Backspace`) |
| `/stagespace/cue/recall` | `<n> [fade]` | recall cue by **cue_number** (string or number, fallback 1-based list index). Optional `fade` (seconds) overrides the stored fade — the console chooses its own crossfade |
| `/stagespace/cue/arm` | `<n>` | arm a cue **without firing** it (console arm/go model) |
| `/stagespace/cue/go` | — | fire the armed cue — or the next one if none is armed |
| `/stagespace/panic` | — | full blackout: stop all moves, send objects back to their track origins (same as `Esc`) |
| `/stagespace/stop` | — | stop all moves (no origin reset) |
| `/stagespace/status` | — | force re-send of the cue feedback (`cue/current` + `cue/next`) to the controllers |
| `/stagespace/view` | `<surface>` | switch the operator surface: `atelier` · `conduite` · `jeu` |
| `/stagespace/show/load` | `<path.hfg>` | load a show file **from the STAGESPACE machine's disk** — alias `/stagespace/load` |

## Busking (slots)

| Message | Arguments | Effect |
|---------|-----------|--------|
| `/stagespace/slot` | `<n>` | play the slot of **oscIndex** n (1-based), with the slot's fade-in |
| `/stagespace/slot/stop` | `<n>` | stop slot n, with the slot's fade-out |
| `/stagespace/solo` | `<n>` | fade out all other slots, then play n |
| `/stagespace/unsolo` | — | replay the slots stopped by the last solo (restore) |

Slot commands sent during a cue recall are **nacked** (`busy:…`) rather
than orphaned.

## Output state

| Message | Arguments | Effect |
|---------|-----------|--------|
| `/stagespace/arm` | — | re-arm OSC output (leaves dry-run) |
| `/stagespace/disarm` | — | **dry-run**: everything runs, nothing goes out to the renderer — silent rehearsal |

## Timecode & chase

| Message | Arguments | Effect |
|---------|-----------|--------|
| `/stagespace/timecode` | `<s\|"HH:MM:SS:FF">` | feed timecode — seconds as number or TC string (frames interpreted at the configured fps). Send ~25 msg/s for smooth chase |
| `/stagespace/timecode/chase` | `<bool>` | cue timecode chase on/off |
| `/stagespace/score/chase` | `<bool>` | score transport chases incoming TC (locate/rebase, auto-start on rolling TC) |
| `/stagespace/timecode/fps` | `<fps>` | frame rate of the TC string format (24/25/30, default 25; non-drop) |

## Global macros

`/stagespace/macro <name> <value>` — scene-wide transform applied in
world space to **all** playing moves. Names (case-insensitive):

| Name | Aliases | Neutral | Effect |
|------|---------|---------|--------|
| `speed` | — | 1.0 | global time scaling |
| `scale` | — | 1.0 | spatial scaling around the scene origin |
| `shift_x` `shift_y` `shift_z` | `shiftx` `shifty` `shiftz` | 0 | world-space translation |
| `yaw` `pitch` `roll` | — | 0 | rotation around the scene origin |
| `radius_scale` | `radius` | 1.0 | radial contraction/expansion |
| `height_offset` | `height` | 0 | vertical offset |

Unknown names are nacked `unknown-macro: <name>`.

## Positions & parking

| Message | Arguments | Effect |
|---------|-----------|--------|
| `/stagespace/position` | `<obj> <x> <y> <z>` | manual position of object **obj_index** (0-based) — operator takeover, the move no longer drives it |
| `/stagespace/position/clear` | `<obj>` | remove the manual position of one object |
| `/stagespace/position/clearall` | — | remove all manual positions |
| `/stagespace/trackpos` | `<track> <x> <y> <z>` | origin position of **track_id** (1-based) — where panic/hold-release returns it |
| `/stagespace/park` | `<obj>` | freeze object (obj_index): escapes recalls, panic, arm — survives everything until unpark |
| `/stagespace/unpark` | `<obj>` | unfreeze |
| `/stagespace/positions` | — | dump all emitted positions — the requester receives one `/stagespace/pos/state` per object (see *Feedback*) |

## Poses (position presets)

| Message | Arguments | Effect |
|---------|-----------|--------|
| `/stagespace/pose/capture` | `<name> [track…]` | capture live positions into a named pose — all known tracks if no track passed (track args are 1-based track_ids) |
| `/stagespace/pose/snap` | `<name>` | instant recall — partial: untouched tracks don't move |
| `/stagespace/pose/goto` | `<name> [duration]` | animated ramp to the pose over `duration` seconds (default **2 s**) |
| `/stagespace/pose/morph` | `<from> <to> [duration]` | animated morph between two stored poses (default **2 s**) |
| `/stagespace/pose/list` | — | dump poses — the requester receives one `/stagespace/pose/state` per pose |

## Live gestures

| Message | Arguments | Effect |
|---------|-----------|--------|
| `/stagespace/throw` | `<obj> <vx> <vy> <vz>` | ballistic grab & throw — initial velocity in m/s, damped back to rest |
| `/stagespace/spatial` | `<k>` | spatial compressor: `k<1` tightens the field, `k>1` expands it |
| `/stagespace/attention` | `[obj]` | freeze all **other** objects (change blindness) — a single one keeps moving |
| `/stagespace/attention/clear` | — | release attention stasis |
| `/stagespace/gesture` | `<name> [strength]` | composed gesture in one command: `explode` · `converge` · `orbit` · `front` — per-object ballistic velocity, strength default 3.0 |

## Rehearsal & soundcheck

| Message | Arguments | Effect |
|---------|-----------|--------|
| `/stagespace/rehearsal` | `<record\|stop\|play\|clear>` | timestamped busking-capture tape: record operator actions, replay them |
| `/stagespace/record` | `<action>` | alias — `/stagespace/record start` maps to `rehearsal record` |
| `/stagespace/soundcheck` | `[start\|stop\|next\|prev]` | cyclic per-track probe (spatial identification); default `start` |

## Feedback — what controllers receive

Feedback is sent back to the **4 most recent controllers** (the console
*and* a Companion tablet can listen at the same time), from the
STAGESPACE machine's OSC-out socket.

| Message | Arguments | When |
|---------|-----------|------|
| `/stagespace/ack` | `<addr>` | every accepted command — confirms reception |
| `/stagespace/nack` | `<reason>` | rejected command, targeted at the sender only: `busy:recall-in-progress`, `not-found:…`, `unknown-macro:…` |
| `/stagespace/cue/current` | `<num> <name>` | after every cue change, and on `/stagespace/status` (empty strings if none) |
| `/stagespace/cue/next` | `<num> <name>` | same — the next cue in the list |
| `/stagespace/pos/state` | `<obj> <x> <y> <z>` | one per object, in reply to `/stagespace/positions` |
| `/stagespace/pose/state` | `<name> <ntracks>` | one per stored pose, in reply to `/stagespace/pose/list` |

**Media sync out** — a dedicated target (light/video desk) can be
configured with an address prefix; it then receives
`<prefix>/cue <num> <name>` on every cue change, independently of the
controller feedback list.

## Examples

```bash
# oscsend (liblo) — recall cue 3 with a 4 s crossfade
oscsend 192.168.1.20 8001 /stagespace/cue/recall ss 3 4

# arm cue 5, fire it later from a GO button
oscsend 192.168.1.20 8001 /stagespace/cue/arm s 5
oscsend 192.168.1.20 8001 /stagespace/cue/go

# dry-run rehearsal, then back to live
oscsend 192.168.1.20 8001 /stagespace/disarm
oscsend 192.168.1.20 8001 /stagespace/arm

# feed timecode at 25 fps from a TC source
oscsend 192.168.1.20 8001 /stagespace/timecode s "01:00:12:07"
```

## Integration notes

- **Acks are not a transport guarantee** — UDP can still drop; for
  mission-critical cue recall, listen for `cue/current` as the source
  of truth.
- The console integration chapter has per-console recipes (DiGiCo,
  dLive, X32, QLab, Companion) — see *Console integration*.
