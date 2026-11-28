#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf .docs-build target/docs-book
mkdir -p .docs-build/src
cp docs/book/book.toml .docs-build/
cp docs/book/src/SUMMARY.md docs/book/src/introduction.md .docs-build/src/
cp docs/user-manual.md docs/use-cases.md docs/console-integration.md .docs-build/src/
cp -R docs/screenshots .docs-build/src/screenshots
(cd .docs-build && mdbook build --dest-dir ../target/docs-book)
echo "docs book built in target/docs-book"
