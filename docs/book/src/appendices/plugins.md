# F. `.ssx` plugins (WASM engines)

Plugins add node types to the palette **without recompiling the app** —
third-party engines written in Rust, compiled to WebAssembly, packaged as
a `.ssx` bundle (a zip), dropped in a folder. They compile and merge like
native engines, inside a total sandbox.

This appendix covers both sides: **using** plugins as an operator, and
**writing** one as a developer.

## Using plugins

Drop the `.ssx` file into the plugins folder:

| OS | Path |
|---|---|
| Linux | `~/.local/share/com.stagespace.studio/plugins/` |
| macOS | `~/Library/Application Support/com.stagespace.studio/plugins/` |
| Windows | `%APPDATA%/com.stagespace.studio/plugins/` |

or use the **+ Import .ssx…** button in the palette (file dialog → the
bundle is validated *before* being copied — duplicate ids refused, no
partial installs). Hit **↻ Rescan plugins** after a manual copy.

Each valid bundle appears as its own palette entry — name, version,
kind badge (`MOD` for modifiers, `2IN` for composites), and the bundle's
`icon.svg` if it ships one. Scan errors are reported per-file in the
palette (one broken bundle never blocks the others). The node references
the plugin by `plugin_id` — removing the `.ssx` and rescanning uninstalls
it; already-playing moves keep their compiled snapshot, only future
compilations see the change.

## Writing a plugin — the ten-minute path

A plugin is a `cdylib` Rust crate compiled for `wasm32-unknown-unknown`,
exporting one function through the SDK macro:

```toml
# Cargo.toml
[lib]
crate-type = ["cdylib"]

[dependencies]
stagespace-plugin-sdk = { path = "../plugin-sdk" }
serde_json = "1.0"

[profile.release]
lto = true
opt-level = "s"
panic = "abort"
```

```rust
// src/lib.rs
use stagespace_plugin_sdk::{get_f64, stagespace_plugin};

/// f(t, i, n, d, params) -> (x, y, z)
///   t = time within the move (s)     i = object index
///   n = object count                 d = graph duration (s)
///   params = the node's params JSON (manifest defaults merged with the
///   operator's edits — always read through the get_* helpers, keys may
///   be absent).
fn position(t: f64, i: usize, n: usize, d: f64, params: &serde_json::Value) -> (f64, f64, f64) {
    let radius = get_f64(params, "radius", 1.0);
    let phase = 2.0 * std::f64::consts::PI * (t / d.max(f64::EPSILON) + i as f64 / n.max(1) as f64);
    (radius * phase.cos(), 0.0, radius * phase.sin())
}

stagespace_plugin!(position);
```

Build, pack, install:

```bash
cargo build --release --target wasm32-unknown-unknown

# the packer is a feature-gated binary of the SDK — build it once:
cd plugin-sdk && cargo build --release --features packer   # → target/release/stagespace-pack

# then package from the plugin directory:
stagespace-pack manifest.json \
    target/wasm32-unknown-unknown/release/my_plugin.wasm \
    -o my_plugin.ssx --icon icon.svg
```

`stagespace-pack --check manifest.json` validates a manifest without
packing. The packer re-validates with the *same rules as the host* and
checks the wasm magic bytes — a bundle that packs is a bundle that loads.

## The manifest

```json
{
  "id": "lemniscate",
  "name": "Lemniscate",
  "version": "1.0.0",
  "author": "you",
  "abi_version": 1,
  "kind": "engine",
  "category": "Plugins",
  "description": "what it does, shown in the palette tooltip",
  "params": [
    { "key": "scale", "type": "number", "default": 1.0,
      "min": 0.1, "max": 10.0, "step": 0.1, "label": "Scale", "live": true }
  ],
  "capabilities": []
}
```

| Field | Rule |
|-------|------|
| `id` | 1–64 chars, unique across installed plugins — the node's `plugin_id` references it |
| `abi_version` | `1` for engines, `2` for modifier/composite |
| `kind` | `"engine"` \| `"modifier"` \| `"composite"` — modifier/composite require abi 2 |
| `params[].type` | `"number"` \| `"boolean"` \| `"enum"` \| `"vec3"` \| `"text"` — rendered generically by the params panel |
| `params[].live` | `true` = editable while the move plays |
| `params` enum | requires a non-empty `options` list; `min` must be `< max` |
| `capabilities` | host powers (audio, osc_in…) — **none are granted in ABI v1/v2**, keep it empty |

Param keys must be unique. The panel renders `label` or falls back to the
key. Operators see exactly what you declare — there is no hidden wiring.

## ABI v2 — modifiers and composites

An engine is a pure `f(t)` source. Two more kinds wrap or combine
existing trajectories — the host writes the upstream position(s) into a
memory buffer before each call (no host callback, the guest stays
import-free) and the SDK macro reads them for you:

```rust
use stagespace_plugin_sdk::{get_f64, stagespace_plugin_modifier};

// kind: "modifier" — exactly 1 trajectory input (port `in`), like Scale/Offset.
fn position(t: f64, i: usize, n: usize, d: f64, params: &serde_json::Value,
            input: (f64, f64, f64)) -> (f64, f64, f64) {
    let amp = get_f64(params, "amp", 0.5);
    (input.0, input.1 + amp * t.sin(), input.2)
}
stagespace_plugin_modifier!(position);
```

```rust
// kind: "composite" — exactly 2 trajectory inputs (ports `a`/`b`), like Mix.
fn position(t: f64, i: usize, n: usize, d: f64, params: &serde_json::Value,
            a: (f64, f64, f64), b: (f64, f64, f64)) -> (f64, f64, f64) { /* … */ }
stagespace_plugin_composite!(position);
```

Arity is strict — a modifier node takes exactly one trajectory input, a
composite exactly two, enforced at graph validation *and* at compile.
Working examples: `plugin-examples/wobble/` (modifier),
`plugin-examples/morph/` (composite), `plugin-examples/lemniscate/` (engine,
with its two-circle figure-∞ `icon.svg`).

## The sandbox — what a plugin cannot do

- **Zero imports.** A module declaring any wasm import is rejected at
  load: no WASI, no filesystem, no network, no host functions. Time
  arrives as the `t` argument; there is no randomness source (seed a
  deterministic PRNG from `t`/`i` if needed).
- **Fuel-metered.** A call exceeding ~100k instructions is killed for
  that frame (zero position) — the audio-rate merge never waits.
- **Memory-capped.** Linear memory is bounded at compile and `memory.grow`
  is limited at runtime — a plugin cannot commit host RAM.
- **Size-capped.** Bundles ≤ 64 MB, wasm ≤ 16 MB, manifest ≤ 256 KB.

## Rules of a good plugin

- **Deterministic** — the same compiled function is sampled by several
  consumers (live 60 FPS worker, UI preview, cue recompiles, overlapping
  crossfades); non-deterministic output shows up as position jumps.
- **No mutable global state** beyond the ABI buffers.
- **Fast** — called at 60 FPS × n_objects.
- **Robust params** — always read through `get_f64`/`get_bool`/`get_str`
  with defaults; keys may be absent (old graphs, unset values).
- **Finite returns** — `NaN`/`inf` is converted to (0,0,0) by the host,
  but it's a bug: fix the math.
- **Palette icon** — optional `icon.svg` bundled with `--icon` (the
  palette falls back to the bare name without it). Simple SVG, light
  strokes read best on the dark palette.

## Testing your plugin

The CLI exercises the real pipeline without the app:

```bash
stagespace-cli "activate-move plugin:myplugin --tracks 1-3; sample --move myplugin-1 --obj 0; stop-all"
```

`sample` prints the trajectory coordinates — iterate on the math before
ever opening the UI. The full author reference lives in
`plugin-sdk/README.md`; the ABI contract and security model are specified
in `docs/design/PLUGINS_WASM.md`.
