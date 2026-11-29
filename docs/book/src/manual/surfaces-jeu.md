# Jeu — the live surface

![Play surface](../screenshots/12-jeu.png)

| Zone | Role |
|------|------|
| Topbar | LIVE count/IDLE · cue context · **PLAY ▶/STOP ■** (armed slot) · **SETLIST ▶** (GO) · TC · CONSOLE ● · **LIVE/DRY-RUN** · **PANIC** · ⧉ detach |
| Gesture strip | **spatial k** compressor slider · EXPLODE/CONVERGE/ORBIT/FRONT gesture buttons · ATTN ✕ release · UNSOLO · STOP ALL |
| Left column | tabs **SETLIST** (GO advances here) / **CUES** / **POSES** — layers (parallel) listed under the setlist |
| Center | tabs **Pads** (busking wall, default) / **Poses** (pose-pads) / **3D** — the 3D preview stays mounted in the background |
| Right | 2D radar — live positions colored by control source, **top/front/side** view selector, drag = grab & throw |
| Bottom drawer | scoped panels: Params · Playback · Tracks · Audio · OSC IN · Global transform |
| StatusBar | status · **LIVE/DRY-RUN** · **BACKEND ✕** · perf · errors · OSC destination |

- **PLAY ▶** shows the armed move — tap = launch, tap again = stop.
- **SETLIST ▶** (GO) advances the setlist with a crossfade; layers play
  in parallel.
- In the CUES tab — click = **arm**, double-click = **recall** (never a
  single-click recall).
- **Cue** shown in the topbar: `Cue n → next armed`.
- On the **pads**: the pad body is pure transport — **tap** = play/stop,
  **hold ≥350 ms** = momentary inversion (a stopped pad bumps while held,
  a live pad punches out and re-fades on release). The **name strip** at
  the bottom of the pad = selection for the drawer — it never plays.

![Play — live slot + radar](../screenshots/14-jeu-live-radar.png)
