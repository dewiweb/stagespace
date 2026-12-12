/// UX-004/UX-009 — zoom ancré du score. Règle métier : le point d'ancre
/// (souris pour ctrl+molette, curseur de lecture pour les boutons −/+)
/// ne doit pas bouger visuellement pendant le zoom — le réflexe DAW.

/// Choisit l'ancre d'un zoom BOUTON : le curseur de lecture s'il est
/// visible dans le viewport (le regard de l'opérateur y est), sinon le
/// centre du viewport. `viewportX` = position de l'ancre en px écran
/// dans le conteneur — ce que zoomScrollLeft devra restaurer.
export function chooseZoomAnchor(
  cursorMs: number,
  scrollLeft: number,
  clientWidth: number,
  pxPerSec: number,
): { ms: number; viewportX: number } {
  const cursorPx = (cursorMs / 1000) * pxPerSec;
  const viewportX = cursorPx - scrollLeft;
  if (viewportX >= 0 && viewportX <= clientWidth) {
    return { ms: cursorMs, viewportX };
  }
  const centerPx = scrollLeft + clientWidth / 2;
  return { ms: (centerPx / pxPerSec) * 1000, viewportX: clientWidth / 2 };
}

/// scrollLeft à appliquer après un changement de pxPerSec pour que
/// l'ancre `ms` reste à `viewportX` px écran — jamais négatif.
export function zoomScrollLeft(anchorMs: number, viewportX: number, newPxPerSec: number): number {
  return Math.max(0, (anchorMs / 1000) * newPxPerSec - viewportX);
}
