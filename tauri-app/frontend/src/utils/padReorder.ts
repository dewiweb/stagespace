/// UX-013 — géométrie pure du drag de réorganisation des pads.
/// Row-major grid : l'index d'insertion est la position de la première
/// cellule « après » le curseur en ordre de lecture (ligne puis colonne).
/// Testable sans DOM — les rects sont passés en paramètre.

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

/// Index d'insertion 0..n pour un curseur à (x, y) survolant les cellules
/// `rects` (dans l'ordre visuel row-major du grid).
///
/// - curseur avant le centre horizontal d'une cellule de sa ligne → avant elle
/// - curseur au-dessus d'une ligne → avant la première cellule de cette ligne
///   (fin de ligne précédente = début de la suivante, naturel en row-major)
/// - en dessous de tout → n (fin)
export function insertionIndexForPoint(rects: RectLike[], x: number, y: number): number {
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (y < r.top) return i;
    const inRow = y <= r.top + r.height;
    if (inRow && x < r.left + r.width / 2) return i;
  }
  return rects.length;
}
