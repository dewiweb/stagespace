# Documentation index

Entry point for all project documentation. Each doc carries a status
banner; the table below summarizes it.

## For users

| Doc | Contents | Status |
|---|---|---|
| `book/` | **The user documentation** — mdBook published to GitHub Pages ([dewiweb.github.io/stagespace](https://dewiweb.github.io/stagespace/)) on every push. All sources are canonical in `book/src/`: `manual/` (§1–13 split per chapter), `appendices/` (A–I), `use-cases.md`, `console-integration.md`, `osc-api.md`, `screenshots/`. Build locally with `../scripts/build-docs.sh` (requires mdBook 0.5.4) | Current — restructured 0.9.0 |
| `book/src/screenshots/` | Real app captures referenced by the manual — regenerate with `node ../scripts/capture-screenshots.mjs` from the repo root while the dev bridge runs (`cargo test --test dev_bridge -- --ignored` in `tauri-app/src-tauri`); pass a regex such as `23-modulation` to refresh one capture | Current |

## For developers

| Doc | Contents | Status |
|---|---|---|
| `../AGENTS.md` | Repo layout, build/test commands, conventions, OSC show control, live-safety | Current — the canonical dev reference |
| `ROADMAP.md` | **The single living roadmap** — merged 1er déc. 2026 from the historical roadmaps; every closed chantier updates it in the same commit | **Current — canonical** |
| `PLUGINS_WASM.md` | WASM plugin host spec: `.ssx` format, ABI v1/v2, security limits | Shipped (v0.5.2) — current spec |
| `gui-refonte-v2.md` | GUI direction: PERFORM/Edit surfaces, Simple/Expert vocabulary | Active direction — supersedes `gui-refactor-plan.md` |
| `dev-plan-spatial.md` | Object-mixing plan around operator phases (boxing/conduite/live) | **Archived** — vision doc; forward items in `ROADMAP.md` |
| `../MANUAL_TESTING.md` | Manual QA checklist (visual, audio, OSC, stability) | Current — graph-editor gestures in `book/src/manual/graph-editor.md` |

## Architecture & research

| Doc | Contents | Status |
|---|---|---|
| `ARCHITECTURE_FUTURE.md` | Hybrid global-graph design (workers + merge + post-process) | **Implemented** — kept as design rationale |
| `ROADMAP_GRAPH_GLOBAL.md` | Phased plan P1–P5 (done) → P6+ (open) | Mostly implemented — design reference; remaining items in `ROADMAP.md` |
| `score-sequencer.md` | Multitrack automation sequencer — the score as ultimate programming level (design, S1–S4) | Design note — supersedes today's rehearsal tape |
| `score-sequencer-plan.md` | Sequencer implementation plan & progress tracker | **Archived** — design reference; real state in `ROADMAP.md` (the doc was partially stale) |
| `RESEARCH_STATE_OF_ART.md` | Software landscape, psychoacoustics, HCI, positioning | Research reference |
| `spatial-object-mixing-study.md` | Positioning study for object-oriented mixing | Reference — rationale for `dev-plan-spatial.md` |

## Audits (snapshots — fixed items aren't re-marked)

| Doc | Contents | Status |
|---|---|---|
| `AUDITS_1.0.md` | Pre-1.0 backend/architecture/UX audits + plan T1–T7 | Snapshot |
| `audit-fresh-eyes-2026-11.md` | Independent 6-reviewer audit, file:line evidence | Snapshot (2026-11-01) |
| `gui-audit.md` + `gui-audit/lot-*.md` | GUI audit, findings F1–F16 / S1–S14 | Snapshot — traceability for `gui-refonte-v2.md` |
| `sanitation-plan.md` | Modularization plan (phases 0–5 + >1200 catch-up) | Largely implemented |
| `gui-refactor-plan.md` | First GUI fix plan | Superseded by `gui-refonte-v2.md` |

## Documentation roadmap

- ~~Post-0.7.0 working documents~~ — **fusionnés dans `ROADMAP.md`**
  (1er déc. 2026) : `post-0.7.0/` reste l'archive du cycle 0.7.x→0.9.x
  (owner audit, roadmap exécutée en 9 lots, backlog e2e).
- ~~Manual / wiki refresh with up-to-date screenshots~~ — **done in
  0.7.0** (captures régénérées, `scripts/capture-screenshots.mjs`
  commité, wiki synchronisé).

## Elsewhere in the repo

- `rust-engines/` — `BENCHMARKS.md`, `CONFIG.md`, `ERROR_HANDLING.md`, `LOGGING.md`, `TESTING.md`
- `plugin-sdk/README.md` — guest SDK + `stagespace-pack` CLI; `plugin-examples/*/README.md` — three worked examples
- `examples/` — `.hfg` show files + `conduite-epilogue.md` walkthrough
- `.devin/rules/` — modularization + Three.js review rules; `.windsurf/rules/context.md` — project genesis
- ~~GitHub wiki~~ — **discontinued** (0.9.0): the mdBook at [dewiweb.github.io/stagespace](https://dewiweb.github.io/stagespace/) is the single canonical user documentation — richer, versioned with the code, impossible to diverge
