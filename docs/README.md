# Documentation index

Entry point for all project documentation.

## Layout

```
docs/
├── ROADMAP.md      — the single living roadmap (canonical)
├── EPROUVE.md      — guided owner validation session (the ressenti gate)
├── ROADTRIP.md     — mechanic-proving sessions log (what is implemented, works)
├── UX-AUDIT.md     — expectation-first gap registry across all interfaces (screenshot-proven)
├── CONTINUITE.md   — session continuity — where the work stands
├── dev-bridge.md   — remote UI / headless bridge how-to
├── README.md       — this index
├── book/           — user documentation (mdBook → GitHub Pages)
├── design/         — design references of living features
├── research/       — positioning studies (the "why" documents)
└── archive/        — audits, snapshots, closed/superseded plans
```

Rule of thumb: **a document lives at root only while it is alive**.
When a feature ships, its design doc stays in `design/` as the reference;
when a plan closes or an audit is acted upon, it moves to `archive/`.

## Living documents

| Doc | Contents | Status |
|---|---|---|
| `ROADMAP.md` | **The single living roadmap** — merged 1er déc. 2026 from the historical roadmaps; every closed chantier updates it in the same commit | **Current — canonical** |
| `EPROUVE.md` | Guided owner validation session — mechanically-proven vs subjective, 6 prioritized blocs | **Current — the open gate** |
| `CONTINUITE.md` | Session continuity — consolidation state, harness reference, session reminders | Current |
| `dev-bridge.md` | Remote UI / headless bridge — backend over HTTP+SSE, LAN/SSH tunnel setup, mechanical éprouvé harness | Current |
| `../AGENTS.md` | Repo layout, build/test commands, conventions, OSC show control, live-safety | Current — the canonical dev reference |
| `../MANUAL_TESTING.md` | Manual QA checklist (visual, audio, OSC, stability) | Current |

## For users

| Doc | Contents | Status |
|---|---|---|
| `book/` | **The user documentation** — mdBook published to GitHub Pages ([dewiweb.github.io/stagespace](https://dewiweb.github.io/stagespace/)) on every push. All sources are canonical in `book/src/`: `manual/` (§1–13), `appendices/` (A–I), `use-cases.md`, `console-integration.md`, `osc-api.md`, `screenshots/`. Build locally with `../scripts/build-docs.sh` (requires mdBook 0.5.4) | Current — restructured 0.9.0 |
| `book/src/screenshots/` | Real app captures — regenerate with `node ../scripts/capture-screenshots.mjs` from the repo root while the dev bridge runs; pass a regex such as `23-modulation` to refresh one capture | Current |

## `design/` — living feature references

| Doc | Contents | Status |
|---|---|---|
| `design/PLUGINS_WASM.md` | WASM plugin host spec: `.ssx` format, ABI v1/v2, security limits | Shipped (v0.5.2) — current spec; forward items in `ROADMAP.md` |
| `design/gui-refonte-v2.md` | GUI direction: PERFORM/Edit surfaces, Simple/Expert vocabulary | Active direction |
| `design/score-sequencer.md` | Multitrack automation sequencer — the score as ultimate programming level (design, S1–S4) | Design note — real implementation state in `ROADMAP.md` |
| `design/position-presets-design.md` | Poses (position presets) — capture/snap/goto design | Shipped — design reference |
| `design/ROADMAP_GRAPH_GLOBAL.md` | Hybrid global-graph phased plan P1–P5 | Implemented — design reference; remaining items in `ROADMAP.md` |
| `design/ARCHITECTURE_FUTURE.md` | Hybrid global-graph design (workers + merge + post-process) | **Implemented** — kept as design rationale |

## `research/` — positioning studies

| Doc | Contents |
|---|---|
| `research/RESEARCH_STATE_OF_ART.md` | Software landscape, psychoacoustics, HCI, positioning |
| `research/spatial-object-mixing-study.md` | Positioning study for object-oriented mixing — rationale of the spatial vision |

## `archive/` — audits, snapshots, closed plans

Fixed items in snapshots aren't re-marked — these documents are frozen
at their date. Forward-looking items all live in `ROADMAP.md`.

| Doc | Contents |
|---|---|
| `archive/post-0.7.0/` | The 0.7.x→0.9.x cycle — owner audit, roadmap executed in 9 lots (the execution model that proved itself), e2e validations, design notes champs de force / zones first-class |
| `archive/dev-plan-spatial.md` | Object-mixing vision plan (boxing/conduite/live axes) — archived at the roadmap merge |
| `archive/score-sequencer-plan.md` | Sequencer implementation tracker — archived (partially stale); real state in `ROADMAP.md` |
| `archive/AUDITS_1.0.md` | Pre-1.0 backend/architecture/UX audits + plan T1–T7 |
| `archive/audit-fresh-eyes-2026-11.md` | Independent 6-reviewer audit, file:line evidence |
| `archive/gui-audit.md` + `archive/gui-audit/lot-*.md` | GUI audit, findings F1–F16 / S1–S14 — traceability for `design/gui-refonte-v2.md` |
| `archive/gui-ergonomics-audit.md` | Ergonomics-focused audit |
| `archive/ux-audit.md`, `archive/ux-audit-2026-11.md` | UX audits |
| `archive/book-audit-veracity.md` | Documentation veracity audit (0.9.0 cycle) |
| `archive/color-harmonization.md` | Viewer color harmonization design+audit |
| `archive/e2e-findings.md` | E2E findings log |
| `archive/sanitation-plan.md` | Modularization plan (phases 0–5) — largely implemented |
| `archive/gui-refactor-plan.md` | First GUI fix plan — superseded by `design/gui-refonte-v2.md` |

## Elsewhere in the repo

- `rust-engines/` — `BENCHMARKS.md`, `CONFIG.md`, `ERROR_HANDLING.md`, `LOGGING.md`, `TESTING.md`
- `plugin-sdk/README.md` — guest SDK + `stagespace-pack` CLI; `plugin-examples/*/README.md` — three worked examples
- `examples/` — `.hfg` show files + `conduite-epilogue.md` walkthrough
- `.devin/rules/` — modularization + Three.js review rules; `.windsurf/rules/context.md` — project genesis
- ~~GitHub wiki~~ — **discontinued** (0.9.0): the mdBook at [dewiweb.github.io/stagespace](https://dewiweb.github.io/stagespace/) is the single canonical user documentation — richer, versioned with the code, impossible to diverge
