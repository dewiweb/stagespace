# D. Spatial FX — end-to-end workflow

Spatial effects share the same evaluation engine (per-zone SDF
influence, channel fusion) but have **two creation paths** —
declarative in the graph, interactive in the viewer:

## D.1 Two zone sources, one engine

| | `Zone` node (Global FX) | Drawn zones (FX panel + 3D) |
|---|---|---|
| Creation | Node editor, **Global FX** tab | **FX** panel (SHOW column): `Add Zone` or `Place` → click in 3D; then drag = move, scroll = resize |
| Parameters | `shape` sphere/box, center/radius or min/max, `falloff`, `channels`, `objects`, `enabled` | same + **positional effects** (`repel`, `attract`, `dampen`, `vortex`) — move the objects, exclusive to drawn zones |
| Evaluation | `graph_zones` — replaced wholesale on each graph push, evaluated **before** drawn zones | `zones` — persistent until deleted, evaluated after |
| Persistence | `globalGraph` in the `.hfg` | `zones` array in the `.hfg` |

**Rule of thumb**: the `Zone` node for *designed* effects (reproducible,
versioned in the show) — drawn zones for *live sculpting* in rehearsal
(and the positional effects the node lacks). Both add up in the runtime
merge.

## D.2 The FX panel (SHOW column)

- **Zones**: the form has two modes, always indicated — `+ New zone`
  (creation) or `✎ Editing zone n` (modification, `Update zone n` button,
  `✕ new zone` to exit). `✎` on a zone row loads its parameters into the
  form — the position fields follow that zone's 3D moves while editing;
  `⌖` re-places the center in 3D; `Edit zones` = direct 3D move/resize.
  `clear all` and every `×` go through a confirmation.
- **Modulations**: kinematics — `speed`/`accel`/`jerk`/`angvel` →
  channel. **Declared by the global graph's `Velocity` nodes** (editing
  in the node editor, Global FX tab); the panel lists them read-only.
- **Object channels**: gain/spread/distance/presence per object — the
  spatial equivalent of a fader per track.
- **Readback**: the effective channels shown = static ⊕ modulated ⊕
  zones — the real combined effect of the three sources is visible live.
