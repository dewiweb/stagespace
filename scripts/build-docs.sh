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
# All sources are canonical in docs/book/src/ — no staging copy.
rm -rf target/docs-book
(cd docs/book && mdbook build --dest-dir ../../target/docs-book)
echo "docs book built in target/docs-book"
