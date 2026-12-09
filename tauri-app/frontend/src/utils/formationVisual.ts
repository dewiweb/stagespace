import { toThree } from './coords';

/// État visuel partagé de la formation désignée — calculé par
/// TrajectoryVisualization (sampling offline), lu par le render loop à
/// 60fps. Position en coordonnées Three.js.
export interface OfflineFormationCentroid {
  slotId: string | null;
  position: [number, number, number] | null;
}

export function emptyOfflineFormationCentroid(): OfflineFormationCentroid {
  return { slotId: null, position: null };
}

/// Centroïde live d'une formation : moyenne des positions backend
/// (x, y=depth, z=up) PUIS conversion toThree unique. Extrait en pur
/// pour être testable — le render loop l'inlinait avec la permutation
/// naïve (x, z, y), reliquat pré-T6 qui rendait le centroïde en miroir
/// de la formation (visible dès qu'un move transform décalait en y).
export function liveCentroidToThree(
  pos: Array<{ x: number; y: number; z: number }>,
): [number, number, number] | null {
  if (pos.length === 0) return null;
  const mx = pos.reduce((s, p) => s + p.x, 0) / pos.length;
  const my = pos.reduce((s, p) => s + p.y, 0) / pos.length;
  const mz = pos.reduce((s, p) => s + p.z, 0) / pos.length;
  const [tx, ty, tz] = toThree(mx, my, mz);
  return [tx, ty, tz];
}
