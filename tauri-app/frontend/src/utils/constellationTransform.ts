/**
 * constellationTransform — maths pures des verbes à étendue sur une
 * constellation d'objets (multi-sélection). Aucune dépendance three/store
 * — entièrement testable.
 *
 * Le pivot est le centroïde du groupe (arrêté owner — verbes gouvernés
 * par l'étendue du noun). Rotation = yaw dans le plan du plateau (x,y
 * backend — z est la hauteur), indépendant de la caméra (prévisible).
 * Échelle = radiale uniforme depuis le centroïde.
 *
 * Les positions sont des tuples backend [x, y, z] (x=right, y=depth,
 * z=up). La sémantique d'écriture (positions manuelles — la rotation
 * CAPTURE la constellation) relève du hook, pas de ces fonctions.
 */

export type Pos3 = [number, number, number];

/// Centroïde du plateau (x,y) — la rotation/échelle se jouent dans le
/// plan du plateau ; la hauteur moyenne n'est pas pivot (le yaw n'a
/// pas de composante verticale).
export function centroid(positions: Pos3[]): Pos3 {
  const n = positions.length;
  if (n === 0) return [0, 0, 0];
  let x = 0, y = 0, z = 0;
  for (const [px, py, pz] of positions) { x += px; y += py; z += pz; }
  return [x / n, y / n, z / n];
}

/**
 * Rotation yaw autour du centroïde, dans le plan du plateau.
 * angleDeg > 0 = sens trigonométrique dans le plan (x,y) backend.
 * La hauteur z est inchangée — le yaw ne soulève rien.
 */
export function rotateAroundCentroid(positions: Pos3[], center: Pos3, angleDeg: number): Pos3[] {
  const a = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(a), sin = Math.sin(a);
  const [cx, cy] = center;
  return positions.map(([x, y, z]) => {
    const dx = x - cx, dy = y - cy;
    return [
      cx + dx * cos - dy * sin,
      cy + dx * sin + dy * cos,
      z,
    ] as Pos3;
  });
}

/**
 * Échelle radiale uniforme depuis le centroïde — les trois coordonnées
 * (la constellation est un volume, pas seulement une empreinte au sol).
 */
export function scaleAroundCentroid(positions: Pos3[], center: Pos3, factor: number): Pos3[] {
  const [cx, cy, cz] = center;
  return positions.map(([x, y, z]) => [
    cx + (x - cx) * factor,
    cy + (y - cy) * factor,
    cz + (z - cz) * factor,
  ] as Pos3);
}
