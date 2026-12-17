# AGENTS.md — Stagespace

## Project Overview

Stagespace is a real-time spatial trajectory engine for OSC-controlled audio sources.
Architecture: Rust engines + Tauri shell + React/TypeScript frontend.

## Session continuity — context budget is NOT a constraint

**Never treat context size or remaining token budget as a reason to defer,
rush, or wrap up work.** At end of context, a memory/summary is created
automatically and the work continues directly in a follow-up session within
the same chat — the handoff is seamless by design. Therefore:

- Do NOT warn about "session endings", recommend "fresh sessions", or
  consign work to a next session because of token budget.
- Do NOT compress or skip verification, tests, or documentation to fit a
  perceived budget.
- Plan the work by its own logic (roadmap order, tranche size, quality
  gates) — the continuity mechanism handles the rest.

## Repository Layout

```
stagespace/
├── rust-engines/          # Core Rust library (engines, runtime, compiler, merge)
│   └── src/plugins/       # WASM plugin host (.ssx bundles, wasmtime, registry)
├── plugin-sdk/            # Guest SDK + stagespace-pack CLI (.ssx packer)
├── plugin-examples/       # Example plugins (lemniscate — wasm32-unknown-unknown)
├── tauri-app/
│   ├── src-tauri/         # Tauri backend (Rust commands, AppState, IPC)
│   └── frontend/          # React + TypeScript + Vite frontend
├── .github/workflows/     # CI pipeline
└── AGENTS.md              # This file
```

## Prerequisites

- **Rust**: stable toolchain (1.88+)
- **Node.js**: 24+ (`.nvmrc` — identique à la CI `setup-node`)
- **System deps (Linux)**: `libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libasound2-dev patchelf` (`libasound2-dev` required by `cpal`/`alsa-sys` for native audio capture)

## Build Commands

### Rust engines (core library)

```bash
cd rust-engines
cargo build              # Build
cargo test --lib         # Run tests (690 tests, incl. ts-rs export tests)
cargo clippy --all-targets -- -D warnings  # Lint (CI: --all-targets inclut tests/benches)
cargo fmt -- --check     # Format check
```

### Tauri backend

```bash
cd tauri-app/src-tauri
cargo build              # Build
cargo test --lib         # Run tests (164 tests)
cargo clippy --all-targets -- -D warnings  # Lint (CI: --all-targets inclut tests)

# Bridge — backend over HTTP/SSE for a plain browser, two modes:
#   headless test : cargo test --test dev_bridge -- --ignored
#   in-app remote : STAGESPACE_BRIDGE_BIND=0.0.0.0:4173 npm run tauri dev
# then http://<host>:4173/ — the bridge serves the frontend dist itself
# (single URL; ?bridge= still supported) — docs/dev-bridge.md
```

### CLI (workflow testing tool)

```bash
cd tauri-app/src-tauri
cargo build --bin stagespace-cli                    # Build CLI
cargo clippy --bin stagespace-cli -- -D warnings    # Lint CLI
bash tests/e2e_cli_test.sh                          # Run E2E workflow tests (~100 assertions)

# Usage
./target/debug/stagespace-cli "templates"                                          # List templates
./target/debug/stagespace-cli "activate-move circle --tracks 1-5; sample --move circle-1 --obj 0; stop-all"
./target/debug/stagespace-cli --file script.txt                                    # Run from file
./target/debug/stagespace-cli                                                       # Interactive REPL
```

### Frontend

```bash
cd tauri-app/frontend
npm install              # Install deps
npm run dev              # Dev server (Vite)
npm run build            # Production build (tsc + vite build)
npm test                 # Run tests (1568 tests, vitest)
npm run contracts        # Regenerate TS types from Rust (ts-rs → src/types/generated/)
npm run test:watch       # Watch mode
npx tsc -b               # Type check (build mode — `tsc --noEmit` is vacuous on the solution-style root tsconfig)
```

### WASM plugins (.ssx)

Third-party node types ship as `.ssx` bundles (zip: `manifest.json` +
`module.wasm` + optional `icon.svg`) loaded at runtime — no app rebuild.

- **Host** — `rust-engines/src/plugins/` (wasmtime, registry, loader).
  Tests: `cargo test --lib plugin_tests` (WAT modules inline, no wasm32
  toolchain needed) — the committed fixture
  `rust-engines/tests/fixtures/lemniscate.ssx` proves the real pipeline
  (`real_ssx_fixture_executes`).
- **ABI** — v1: engines only, zero-import sandbox, static buffers
  (`plugin_params_ptr`/`plugin_result_ptr`/`plugin_position`, fuel +
  memory caps). v2 adds `kind: "modifier" | "composite"` with upstreams
  passed via `plugin_inputs_ptr` (no host callback). Full spec:
  `docs/design/PLUGINS_WASM.md`.
- **Guest SDK** — `plugin-sdk/` (`stagespace_plugin!(fn)` macro, zero
  native deps) + `stagespace-pack` packer:
  `cargo build --manifest-path plugin-sdk/Cargo.toml --features packer --bin stagespace-pack`
- **Examples** — `plugin-examples/{lemniscate,morph,wobble}`:
  `cargo build --release --target wasm32-unknown-unknown --manifest-path plugin-examples/<name>/Cargo.toml`
  then `stagespace-pack manifest.json target/wasm32-unknown-unknown/release/<name>.wasm -o <name>.ssx [--icon icon.svg]`.
  The lemniscate example carries an `icon.svg` (rendered in the node
  palette) — refresh the committed fixture copy after repacking.
- **CI** — job `plugin-examples-wasm` builds all examples for wasm32 and
  validates the manifests, so the guest SDK cannot bit-rot behind the
  precompiled fixtures.
- **Runtime folder** — users drop `.ssx` files in the plugins dir shown
  in the palette (scan is UI-triggered, errors surface as toasts);
  `import_plugin` validates before copying (duplicate-id refusal,
  symlink protection).

### Example shows are GENERATED artifacts — never hand-edit

`examples/full-feature-show.hfg` is produced byte-exact by
`cd tauri-app/frontend && npm run generate:example` (script
`scripts/generate-example-show.ts`). To change the show, edit the generator
and regenerate — the drift test in `exampleShow.test.ts` fails CI otherwise.
The backend test `example_show_tests::all_slot_engines_produce_movement`
(tauri `--lib` suite) compiles every slot graph with the file's pose context
and asserts real movement: run `cargo test --lib` in `tauri-app/src-tauri`
after ANY example-file change, not just the frontend tests.

### Full verification (run before committing)

```bash
# Rust
cd rust-engines && cargo test --lib && cargo clippy --all-targets -- -D warnings && cargo fmt -- --check
# Tauri
cd ../tauri-app/src-tauri && cargo test --lib && cargo clippy --all-targets -- -D warnings && cargo fmt -- --check
# Frontend
cd ../frontend && npm run lint && npm test && npx tsc -b && npm run build
```

## CI

GitHub Actions runs three jobs on push/PR to main:
1. **Rust Engines** — fmt check, clippy (deny warnings), tests
2. **Tauri Backend** — clippy (deny warnings), tests, CLI clippy, E2E CLI workflow tests
3. **Frontend** — tsc, vitest, vite build

See `.github/workflows/ci.yml`.

## Code Conventions

### Rust
- Lock poisoning: use `unwrap_or_else(|e| e.into_inner())` for all Mutex/RwLock accesses
- No `unwrap()` in production code (test modules only)
- Error handling: `crate::error::StagespaceError` enum with `Result<T, StagespaceError>`
- Logging: `crate::logging::log_osc_error()` for OSC errors
- Async Tauri command tests: use `tauri::async_runtime::block_on` inside ordinary `#[test]` functions; no direct Tokio dependency is needed.

### Frontend (TypeScript/React)
- **Namespace boundary** — `obj_index` (0-based position in `osc_ids`) vs `track_id` (the N in `/track/N`) are TWO distinct spaces. Wire/backend speaks `obj_index` everywhere (`manual_positions`, `objectStates`, `emittedPositions`, `anchor_target`, `psn tracker_map`, `/stagespace/position <obj>`); operator UIs speak `track_id` (`slot.trackIds`, `manualOscIds`, `trackpos`). Mandatory conversion at the boundary: `objIdx = manualOscIds.indexOf(trackId)` — never `objectStates[trackId]` (off-by-one for 1-based tracks).
  Exception: `track_positions` (rest positions / origins) is stored **track_id-keyed** — a rest position is an attribute of the object's operator identity, so it survives remapping. All readers resolve `obj → track_id` through the CURRENT `osc_ids` mapping (`track_pos_for_obj` in `state_ops.rs`), never `track_pos[obj]`.
- State management: Zustand with slice pattern (`src/store/slices/`)
- Tests: vitest + jsdom, mocks in `src/test/setup.ts`, helpers in `src/store/__tests__/testHelpers.ts`
- Tauri IPC: use `safeInvoke` from `utils/tauri.ts` (not raw `invoke`)
- No `console.log` in production code (use `console.error` for error paths only)

### Generated contracts (ts-rs)

Wire types shared between Rust and the frontend are generated, not mirrored
by hand. `#[derive(TS)] + #[ts(export)]` on the Rust type emits a `.ts` file
into `tauri-app/frontend/src/types/generated/` (committed). Regenerate after
editing a contract: `npm run contracts` (or `bash scripts/gen_contracts.sh`).
CI fails if the committed files drift from the Rust sources.

## Test Counts

| Suite | Count |
|-------|-------|
| Rust engines | 690 |
| Tauri backend | 164 |
| Frontend (vitest) | 1568 |
| E2E CLI | ~100 assertions |
| **Total** | **~2495** |

## Live Show Safety Features

### Toast Notification System
- All backend command failures surface as toast notifications (bottom-right)
- `toast.error/warning/info/success` helpers in `utils/toast-helpers.ts`
- Sticky toasts (timeout=0) for critical issues like storage full

### OSC Error Monitoring
- `PerfStats.osc_error_rate` tracked in MergeRuntime (packet failures / total)
- Frontend polls `get_perf_stats` every 500ms during playback
- Toast alert when error rate > 5% (shown once per playback session)

### OSC-IN flood protection (noise lane)
- Incoming traffic is routed in three lanes: `/stagespace/*` control (never
  throttled), matched signal (always full rate — delta/velocity aspects need
  every message), unmatched noise (verdicted on first empty scan, then
  sampled at 50 Hz/address, rest dropped for a hash lookup with the mapping
  scan skipped)
- Verdicts are invalidated on ANY mapping mutation and bounded (2048, amortized reset); they survive port rebinds
- Manual injection (`handle_message`, CLI/tests) bypasses the lane entirely
- Visibility: `noise_dropped` + `top_noise` (top 8 offending addresses) in
  `OscInStatsSnapshot` — use it to diagnose a flooding spatializer/console

### OSC-OUT delta-send (positions + channels)
- Outgoing emission is delta-filtered: a packet goes out only if the object
  moved (>1 mm since last SENT position — slow drift accumulates), or a
  channel changed, or the ~1 s heartbeat is due (full state re-send — a
  restarted renderer rediscovers everything without intervention)
- A static held/manual object costs ~1 packet/s instead of 60 — a 24-object
  static scene emits ~24 packets/s instead of 1440. Moving objects always
  emit at full frame rate

### Cue Recall Atomicity
- `recall_in_progress: AtomicBool` in AppState prevents concurrent recalls
- RAII `RecallGuard` ensures flag is cleared even on panic
- Frontend `isRecalling` state also blocks double-clicks in UI

### OSC Config Lock
- `setOscAddress/Port/Profile/InPort` check `movements.length > 0` before applying
- Warning toast shown if user tries to change config during playback

### Storage Safety
- `safeSetItem` in `utils/safeStorage.ts` wraps localStorage with quota error detection
- Sticky toast on `QuotaExceededError` — warns user to export immediately

### Keyboard Shortcuts (Live)
- `Space` — play/stop selected move
- `Enter` — GO : advance setlist (crossfade to next move)
- `Shift+Enter` — RECALL next cue (kills all moves + respawns snapshot)
- `Backspace` — previous cue (recall)
- `Esc` — Panic (stop all + send origin positions)
- `?` — keyboard shortcuts cheatsheet
- `Ctrl+Z` / `Ctrl+Y` — Undo/Redo (move graph; also Ctrl+Shift+Z)
- `Ctrl+S` / `Ctrl+O` / `Ctrl+N` — Save / Load / New show (.hfg) — fire even while typing (desktop convention), blocked while a modal is open; New show arms a confirm modal
- Cue list: click = arm, double-click = recall (no single-click scene kill)
- Shortcuts disabled when typing in input fields (except Esc, Ctrl+S, Ctrl+O)

## OSC Show Control (`/stagespace/*`)

Reserved OSC-IN prefix, intercepted in `osc_receiver::handle_packet` BEFORE
user mappings (these messages never reach mappings or `last_by_address`).
Backend only routes: parsed command → `show-control` event → frontend
dispatches to the same functions as the keyboard shortcuts (`liveActions.ts`).

| Address | Action | Shortcut |
|---------|--------|----------|
| `/stagespace/go` | setlist GO | Enter |
| `/stagespace/cue/next` | recall next cue | Shift+Enter |
| `/stagespace/cue/prev` | recall previous cue | Backspace |
| `/stagespace/cue/recall <n> [fade]` | recall cue by `cue_number` (string/num, fallback 1-based index); `fade` overrides the stored fade | — |
| `/stagespace/panic` | panic (stop all + origins) | Esc |
| `/stagespace/stop` | stop all moves | — |
| `/stagespace/timecode <s|"HH:MM:SS:FF">` | TC chase (fps 24/25/30, default 25, `set_timecode_fps`) | — |
| `/stagespace/timecode/chase <0|1>` | chase TC on/off (cues) | — |
| `/stagespace/score/chase <0|1>` | score transport chases incoming TC (locate/rebase/auto-start on rolling TC) | — |
| `/stagespace/timecode/fps <n>` | fps of the TC string format | — |
| `/stagespace/cue/arm <n>` | arm a cue without firing it (console model) | — |
| `/stagespace/cue/go` | fire the armed cue (or the next one if none armed) | — |
| `/stagespace/macro <name> <v>` | global macro: speed, scale, shift_x/y/z, yaw, pitch, roll, radius_scale, height_offset | — |
| `/stagespace/positions` | dump emitted positions → `/stagespace/pos/state <obj> <x> <y> <z>` per object (backend-direct, no webview) | — |
| `/stagespace/arm` | re-arm OSC output (leaves dry-run) | — |
| `/stagespace/disarm` | dry-run — everything runs, nothing goes out to the renderer | — |
| `/stagespace/status` | force re-send of cue feedback to the controller | — |
| `/stagespace/park <obj>` | freeze an object (survives Full/Tracking recalls, panic, arm) | — |
| `/stagespace/unpark <obj>` | unfreeze the object | — |
| `/stagespace/slot <n>` | play the slot of `oscIndex` n (busking, slot fade_in) | — |
| `/stagespace/slot/stop <n>` | stop slot n (slot fade_out) | — |
| `/stagespace/solo <n>` | fade-out all other slots then play n | — |
| `/stagespace/unsolo` | replay the slots stopped by the last solo (restore) | — |
| `/stagespace/position <obj> <x> <y> <z>` | manual position of an object (operator takeover) | — |
| `/stagespace/position/clear <obj>` | remove the manual position | — |
| `/stagespace/position/clearall` | all manual positions | — |
| `/stagespace/trackpos <track> <x> <y> <z>` | origin position of a track (where panic returns it) | — |
| `/stagespace/pose/capture <name> [track…]` | capture live positions into a named pose (all known tracks if none passed) | — |
| `/stagespace/pose/snap <name>` | instant pose recall (manual positions, partial — untouched tracks don't move) | — |
| `/stagespace/pose/list` | dump poses → `/stagespace/pose/state <name> <ntracks>` per pose (backend-direct) | — |
| `/stagespace/view <atelier\|conduite\|jeu>` | switch the operator surface | — |
| `/stagespace/show/load <path.hfg>` · `/stagespace/load` | load a show file from the STAGESPACE machine's disk | — |
| `/stagespace/soundcheck [start\|stop\|next\|prev]` | cyclic per-track probe (spatial identification); default `start` | — |
| `/stagespace/throw <obj> <vx> <vy> <vz>` | ballistic grab & throw — initial velocity (m/s), damped to rest | — |
| `/stagespace/spatial <k>` | spatial compressor: `k<1` tightens the field, `k>1` expands it | — |
| `/stagespace/attention <obj>` · `/stagespace/attention/clear` | freeze all other objects (change blindness) / release stasis | — |
| `/stagespace/gesture <name> [strength]` | composed gesture `explode`/`converge`/`orbit`/`front` — per-object ballistic velocity | — |
| `/stagespace/rehearsal <record\|stop\|play\|clear>` · alias `/stagespace/record` | timestamped busking-capture tape, replayable | — |
| `/stagespace/pose/capture <name> [track…]` · `/pose/snap <name>` · `/pose/goto <name> [dur]` · `/pose/list` | position presets — capture, instant recall, animated ramp (oneshot+hold), dump | — |
| `/stagespace/cue/disarm` | un-arm the armed cue (explicit inverse — `/disarm` is the OSC-output dry-run, do not confuse) | — |
| `/stagespace/release <obj>` | unified release — whatever the object's state commands (manual/hold→clear, park→unpark, attention stasis→lift) | — |
| `/stagespace/clear` | whole-programmer clear — positions + held zones/mods/channels + attention stasis; park ALWAYS survives | — |
| `/stagespace/cmd <line>` | command-console passthrough — the line is dispatched by the console grammar (full coverage incl. store/update/zone/mod); echo not returned but visible in the line; machine commands skip operator history | — |

### "Continuous" semantics (per-move)

Each move/slot carries two flags (Playback tab: `End`, `Anchor`):

- **`End: hold`** — the last emitted positions are written as manual
  positions ("held"): the object stays where the move left it
  (`revert` returns it to its track origin). Applies identically at
  natural end AND on operator stop — "stop = apply the declared end".
  A hold move never runs the radial fade-out contraction: hold means
  freeze in place, not collapse to the anchor. Panic bypasses end_mode
  unconditionally (`deactivate_all_moves honor_end_mode=false`).
- **`Anchor: current`** — at spawn, each object captures its last
  emitted position as anchor (`delta = captured − traj(0)`): the move
  starts from where the object is, no jump — move→move chaining.
- **Held = ephemeral memory, not a pinned position** — `register_move`
  consumes `held_objects` markers for its tracks (the anchor capture
  already read them via `last_position`), so a new move overrides the
  memory instead of being frozen by it. Operator `manual` positions
  (no held marker) are never consumed.

Combined: `hold` freezes the object at `f(T)`, `current` on the next
move continues from that point — "release/peg-out" console semantics.

### Transform model (two composing scopes, since 0.8.0)

Transforms exist at BOTH scopes, composing per frame — worker local first,
then merge world:

- **Move transform (per-move)** — each worker owns its `MacroState`
  (speed, scale, shift, rotation) applied in LOCAL space by
  `move_transform`: scale/rotation pivot around the trajectory center,
  shift repositions the move in world space. Stored in `slot.macros`,
  seeded at spawn (`SpatialMacroInit` — `spec_from_request` reads them
  from the animation payload), live-editable while playing via
  `update_animation_state` (Inspector hot-swap) or `set_move_macro`
  (slot macros write-through). Captured per-move in cue snapshots
  (`MoveSnapshot.macros`) and restored at recall.
- **Global transform (merge)** — scale/shift/rotation + radius_scale/
  height_offset applied in WORLD space after the merge, pivot = scene
  origin. One control surface (`GlobalTransformSurface`) everywhere:
  Inspector, LiveDrawer global scope, ViewerToolbar. Writes the `macros`
  store + `pushMacrosToRuntime` — immediate effect on ALL playing moves.

The UX distinction is deliberate and must be preserved: "Move transform"
(this move only, around its own center) vs "Global transform" (whole
scene, around the scene origin). radius_scale/height_offset remain
global-only (not carried by MoveMacros/SpatialMacroInit).

Rejection & feedback: commands refused while `isRecalling` or on unknown
cue/slot get `/stagespace/nack <reason>` back to the sender (`busy:…`,
`not-found:…`) — slot commands during a recall are nacked rather than
orphaned. Every accepted command gets `/stagespace/ack <addr>`; the 4 most
recent controllers also receive `/stagespace/cue/current <n> <name>` and
`/stagespace/cue/next <n> <name>` after each cue change
(`send_show_feedback`).

Cue fields (`Cue`): `mode` (Full|Tracking), `scope` (8 category flags),
`pre_wait`, `follow`, `timecode`. Tracking cues merge channels/positions
(never clear-all), never stop unlisted moves; TC-fired recalls skip pre_wait.

## Linux machine quirks (this dev machine)

- **`gh` is a snap**: snaps get a private `/tmp` invisible from the host —
  any `--notes-file`/`--body-file` path under `/tmp` fails with a confusing
  "no such file" even though the file exists. Pass files from the home
  directory instead (e.g. `~/release-notes.md`) for `gh release create/edit`.

## Windows machine quirks (this dev machine)

- **Node/npm**: Git Bash shims in `AppData/Roaming/npm` are broken — use
  `export PATH="/c/Program Files/nodejs:$PATH"` then `node`/`npm.cmd` directly.
- **mdbook 0.5.4**: prebuilt binary at `.scratch/mdbook-bin/mdbook.exe` (not
  in PATH). `--dest-dir` resolves relative to CWD — run from `docs/book/`:
  `(cd docs/book && ../../.scratch/mdbook-bin/mdbook.exe build --dest-dir ../../target/docs-book)`.
  The canonical recipe is `scripts/build-docs.sh` (expects mdbook in PATH).
- **Windows test binaries** (RESOLVED 2026-12-03): test/libtest binaries used to
  crash at load with STATUS_ENTRYPOINT_NOT_FOUND — tauri-build links the comctl32
  v6 manifest only into bins (tauri#13419); fixed in `src-tauri/build.rs` via
  `embed_resource::compile_for_everything` + `windows-app-manifest.{xml,rc}`.
  Backend tests DO run on this machine (`cargo test --lib` — 148 tests).
  Remove the workaround when tauri-build > 2.6.3 ships upstream PR #16320.
  Recompiling `dev_bridge` is safe again (it's a tests/ binary, also covered).
- **Frontend dist**: the bridge serves `tauri-app/frontend/dist` from disk —
  rebuild (`npm run build`) after any frontend change or captures show a stale UI.
- **Winsock propagates non-blocking mode**: sockets accepted from a
  non-blocking listener INHERIT non-blocking mode on Windows (unlike Unix).
  The dev bridge resets accepted sockets to blocking — without it, reads on
  segmented requests return WouldBlock mid-parse and the connection dies
  (the "Failed to fetch" IPC-loss bug, fixed 2026-12-18 — keep-alive is
  now real in `bridge_server.rs`, one loop per connection).
- **Screenshot captures**: `node scripts/capture-screenshots.mjs [regex]` from
  repo root with the bridge running; `window.__live`/`?score-demo` are DEV-only
  (absent from the prod dist) — seed via `set_show_snapshot` IPC instead.
- **OSC-IN test**: UDP 8001; under Git Bash use `MSYS_NO_PATHCONV=1` for
  `/stagespace/...` addresses in scripts.
