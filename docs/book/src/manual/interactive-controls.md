# Interactive controls (surfaces)

Beyond buttons, several direct controls on the surfaces:

- **2D radar** (Jeu view — right panel): live merged positions in
  **top** (X/Y), **front** (X/Z) or **side** (Y/Z) projection — selector
  in the panel header — colored by control source
  (move/manual/hold/park/freeze).
  ![Who controls an object — manual positions always win, moves merge below](../diagrams/control-tiers.svg)

**Drag an object = grab & throw** — you physically throw the source.
- **GestureStrip** (Jeu view): **spatial compression** slider `k`
  (tighten/expand the field live) + EXPLODE/CONVERGE/ORBIT/FRONT gesture
  buttons + attention-stasis release — shared with the `?view=run` window.
- **LiveDrawer** (bottom of the Jeu view): scoped panels — Params /
  Playback / Tracks / Audio of the selected move + OSC IN mappings +
  Global transform — the canvas stays visible while tweaking (no modal).
- **Transform** (3D viewer toolbar, always available):
  **global** merge macros (speed, scale, shift, rotation, radius, height —
  affects all live moves) + *clear overrides* of manual positions.
  Direct manipulation of objects, selections and formations in the 3D
  viewer is documented in [Coordinates & viewers](coordinates-viewers.md).
- **OVERRIDE chip** (StatusBar, all surfaces): a dragged object is
  **held manually** (merge-priority, it stays frozen) — the chip lists
  every manual/hold/freeze override and lets you **release** each one
  with a click. Ctrl+click an object releases it too.
- **ObjectInspectBar**: clicking an object (3D or radar) → inspect —
  source state (manual/move/hold/park/freeze), position, per-mode
  release buttons. Per-object detail without opening the Inspector.
