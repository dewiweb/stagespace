import { describe, expect, it } from 'vitest';
import { chooseZoomAnchor, zoomScrollLeft } from '../scoreZoom';

/// Verrous UX-004/UX-009 — zoom ancré : le point sous la souris (ou le
/// curseur de lecture pour les boutons) ne bouge pas visuellement.
describe('scoreZoom — UX-009 zoom ancré', () => {
  it('ancre au curseur de lecture quand il est visible dans le viewport', () => {
    // pxPerSec 60, scrollLeft 200, viewport 800 — curseur à 5000ms = 300px contenu
    // → viewportX 100 (visible) → ancre = curseur
    const a = chooseZoomAnchor(5000, 200, 800, 60);
    expect(a).toEqual({ ms: 5000, viewportX: 100 });
  });

  it('curseur hors viewport à gauche → ancre au centre du viewport', () => {
    // curseur à 1000ms = 60px — scrollLeft 200 → viewportX -140 (invisible)
    // centre : ms au milieu du viewport = (200 + 400)px / 60 * 1000 = 10000ms
    const a = chooseZoomAnchor(1000, 200, 800, 60);
    expect(a).toEqual({ ms: 10000, viewportX: 400 });
  });

  it('curseur hors viewport à droite → ancre au centre', () => {
    // curseur à 20000ms = 1200px — scrollLeft 200 → viewportX 1000 > 800
    const a = chooseZoomAnchor(20000, 200, 800, 60);
    expect(a.viewportX).toBe(400);
  });

  it('zoomScrollLeft conserve le point d\'ancre après zoom avant', () => {
    // ancre 5000ms à viewportX 100, zoom 60→120 : contenu 300→600px,
    // scrollLeft doit passer de 200 à 500 pour que l'ancre reste à x=100
    expect(zoomScrollLeft(5000, 100, 120)).toBe(500);
  });

  it('zoomScrollLeft conserve l\'ancre après zoom arrière', () => {
    // zoom 60→30 : contenu 300→150px, scrollLeft = 150 - 100 = 50
    expect(zoomScrollLeft(5000, 100, 30)).toBe(50);
  });

  it('zoomScrollLeft ne devient jamais négatif', () => {
    expect(zoomScrollLeft(100, 400, 20)).toBe(0);
  });
});
