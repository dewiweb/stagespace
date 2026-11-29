# A. Node reference

Nodes are added from the palette (or `Ctrl+K`). **Inputs on top, outputs
on the bottom.** Ports are typed (Positions, ObjectSet, Duration,
Signal…) — only valid connections are accepted.

**The sections of this reference mirror the palette groups exactly** —
the same names, in the same order — so anything you read here is found
where you expect in the editor.

## A.1 Flow — wire the pipeline

| Node | Role |
|------|------|
| `Objects` | source: the move's object/track list |
| `Duration` | move duration — required to play |
| `Output` | output: last node before the runtime |
| `MoveRef` | alternative source to Merge — output filtered to one move's tracks (movement composition) |
| `Merge` | resolution strategy when several moves target the same track (override/crossfade/blend/priority — last writer wins) — lives in the **Global FX graph** |

## A.2 Motion · Geometric — deterministic trajectories

`Circular` · `Elliptical` · `Spiral` · `Lissajous` · `Figure8` · `Linear` ·
`Oscillation` · `PerlinNoise` · `Formation` (group formations:
line/arc/grid) · `Converge` (convergence toward a point) · `Pendulum` ·
`RoseCurve` · `Helix` · `Wave` · `CustomTrajectory` · `PoseRamp`
(per-object ramp to a named pose — the engine behind pose goto/morph)

## A.3 Motion · Simulated — physical & reactive behaviors

`Bouncing` (bounces) · `Spring` (spring) · `Follow` (pursuit) · `Swarm`
(flock/boids) · `Avoidance` (mutual avoidance) · `VectorField` (vector
field)

## A.4 Drawn Paths — splines

| Node | Role |
|------|------|
| `DrawSpline` | holds the hand-drawn points (draw mode) |
| `EvaluateSpline` | evaluates the spline → f(t) positions |
| `TrimSpline` | extracts a portion of the spline |
| `OffsetSpline` | offsets the spline in space |

## A.5 Transform — reshape a trajectory

`Scale` · `Rotate` · `Offset` · `PhaseShift` · `Mirror` · `Clamp` · `LFO` ·
`Jitter` · `SpeedScale` · `Delay` · `Freeze`

## A.6 Combine — layer & arrange

`Mix` (mixes two position streams, weighting) · `Group` (groups nodes
into a subset) · `Sequence` (chains moves over time) · `Crossfade`
(blend between two inputs) · `Switch` (selects input A or B by index — manual/OSC-driven, not time-sliced like Sequence)

## A.7 Spatial Fades — envelopes (ex-Falloffs)

`TimeFalloff` (envelope over time) · `PointDistanceFalloff` (influence by
distance to a point) · `DirectionalFalloff` · `AudioAmplitudeFalloff`
— an envelope modulates the influence of any parameter.

## A.8 Inputs — external drives

`BPM` (audio-IN tempo detection) · `AudioAmplitude` · `AudioSpectrum`
(per-band FFT) · `OSCInput` (incoming OSC value)

## A.9 Stage FX — post-process, Global FX graph only

Global processing on the whole field, chained after the merge:

| Node | Role |
|------|------|
| `RadiusScale` | radial scaling relative to origin (`radius_scale` macro) |
| `HeightOffset` | post-merge vertical offset (`height_offset` macro) |
| `PerTrackDepth` | per-track depth — interpolates between origin and position (depth mapping) |
| `Barycenter` | computes the group origin/center from `.hol` track positions |
| `AudioFalloff` | modulates a param (scale/height) by audio amplitude — musical reactivity |
| `Zone` | spatial region (sphere/box) pulling object channels toward target values with position — pass-through, doesn't modify positions |
| `Velocity` | kinematic modulation — object speed/accel/jerk/angular velocity → spatial channel — pass-through |
| `ManualPosition` | manual position override — reads 3D drags (hand positioning) |

## A.10 Plugins

`Plugin` — external WASM engine packaged as `.ssx` (see appendix F).

## A.11 Signals — modulation graph (*Modulation* tab)

The signal graph produces **scalar control values** (LFO, audio, OSC,
time, random…) and writes them as **additive deltas** into modulation
targets. The effective value is:

```
effective parameter = static parameter + Σ(active modulation deltas)
```

Deltas are clamped to the target parameter's declared min/max bounds.
A disconnected or amount-0 `SignalOut` is inert.

![Modulation tab — global signal graph, scope selector, and modulation chip](../screenshots/23-modulation.png)

### Two scopes — the model to keep in mind

| Scope | Edited from | Targets | Lifetime |
|---|---|---|---|
| **Move: ‹slot›** | the left segment of the Modulation tab | move-local macros (`speed`, `scale`, `shift_*`, `yaw`, `pitch`, `roll`) **and node params** of that move's graph (`param:<node>:<key>`) | stored in the slot; active only while that move plays |
| **Global** | the right segment | merge-wide macros (`scale`, `shift_*`, rotation, `radius_scale`, `height_offset`) applied to the whole scene | stored with the show/global document; active independently of any one move |

`param:` targets are rejected in the **Global** scope by construction:
the merge has no node graph to bind them to. This is intentional — if a
`param:` target cannot be compiled, check the scope selector first.

### Fastest access — right-click the param

In a **Move graph**, right-click any modulable parameter (Radius, Speed,
Scale X…) and choose **Modulate ‹param›**. STAGESPACE creates a minimal
working chain:

```
SignalLfo → SignalOut(param:<that-node>:<param>)
```

with a deliberately conservative `amount = 0.1`, then opens the
Modulation tab focused on the new chain. Adjust the LFO or insert a
`SignalMap` for musically/physically meaningful ranges. If the parameter
already has a matching `SignalOut`, the gesture reveals it instead of
duplicating it.

A small modulation-colored dot beside a parameter means “this parameter
is actively targeted”. **Click the dot** to jump to the modulation chain
in the Modulation tab.

### Nodes

Sources: `SignalConst` · `SignalTime` · `SignalLfo` · `SignalAudio` ·
`SignalOsc` (OSC-IN handlers) · `SignalRandom` · `SignalCounter`
Processing: `SignalMath` · `SignalMap` (min/max remapping) · `SignalClamp` ·
`SignalMix` · `SignalSlew` (smoothing) · `SignalEnvelope` · `SignalThreshold` ·
`SignalBeat` · `SignalSampleHold` · `SignalMux`
Output: `SignalOut` — selects the target (`Macro · …` or a node param)
and scales the incoming signal by `amount`.

Typical chain:

```
SignalLfo → SignalMap(-1..1 → -0.5..0.5) → SignalOut(param:Circular #3:radius)
```

The StatusBar shows active modulation chips (`MOD target←source`) so a
forgotten modulation is visible during playback instead of looking like
a trajectory bug.

### By-design limit — structural params are not modulable

Only params marked **modulable** in the node catalog can be targeted.
Structural params are compile-baked and deliberately excluded: object
count/track assignment, duration, output routing, geometry/mode choices
(plane, axis, waveform…), seeds and initial conditions, spline point
lists, equations, plugin identity. Changing them would rebuild the
trajectory rather than modulate it continuously. They remain editable
manually; the change is applied through the normal graph recompile /
hot-swap path.
