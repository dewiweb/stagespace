#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
REQUIRED_MDBOOK_VERSION="0.5.4"
if ! command -v mdbook >/dev/null 2>&1; then
  echo "mdbook $REQUIRED_MDBOOK_VERSION is required — install with: cargo install mdbook --locked --version $REQUIRED_MDBOOK_VERSION" >&2
  exit 1
fi
MDBOOK_VERSION="$(mdbook --version | awk '{print $2}' | sed 's/^v//')"
if [ "$MDBOOK_VERSION" != "$REQUIRED_MDBOOK_VERSION" ]; then
  echo "mdbook $REQUIRED_MDBOOK_VERSION required, found $MDBOOK_VERSION" >&2
  exit 1
fi
rm -rf .docs-build target/docs-book
mkdir -p .docs-build/src
cp docs/book/book.toml .docs-build/
cp docs/book/src/SUMMARY.md docs/book/src/introduction.md .docs-build/src/
cp docs/user-manual.md docs/use-cases.md docs/console-integration.md docs/osc-api.md .docs-build/src/
cp -R docs/screenshots .docs-build/src/screenshots
(cd .docs-build && mdbook build --dest-dir ../target/docs-book)
echo "docs book built in target/docs-book"
