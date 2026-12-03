/// Centroïde offline du slot édité stoppé — chantier VI2 (revue viewer).
///
/// État visuel transitoire hors React/zustand : recomputé à chaque
/// sampling offline (TrajectoryVisualization), lu à 60fps par le render
/// loop (position du handle) et par le drag (useManipulateMode). Jamais
/// persisté, jamais rendu par React — un module mutable suffit, comme
/// les refs partagées du viewer.
///
/// Coords BACKEND (x, y=depth, z=up) — la conversion three se fait au
/// point d'usage, comme partout (utils/coords).

export interface OfflineCentroid {
  x: number;
  y: number;
  z: number;
}

let centroid: OfflineCentroid | null = null;

export function setOfflineCentroid(c: OfflineCentroid | null): void {
  centroid = c;
}

export function getOfflineCentroid(): OfflineCentroid | null {
  return centroid;
}
