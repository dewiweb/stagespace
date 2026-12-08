# STAGESPACE Manual

A **spatial trajectory and position engine**: STAGESPACE produces no
sound — it sends the positions, channels and modulations of your audio
objects over OSC to an external renderer (Holophonix, SPAT Revolution,
IEM, ADM-OSC, or any OSC receiver).

```
Node graph → f(t) engines → 60fps merge → OSC → renderer → speakers
```

This online book is generated from the Markdown sources versioned in the
repository (`docs/book/src/`) — the manual and the code evolve together.
**It tracks the `main` branch**: it describes the latest development
state, which may include features not yet in your release. The exact
revision of each build is stamped at the bottom of every page. Release
notes — what changed in each published version — live on the
[GitHub releases page](https://github.com/dewiweb/stagespace/releases).

![STAGESPACE live — 3D spatial view with trajectories, cue setlist, gesture surface and radar (example show ORBE, a move playing)](screenshots/00-hero-3d.png)

Start with [Getting started](manual/getting-started.md), then read the
field-driven [Use cases](use-cases.md) and the
[Console integration](console-integration.md) reference if you drive the
show from an FOH console.
