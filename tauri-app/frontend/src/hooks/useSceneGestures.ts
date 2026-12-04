import { useCallback, useRef } from 'react';
import { useGraphStore } from '../store/useGraphStore';

interface UseSceneGesturesParams {
  /// De useScenePicking — pick objet (raycast + fallback proximité).
  pickObjectIndexAt: (
    e: { clientX: number; clientY: number },
    opts?: { proximityPx?: number },
  ) => number | null;
  /// De useScenePicking — raycaster NDC + id de zone au point : le
  /// tap-select unifié résout objet d'abord, zone sinon.
  raycastAt?: (e: { clientX: number; clientY: number }) => import('three').Raycaster | null;
  zoneIdAt?: (r: import('three').Raycaster) => string | null;
  /// Clic-droit tap sur un objet — le parent ouvre le menu contextuel
  /// (Release/Park/Copy/Paste position). Release instantané = Ctrl+clic.
  onObjectContextMenu?: (obj: number, x: number, y: number) => void;
  /// Clic-droit tap sur une zone — menu contextuel zone (Edit/Enable/
  /// Remove). Même résolution que le tap-select : l'objet prime, la zone
  /// ne reçoit le menu que si aucun objet n'est visé.
  onZoneContextMenu?: (zoneId: string, x: number, y: number) => void;
}

/**
 * Gestes transverses du viewer 3D — au niveau conteneur :
 * - clic-droit SANS drag = menu contextuel de l'objet (Release en 1er item)
 * Le tap gauche (sélection / Ctrl+release / tap-à-vide) a migré dans
 * l'épine d'input (useInputSpine — reboot tranche 1) qui possède tout
 * l'input du neutre ; les modes interactifs gèrent leurs propres clics.
 * Le clic-droit se distingue du drag par déplacement <6px et durée <500ms
 * (le contexte natif est supprimé globalement dans App.tsx).
 */
export function useSceneGestures({ pickObjectIndexAt, raycastAt, zoneIdAt, onObjectContextMenu, onZoneContextMenu }: UseSceneGesturesParams) {
  const rightDownRef = useRef<{ x: number; y: number; t: number } | null>(null);

  const handleScenePointerDown = useCallback((e: React.PointerEvent) => {
    if (e.button === 2) rightDownRef.current = { x: e.clientX, y: e.clientY, t: Date.now() };
  }, []);

  const handleScenePointerUp = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 2) return;
      const d = rightDownRef.current;
      rightDownRef.current = null;
      if (!d) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || Date.now() - d.t > 500) return;
      const idx = pickObjectIndexAt(e, { proximityPx: 40 });
      if (idx !== null) {
        onObjectContextMenu?.(idx, e.clientX, e.clientY);
      } else if (raycastAt && zoneIdAt) {
        const r = raycastAt(e);
        const zid = r ? zoneIdAt(r) : null;
        if (zid) onZoneContextMenu?.(zid, e.clientX, e.clientY);
      }
    },
    [pickObjectIndexAt, raycastAt, zoneIdAt, onObjectContextMenu, onZoneContextMenu],
  );

  // Assign — clic sur un objet = toggle de sa track via la même source de
  // vérité que la TrackGrid (toggleTrackSelection → sélection + Objects
  // node + slot en édition : pas de chemin parallèle).
  const handleAssignDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0) return; // clic droit = release, pas assign
      const idx = pickObjectIndexAt(e, { proximityPx: 40 });
      if (idx === null) return;
      const s = useGraphStore.getState();
      const trackId = s.holProject?.tracks[idx]?.id ?? s.manualOscIds[idx] ?? idx + 1;
      s.toggleTrackSelection(trackId);
    },
    [pickObjectIndexAt],
  );

  return { handleScenePointerDown, handleScenePointerUp, handleAssignDown };
}
