# Full Feature Show — guided tour

**Purpose:** a single show that exercises *every* capability of the app —
engines, modifiers, continuous semantics, spatial FX, poses, score,
signal graph, OSC IN/OUT. 8 tracks, no `.hol` project required (manual
mapping 1-8, objects start in a grid). Load it, then wander.

## Slots — what to try on the pad wall

**Slots 1-15** are the historical tour: composition patterns (crossfade,
mix, sequence, group), falloffs, spline drawing, BPM, swarm, vector
fields.

**Slots 16-33 — the engine gallery**, one per remaining engine type:
Elliptical, Lissajous (+Mirror), Figure-8, Oscillation (+SpeedScale),
PerlinNoise (+Jitter), Formation, Converge (one-shot), Pendulum,
RoseCurve, Helix, CustomTrajectory (equations), Wave, Bouncing, Spring,
Avoidance, PoseRamp (→ pose `cluster`), plus two modifier demos
(LFO+Clamp+Delay chain, Freeze toggle — open the slot in the editor and
flip `enabled` live).

**Slots 34-38 — continuous semantics** (see `continuous-semantics` in
the manual), best experienced in order:

1. Play **Chain A — Travel Hold** (one-shot, `End: hold`): the objects
   cross the scene and *stay frozen* at the arrival point — the held
   positions appear in the programmer.
2. Play **Chain B — Orbit Current** (`Anchor: current`): the orbit
   starts *from the frozen point* — no jump. The hold is consumed, it
   was a memory, not a pin.
3. Contrast with **Chain A′ — Travel Revert** (`End: revert`): same
   travel, but the objects return to their origin at the end.
4. **Follow-Me Orbit** (`Anchor: follow` track 1): put track 1 in any
   move — the satellites keep orbiting it wherever it goes. Stop track
   1's move: the orbit freezes around its last seen position.
5. **Rose from Ascension** (`Anchor: pose` `ascension`): the rose
   starts where the pose places the objects.

## The score — "Feature Tour, la partition" (90 s, looped)

Open the score surface and press play. Markers walk through the demo:
Ouverture → Développement → Chaînage (the hold→current pair fires at
54 s / 58 s — watch it happen by itself) → Stase (attention freezes
everything but track 3 at 44 s, released at 47 s) → Champs → Finale.

Not everything is moves — the CONDUCTOR lane carries the gestural
events: `explode`/`orbit` gestures, pose `goto` ramps (cluster then
ascension), a ballistic throw, an OSC-out message (`/demo/finale`) for
the imaginary light desk, and a `manualClear` that resets the field
before the loop wraps.

Look closer at the lanes:

- **obj-8 is muted** on purpose — its clip (Bouncing) is visible but
  silent. Unmute it live.
- **obj-1 is in `stacked` mode** — around 34-38 s the Perlin drift and
  the Oscillation compose on it instead of last-wins.
- **curves**: `radius_scale` breathes globally over the whole piece;
  the Perlin clip carries a clip-scoped speed ramp; obj-1 depth dives
  mid-piece with a `release` end-mode; `/score/energy` rises for one
  minute — and the **signal graph listens to it** (below).
- a second cursor at **0.5×** plays the canon — poly-temporal reading.

## Signal graph (global modulation)

`SignalLfo` slow sine → `yaw`: the whole scene rocks gently back and
forth. `SignalOsc energy` → mapped → `shift_x`: the modulation curve
written by the score leaks into the scene's lateral drift — the score
drives the modulation graph, which drives the merge.

## Spatial FX

Four zones, four different force-field kinds: inertial vortex (level 2,
objects get captured into orbit), wind, turbulence (high sphere), rail
(frontal box — objects crossing it are canalised along x). Five
channel modulations covering all four sources (Speed, Acceleration,
Jerk, AngularSpeed) — watch `aperture` follow acceleration.

## Poses

`grille` (home grid), `front` (frontal line), `cluster` (the PoseRamp
target), `ascension` (staggered heights — and the anchor of slot 38).
Try them in the command console: `pose front snap`, `pose ascension goto 4`.

## Also in the file

- Reference venue 12×10×6 m, kinematic smoothing 0.5, per-object
  channels (obj 0 gain, obj 7 presence)
- OSC IN mappings: macro scale, channel wildcard `/track/*/spread`,
  position, handler
- The full command-console grammar applies — this show is its natural
  playground (`trk 1-4 park`, `clear clear`, `zone vortex release`…)
