# C. Global FX graph

The *Global FX* graph (node editor tab) produces no trajectory — it
**post-processes** the final merge of all moves:

- `Merge` sets the resolution strategy for contested tracks.
- `Zone` injects *designed* zones into the spatial engine (`graph_zones`,
  evaluated before the panel FX's drawn zones — see [appendix D](spatial-fx.md)).
- `Velocity` declares the kinematic modulations (speed/accel→channel)
  listed by the FX panel.
- Global modulations (ensemble macros) apply after the merge —
  a fader's `macro:scale` acts on all moves simultaneously.

![Two scopes of transform — move-local before the merge, global-world after](../diagrams/transform-scopes.svg)

![Spatial FX](../screenshots/11-spatial-fx.png)
