import { useCallback } from 'react';
import * as THREE from 'three';
import { useGraphStore } from '../store/useGraphStore';
import { fromThree } from '../utils/coords';

interface UseZoneGesturesParams {
  /// De useScenePicking — raycaster NDC générique.
  raycastAt: (e: { clientX: number; clientY: number }) => THREE.Raycaster | null;
}

/**
 * Geste du mode zone-place — clic sol → pendingZonePoint.
 * L'édition des zones (drag centre, scroll resize) n'habite plus ici :
 * elle est dans le manipulate-mode unifié (useManipulateMode), au même
 * titre que les objets — fin de la double implémentation d'interaction.
 */
export function useZoneGestures({ raycastAt }: UseZoneGesturesParams) {
  // Zone place — clic sur le sol (plan y=0 côté Three = z=0 backend)
  // → enregistre le centre en coords backend pour le formulaire SpatialFX.
  const handleZonePlaceDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0) return; // clic droit = release, pas place
      const r = raycastAt(e);
      if (!r) return;
      const pt = new THREE.Vector3();
      if (!r.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), pt)) return;
      const s = useGraphStore.getState();
      const [bx, by, bz] = fromThree(pt.x, pt.y, pt.z);
      s.setPendingZonePoint([bx, by, bz]);
      s.setZonePlaceMode(false);
    },
    [raycastAt],
  );

  return { handleZonePlaceDown };
}
