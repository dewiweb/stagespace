# Jeu — busking pads

![Play — live pads](../screenshots/14-jeu-live-radar.png)

The pad wall (center, **Pads** tab) is the busking instrument: numbered
pads `#n` (= stable `oscIndex` — doesn't change on reordering).

- **Pad body — tap** = play/stop · **hold ≥350 ms** = momentary inversion
  (stopped pad = bump while held; live pad = punch-out, release re-fades)
- **Name strip** (bottom of the pad) = select the move for the live
  drawer — touching it never affects the transport
- **S** = solo · `/stagespace/slot <n>` · `/solo` · `/unsolo` from the console
- Per-slot fades (configured in the Playback scope)
- **Fading states** — a pad in transition pulses instead of showing a
  binary state: `fade in` (live-colored) while the sound rises,
  `fade out` (amber) while it falls. Critical for fade-out: the pad's
  move link is released immediately (re-play is possible at once) but
  the sound keeps moving — the pulse is what tells the truth. Fades
  fired from an OSC console don't pass through the UI and don't pulse.
- Control-source badges per track: **P** parked, **H** held,
  **M** manual (you are holding this object — operator takeover),
  **T** tracked (external PSN tracker drives it)
