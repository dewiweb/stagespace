# Online manual skeleton

Generator decision for the 0.8.0 documentation infrastructure:

- **Chosen: mdBook 0.5.4** — Rust-native, single binary, no additional npm
  dependency tree, good fit for a linear technical manual, and close to the
  Markdown sources that a future in-app help panel can reuse.
- **Rejected for now: VitePress** — richer theming and Vue components, but
  heavier to maintain and less aligned with the repository's Rust/Tauri
  toolchain. Reconsider only if the 0.9.0 documentation book needs highly
  interactive pages.

The exact generator version is pinned. Local builds and CI must both use:

```bash
cargo install mdbook --locked --version 0.5.4
bash scripts/build-docs.sh
```

The generated book is staged in `.docs-build/` and emitted to
`target/docs-book/`; both are build artifacts and must not be committed.
Content restructuring into a real chaptered book is 0.9.0 scope.
