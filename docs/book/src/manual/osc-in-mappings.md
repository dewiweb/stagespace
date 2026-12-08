# OSC-IN mappings + Learn

Wiring an external fader — *OSC IN* scope of the live drawer (Jeu view):

![OSC IN drawer — restored mappings, live values, creation form + LEARN](../screenshots/25-osc-in.png)

| Destination | Effect |
|-------------|-------|
| `handler:name` | stored value — readable from the signal graph |
| `macro:scale` (shift_x/yaw/roll…) | merge macro — all live moves. Valid targets: `scale`, `shift_x/y/z`, `yaw`, `pitch`, `roll`, `radius_scale`, `height_offset` — **not** `speed` (per-move, not a merge macro; drive it per-move or via `/stagespace/macro speed`) |
| `channel:gain:3` (gain/spread/distance/presence…) | channel of object 3 |
| `position:2` | manual position of object 2 (override) |
| `modparam:<rule>:<field>` | drive a kinematic rule's `scale`/`offset`/`min`/`max` — `<rule>` is the rule's stable id **or its proper name** (both shown in the kinematic inspector, next to the rule header) |

- **LEARN**: type a destination, click LEARN, move the fader —
  the address fills itself in (10 s timeout).
- **Live values** shown next to each mapping.
- ✎ edits · `enabled` checkbox disables without deleting.

## Address wildcards

- `*` matches exactly **one** segment and captures it — `/track/*/gain`
  with destination `channel:gain:*` routes every track's gain to its own
  object. `*2` in the destination uses the second `*` capture.
- `#` matches **zero or more** segments (hierarchical wildcard, no
  capture) — `/mixer/#` catches everything under `/mixer`, and
  `/a/#/gain` catches `/a/gain` as well as `/a/bus/3/gain`. The `*`
  capture indices never shift because of a `#`.

## Source aspect — value, delta, velocity

The small selector in the creation row picks **what** the mapping routes:

- **val** — the raw value (default, historical behaviour)
- **Δ delta** — the *variation* since the previous message on that
  address. Endless encoders and jog wheels become natural: the movement
  drives, not the position. First message routes 0 (no reference, no jump).
- **Δ/t vélo** — the *velocity* (delta per second). The speed of the
  gesture drives, not its position — a fast flick reads high, a slow
  crawl reads low. The transform's `smooth` parameter is the answer to
  instantaneous-velocity noise.

The transform (`scale`/`offset`/`min`/`max`/`smooth`) applies **to the
chosen aspect** — so `scale=10` on a delta mapping amplifies the variation.
Combined with `modparam:`, a jog wheel can drive a kinematic rule's scale
by the speed of its own turn.
