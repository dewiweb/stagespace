# Online manual — the book

The user documentation IS this book — published to GitHub Pages
([dewiweb.github.io/stagespace](https://dewiweb.github.io/stagespace/))
by the `docs.yml` workflow on every push touching `docs/`.

## Layout — the repo mirrors the book structure

All sources are canonical here, in `src/` — edit them directly:

| Path | Contents |
|---|---|
| `src/SUMMARY.md` | the book's table of contents — update it when adding/moving a chapter |
| `src/introduction.md` | landing page |
| `src/manual/` | the user manual, one file per chapter (§1–13, surfaces split per sub-page) — numbered automatically by mdBook from the SUMMARY order, do not hardcode numbers in titles |
| `src/appendices/` | appendices A–I — unnumbered *suffix chapters* (bare links in SUMMARY, letters are semantic) |
| `src/use-cases.md` · `console-integration.md` · `osc-api.md` | reference documents, also suffix chapters |
| `src/screenshots/` | real app captures — regenerate with `node scripts/capture-screenshots.mjs` from the repo root while the dev bridge runs |

Links between chapters are plain relative markdown links
(`../manual/gestures.md`) — they work both in the rendered book and when
browsing sources on GitHub. Same for images (`../screenshots/NN.png`).

**SUMMARY gotcha**: part titles (`# …`) are only supported in the
*numbered* region — a part title before suffix (unnumbered, bare-link)
chapters makes them vanish from the toc. Use `---` separators instead.

## Building

The generator version is pinned. Local builds and CI must both use:

```bash
cargo install mdbook --locked --version 0.5.4
bash scripts/build-docs.sh
```

The book is emitted to `target/docs-book/` — a build artifact, never
committed.

## Generator decision (0.8.0)

- **Chosen: mdBook 0.5.4** — Rust-native, single binary, no additional npm
  dependency tree, good fit for a linear technical manual, and close to the
  Markdown sources that a future in-app help panel can reuse.
- **Rejected for now: VitePress** — richer theming and Vue components, but
  heavier to maintain and less aligned with the repository's Rust/Tauri
  toolchain. Reconsider only if the book needs highly interactive pages.
