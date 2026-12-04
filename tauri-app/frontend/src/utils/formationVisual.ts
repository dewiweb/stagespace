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
