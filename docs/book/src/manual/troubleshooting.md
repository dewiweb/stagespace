# Troubleshooting

| Symptom | Likely cause | Check |
|----------|----------------|----------|
| Object no longer moves on recalls | Forgotten park | **PARKED** chip |
| "I pressed and nothing happened" | Recall in progress or missing slot/cue | `nack` sent back to the controller |
| Console unresponsive | Dead OSC link | **CONSOLE ●** indicator gray = >5 s |
| `TC lost` | No `/stagespace/timecode` for >1 s | TC source + `oscInPort` |

Backend failures surface as **sticky toasts** (bottom-right) — graph
validation, failed show load, panel crash. A rejected OSC command gets a
`/stagespace/nack <reason>` back to the sender.

![Error toasts — backend refusals surface as bottom-right notifications](../screenshots/13-atelier-orbe.png)
| Move playing in silence | Tracks outside OSC list / dry-run | `LIVE` vs `DRY-RUN` + OSC destination in StatusBar |
| Everything frozen, unresponsive | Dead backend | **BACKEND ✕** chip in StatusBar |
| Black conduite window | Main window closed / not broadcasting | "WAITING FOR MAIN WINDOW…" |
| Graph not applied to live | Failed hot-swap | Error pill in StatusBar (persists after the toast) |
