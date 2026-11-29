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

# Version stamp — l'online book suit main en continu : sans révision
# visible, un lecteur ne peut pas savoir si une feature existe dans sa
# release. Injecté post-build dans chaque page (les sources restent
# canoniques — pas de staging). Exact tag si on build une release,
# sinon branche@commit + date.
STAMP_TAG="$(git describe --tags --exact-match 2>/dev/null || true)"
STAMP_COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
STAMP_BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')"
STAMP_DATE="$(date -u +%Y-%m-%d)"
if [ -n "$STAMP_TAG" ]; then STAMP_REF="$STAMP_TAG"; else STAMP_REF="${STAMP_BRANCH}@${STAMP_COMMIT}"; fi
STAMP_HTML="<div style=\"position:fixed;bottom:4px;right:8px;font-size:10px;opacity:.45;z-index:50;pointer-events:none;font-family:monospace\">docs ${STAMP_REF} · ${STAMP_DATE}</div>"
find target/docs-book -name '*.html' -print0 | while IFS= read -r -d '' f; do
  sed -i "s|</body>|${STAMP_HTML}</body>|" "$f"
done
echo "docs book built in target/docs-book (${STAMP_REF})"
