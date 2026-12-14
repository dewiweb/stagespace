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
# canoniques — pas de staging). Le numéro de RELEASE est la donnée
# utile — `git describe` la résout : tag exact sur une release, sinon
# vX.Y.Z+N (release de référence + commits depuis) — le lecteur voit
# immédiatement que les docs sont en avance sur sa version. Fallback
# branche@commit si les tags sont indisponibles (shallow clone).
STAMP_COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
STAMP_BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')"
STAMP_DATE="$(date -u +%Y-%m-%d)"
STAMP_DESCRIBE="$(git describe --tags 2>/dev/null || true)"
if [ -n "$STAMP_DESCRIBE" ]; then
  # v1.2.0          → build exact de la release : « v1.2.0 »
  # v1.2.0-5-gabcde → 5 commits après : « v1.2.0+5 »
  if [[ "$STAMP_DESCRIBE" =~ ^(v[0-9]+\.[0-9]+\.[0-9]+)-([0-9]+)-g[0-9a-f]+$ ]]; then
    STAMP_REF="${BASH_REMATCH[1]}+${BASH_REMATCH[2]}"
  else
    STAMP_REF="$STAMP_DESCRIBE"
  fi
else
  STAMP_REF="${STAMP_BRANCH}@${STAMP_COMMIT}"
fi
# Badge pilule — lisible sans être envahissant : la donnée ne sert que
# si on la voit (l'ancien 10px/45% était invisible en pratique).
STAMP_HTML="<div style=\"position:fixed;bottom:8px;right:10px;font-size:11px;z-index:1100;pointer-events:none;font-family:monospace;padding:2px 8px;border-radius:8px;background:rgba(128,128,128,.18);border:1px solid rgba(128,128,128,.35);opacity:.85\">docs ${STAMP_REF} · ${STAMP_DATE}</div>"
find target/docs-book -name '*.html' -print0 | while IFS= read -r -d '' f; do
  sed -i "s|</body>|${STAMP_HTML}</body>|" "$f"
done
echo "docs book built in target/docs-book (${STAMP_REF})"
