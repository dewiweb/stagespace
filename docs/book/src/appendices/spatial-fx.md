# D. Spatial FX — complete guide

Spatial FX is the part of STAGESPACE that shapes **how each source sounds in
space**, independently of *where* it is. It is the system's most layered
feature — this appendix builds the mental model first, then walks every
section of the FX panel.

## D.1 The mental model — a spatial mixing console

Think of every object as a channel strip on a mixing console, except the
strip doesn't control volume and EQ but **spatial rendering parameters**:
gain, spread, distance, presence, yaw, aperture, LFE send. These are the
**spatial channels**.

Three independent sources write to those strips, and they fuse **every
frame, in a fixed order**:

```
static channels  ⊕  kinematic modulations  ⊕  zones
(you, per object)   (movement itself)         (regions of space)
```

On top of that, zones have a second, more surprising power: they can
**move the objects themselves** (positional effects — `repel`, `attract`,
`dampen`, `vortex`).

Everything is evaluated **after the merge and the transforms, on the final
positions** — i.e. on what the renderer actually receives. A zone doesn't
react to where a trajectory *intends* the object to be, but to where the
object *is*, after macros, transforms and manual overrides. This is what
makes the system composable and predictable.

## D.2 The channels, precisely

| Channel | Unit | Meaning |
|---|---|---|
| `gain` | dB | Source gain. **0 dB = unity** — the neutral value, not silence |
| `spread` | 0–1 normalized | Source width/extent (converted per output profile) |
| `distance` | scene units | Explicit distance override — polar profiles already carry distance in their AED triple, so this is for profiles that don't |
| `presence` | dB | IRCAM Spat presence |
| `yaw` | degrees | Source orientation (for rotating/directive sources) |
| `aperture` | degrees | IRCAM Spat aperture |
| `lfe` | dB | LFE send level |

Two facts to internalize:

- **Channels are optional.** A channel that is `None` is simply not sent —
  no OSC traffic, the renderer keeps its own value. Spatial FX only ever
  writes the channels you actually use.
- **The output profile decides what physically goes out.** Not every
  renderer protocol serializes every channel — holophonix, for instance,
  only sends `gain`. The panel keeps this visible: a banner at the top
  names the channels the current profile sends, and each offending channel
  in the dropdowns is annotated `(not sent)`. A spread modulation that
  produces silence is not broken — it is filtered by the profile.
- **The neutral value of every channel is 0.** This matters for zones
  (D.4): when a zone pulls a channel that nothing else set, it blends from
  0 — so a `gain` zone blends from unity gain, not from silence.

## D.3 The evaluation pipeline — order matters

Per frame, per object, the merge thread computes channels in this order:

1. **Static channels** — what you pinned in the *Object channels* section
   (D.6). The base layer.
2. **Kinematic modulations overlay** — movement-driven rules (D.5). When a
   modulation writes a channel, it **replaces** the static value for that
   channel — the overlay wins.
3. **Zones** — each zone **blends** the current value toward its own
   target, proportionally to the object's depth inside the zone:
   `result = base × (1 − influence) + zone_value × influence`. Zones apply
   in sequence: graph-declared zones first, then drawn zones — **drawn
   zones have the last word**. Two overlapping zones compose: the second
   one blends over the result of the first.

Meanwhile, **positional zone effects** displace the positions themselves
(D.4.3). Since kinematic measurements are taken on the final emitted
positions, modulations see the displaced motion too — a vortex-driven
orbit registers as speed and angular velocity like any other motion.

The **Readback** section (*live — computed by merge*) shows the end result
of this pipeline per object — the truth of what is being sent, without
having to listen. Two caveats: an object only appears once it is actually
emitting positions (a move, a manual position — an object with no position
source sends nothing and has no row), and values are raw floats, so
near-zero modulation noise displays in scientific notation (`6.2e-7` means
"the object is essentially still").

## D.4 Zones

### D.4.1 Shape, influence and falloff

A zone is a sphere (center + radius) or an axis-aligned box (min/max corners)
plus a **falloff** width. Internally the zone is a *signed distance field*:
the distance to the zone's boundary, negative inside, zero at the edge,
positive outside.

**Influence** — how strongly the zone acts on an object at a position:

```
inside the zone          influence = 1        (full effect)
within falloff units     influence smoothly decays 1 → 0 (smoothstep)
beyond                   influence = 0        (no effect)
```

The falloff is a transition band **outside the edge**, in scene units —
not inside. `falloff = 0` means a hard edge: full effect within the
boundary, nothing outside.

### D.4.2 Channel zones — sculpting sound by region

A zone carries target values for one or more channels. Inside, objects are
pulled toward those targets; the blend follows the influence. The base of
the blend is the channel's current value (static or modulated) — or the
neutral 0 if nothing set it.

Typical uses: a "distant" region where gain drops and spread widens; a
box around the audience where presence is shaped; a sphere that darkens
(LFE up, gain down) whatever crosses it.

The **`objects`** field restricts which objects the zone affects
(empty = all). You enter **track numbers** — the same numbers you see
everywhere else in the app — and the panel resolves them through the
current track mapping. A track that doesn't exist is rejected with an
explicit hint rather than silently targeting the wrong object.

Two details worth knowing:

- Objects created outside the current mapping (e.g. a zone saved before a
  remap) display as `#n` — the raw backend object index. You can type `#n`
  yourself as an escape hatch; ordinary numbers always mean tracks.
- The filter binds to the mapping **at creation time**: it is stored as
  backend object indices in the show file. If you remap tracks afterwards,
  the zone keeps targeting the same *objects*, not the same track numbers.

### D.4.3 Positional effects — zones that move objects

Exclusive to drawn zones, an optional effect displaces the objects
themselves, blended by the same influence:

| Effect | What it does |
|---|---|
| `repel` | Pushes objects **outward**, away from the zone boundary (along the outward gradient), magnitude `strength × influence` |
| `attract` | Pulls objects **inward**, toward the interior (nearest face/center) |
| `dampen` | Eases the position toward the zone center — a proportional drag, clamped so it never overshoots |
| `vortex` | Rotates positions around the zone's **vertical axis** through its center, by `strength × influence` radians |
| `wind` | Directional push (`direction × strength`) coupled to measured velocity by `drag` — pushing upstream is braked, drifting downstream is carried |
| `rail` | Magnetic guidance along `direction` — cancels the proportion `strength` (0–1) of the object's **perpendicular** velocity component; motion channels along the axis |
| `turbulence` | Seeded buffet — displacement fluttering in space and time, pure deterministic function of `(pos, t)`; `scale` = spatial frequency, `speed` = gust rate (0 = frozen field), `seed` picks the field |

On `strength` scrubbing in the inspector: `rail` is bounded to **1**
(the backend clamps it — 1 already means full channeling), every other
effect scrubs up to **10**, with free numeric entry beyond either way.

Four properties define their character:

- **They are memoryless.** The displacement is a pure function of the
  current position — `f(pos)`, recomputed each frame, never accumulated.
  Remove the zone (or the object leaves it) and the effect simply stops;
  nothing drifts, nothing integrates. `strength` is therefore an instant
  displacement magnitude, not a force.
- **They compose with a safety cap.** Overlapping effect zones sum their
  displacements, capped at **8 scene units** total — a guard against
  stacking several strong zones into a teleport.
- **They only act on engine-driven positions.** Objects frozen by a manual
  position, park or override are authoritative — zones can't drag what the
  operator holds.
- **`vortex` rotates in the horizontal plane** (around Z in scene
  coordinates) — a whirlpool seen from above, not a tumble.

Two consequences of memorylessness, both verified behavior:

- **A static object sits at its displaced position — it does not keep
  moving.** A `repel` zone does not expel an intruder over consecutive
  frames; it offsets it once, instantly, and the object rests there.
  `vortex` does not orbit a static object either — it rotates its position
  once. What animates is *moving* objects: a trajectory crossing a vortex
  zone emerges distorted, because every point along it is deflected
  afresh. Sustained orbital behavior is the subject of the
  inertial force field — delivered in 1.0.0 as `vortex_inertial`,
  documented in D.4.4 below, deliberately a different mechanism.
- **`wind`/`rail`/`turbulence` are memoryless too, but not position-only.**
  Wind and rail read the object's *measured* velocity (the same kinematic
  measurement feeding modulations), turbulence reads time — yet none of
  them integrates anything. Same positions, same velocities and same time
  always produce the same frame: deterministic by construction.

## D.4.4 The inertial vortex — a level-2 force field

`vortex_inertial` is physically a different kind of thing from every
effect above. The effects of D.4.3 are **memoryless displacements** —
they offset positions. The inertial vortex is a **force field**: objects
inside the zone carry an integrated *inertial velocity* of their own,
and the field shapes that velocity every frame. An object entering the
zone keeps its momentum (the measured velocity seeds the inertial state
— no jump at capture), the field then curves its path into an orbit, and
the orbit **persists** even if the driving move ends. It is the first
level-2 field — the difference is not quantitative, it is categorical:
the zone no longer deflects trajectories, it *captures* objects.

### Behavior — what you see

- **Capture**: an object crossing the zone does not just distort — it
  winds into an orbit around the zone center and keeps orbiting. A
  static object inside the zone starts moving (unlike every memoryless
  effect, which leaves static objects frozen at their displaced point).
- **Release**: because the move's own motion keeps carrying the object
  (see `coupling`), an object whose trajectory leads out of the zone
  escapes naturally — the field lets go, the momentum it accumulated
  carries on and dissipates. Capture and release are continuous — that
  musicality is the point of the mechanism.
- **Vertical motion is damped**, the whirl lives in the horizontal
  plane; **speed is capped** (15 units/s internally) so nothing can
  ever run away live.

### Parameters

| Parameter | Meaning |
|---|---|
| `strength` | **Angular velocity** of the rotation in rad/s — the target orbital speed grows with the radius (`v = strength × r`), so the field rotates rigidly like a whirlpool, not like a rigid disk |
| `radius` | Target orbit radius in meters — objects relax toward the orbit at this distance from the center (at a pace proportional to the gap, never rigidly) |
| `swirl` | Inward spiral drift, proportional to strength — `0` = closed circular orbit, positive values make the orbit a slow spiral toward the center |
| `coupling` κ ∈ [0, 1] | How much the object's own move keeps carrying it inside the field. **1 = full additive composition** — rotation superimposes on the move's translation (cycloid paths, natural release when the trajectory exits). **0 = total capture** — the move is forgotten, the field owns the object entirely |

### What it respects

Like all positional effects, the field only acts on engine-driven
positions — a manually held, parked or frozen object is authoritative
and cannot be captured. Zones never fight the operator.

### Tuning notes

- Strength is scrubbed up to **10** in the inspector (free entry beyond)
  — at 1 rad/s an orbit takes ~6 s, at 3 the capture reads as dramatic
  within a second. Internal cursors (entrainment rate, radial gain,
  speed cap) are constants in `rust-engines/src/zones.rs` — the
  user-facing ones are the four parameters above.
- `coupling` is the musical knob: at 1 the move and the field *dialogue*
  (the object traces cycloids and escapes when its time comes), at 0 the
  field is a tractor beam. Intermediate values dose how much the carrier
  survives inside the whirl.

## D.5 Kinematic modulations — movement playing the console

Modulations derive channel values from the motion itself, measured on the
final positions. Four sources:

| Source | Measures | Unit |
|---|---|---|
| `speed` | norm of velocity | scene units/s |
| `accel` | norm of acceleration | units/s² |
| `jerk` | norm of jerk (acceleration's derivative) | units/s³ |
| `angvel` | **angular velocity around the listener** | degrees/s |

`angvel` is the perceptual one: a fast but distant source barely sweeps the
listener's field, a slow close one sweeps it fast. ω = |d × v| / |d|², with
`listener` configurable per rule (default: scene origin). Use it when the
musical quantity is "how fast the source moves *for the audience*", not
how fast it physically travels.

Each rule is: **`value = (measured × scale + offset)`, clamped to
[min, max]** — empty min/max mean unbounded. Example: `speed × 0.1 →
spread` means a source at 5 units/s gets spread 0.5; clamp `max = 1` keeps
it in range. A **smoothing** coefficient (one-pole filter) softens the
measurement: 0 = raw/jittery, close to 1 = very smooth but laggy.

Modulations have **two sources**, mirroring the two zone sources:

- **Manual rules**, created right in the FX panel — source, channel,
  scale/offset/min/max, optional single-track target. They persist in the
  show file and are the fast way to sculpt in rehearsal.
- **Graph rules**, declared by `Velocity` nodes in the Global FX graph
  (node editor, *Global FX* tab — see [appendix C](global-fx-graph.md)).
  They belong to the show's designed layer; the panel lists them in the
  read-only *Graph effects* section at the bottom.

Both apply together — graph rules first, then manual ones. A **smoothing**
control below the form sets the global one-pole filter coefficient.

## D.6 Object channels — the static base layer

The simplest section: pin a channel to a value on a specific object —
"the spatial equivalent of a fader per track". These values are layer 1 of
the pipeline: they hold unless a modulation or a zone overrides them. Use
them for per-object constants (this source is always a bit wider, that one
has a fixed yaw). Clearing a pin returns the channel to uncontrolled
(`None` — nothing sent).

## D.7 Two zone creation paths, one engine

| | `Zone` node (Global FX) | Drawn zones (FX panel + 3D) |
|---|---|---|
| Creation | Node editor, **Global FX** tab | **FX** panel: `Add Zone`, or `Place` → click in 3D; then drag = move, scroll = resize |
| Parameters | `shape`, center/radius or min/max, `falloff`, `channels`, `objects`, `enabled` | same + **positional effects** (`repel`, `attract`, `dampen`, `vortex`) — exclusive to drawn zones |
| Evaluation | replaced wholesale on each graph push, evaluated **first** | persistent until deleted, evaluated **after** — the last word |
| Persistence | `globalGraph` in the `.hfg` | `zones` array in the `.hfg` |

**Rule of thumb**: the `Zone` node for *designed* effects (reproducible,
versioned with the graph) — drawn zones for *live sculpting* in rehearsal,
and for anything that moves objects.

## D.8 The FX panel, section by section

- **Zones** — the form has two modes, always indicated: `+ New zone`
  (creation) or `✎ Editing zone n` (modification — `Update zone n` button,
  `✕ new zone` to exit). `✎` on a zone row loads it into the form; while
  editing, the position fields follow the zone's 3D moves. `⌖` re-places
  the center by clicking in the 3D view (a box translates, keeping its
  size). Zones can be **dragged directly in the 3D view** to move them;
  resizing and rotation stay numeric — the inspector fields cover them
  precisely. The Add button
  stays disabled until the zone is valid — center parseable, plus at least
  one channel *or* one effect — and the hint says exactly what is missing.
  `clear all` and every `×` go through a confirmation.
- **Modulations** — creation form for manual kinematic rules (source →
  channel, scale/offset/min/max, optional track, smoothing), then the list
  of active manual rules. Graph-declared rules appear separately, read-only,
  in *Graph effects* at the bottom.
- **Object channels** — static per-object pins (D.6).
- **Readback** — live effective channels per object: the real combined
  result of the three layers, without listening. This is pure
  visualisation — it updates even in dry-run (disarmed), which is exactly
  the rehearsal context where you sculpt effects. A row exists only while
  the object actually emits positions: when the object stops emitting
  (move finished, manual position cleared), its row disappears rather
  than freezing into a misleading ghost. Values are rounded for
  readability — sub-milli movement noise is displayed as `0`.

## D.9 A worked example

Scenario: a string drone circles the stage; you want it to widen as it
speeds up, and darken inside a sphere covering downstage center.

1. **Modulation** — a `Velocity` node in the Global FX graph:
   `speed → spread`, scale 0.15, clamp max 1. At 3 units/s the spread is
   0.45; at 6 units/s, 0.9. The static layer is untouched — spread exists
   *only* through movement.
2. **Zone** — drawn sphere, center downstage, radius 2, falloff 1.5,
   channels `gain = −6, presence = −3`. Crossing the boundary, the object
   fades in over 1.5 units of travel: at the edge, nothing; halfway through
   the falloff band, half of −6 dB; inside, the full −6/−3. If the speed
   modulation is also writing `gain`… it isn't — so the zone blends from
   the neutral 0 dB.
3. **Readback** — watch the object's row while it crosses: `spread` follows
   the speed live, `gain` and `presence` sink as it enters the sphere and
   recover as it leaves. That row *is* what the renderer receives.

Add `effect = repel` to the same zone and the drone can no longer stay
downstage: it now *sounds* distant there because it is physically pushed
out — one region of space, one coherent meaning.
