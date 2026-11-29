# OSC-IN mappings + Learn

Wiring an external fader — *OSC IN* scope of the live drawer (Jeu view):

![OSC IN drawer — restored mappings, live values, creation form + LEARN](../screenshots/25-osc-in.png)

| Destination | Effect |
|-------------|-------|
| `handler:name` | stored value — readable from the signal graph |
| `macro:scale` (shift/yaw/speed…) | merge macro — all live moves |
| `channel:gain:3` (gain/spread/distance/presence…) | channel of object 3 |
| `position:2` | manual position of object 2 (override) |

- **LEARN**: type a destination, click LEARN, move the fader —
  the address fills itself in (10 s timeout).
- **Live values** shown next to each mapping.
- ✎ edits · `enabled` checkbox disables without deleting.
