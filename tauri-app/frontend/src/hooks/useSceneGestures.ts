import { DRAG_THRESHOLD_PX, OBJ_PROXIMITY_PX } from '../utils/interactionConstants';
import { useCallback, useRef } from 'react';import { useGraphStore } from '../store/useGraphStore';
import { doClearPosition } from '../utils/liveActions';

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
 * Gestes transverses du viewer 3D — au niveau conteneur, dans TOUS les modes :
 * - clic-gauche SANS drag = sélection de l'objet le plus proche (tap-select,
 *   parité radar — hors modes interactifs qui gèrent leur propre clic)
 * - Ctrl+clic-gauche = release instantané de la position manuelle
 * - clic-droit SANS drag = menu contextuel de l'objet (Release en 1er item)
 * Le clic se distingue du drag par déplacement <6px et durée <500ms
 * (OrbitControls pan/rotate utilisent le drag — le contexte natif est
 * supprimé globalement dans App.tsx).
 */
export function useSceneGestures({ pickObjectIndexAt, raycastAt, zoneIdAt, onObjectContextMenu, onZoneContextMenu }: UseSceneGesturesParams) {
  const leftDownRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const rightDownRef = useRef<{ x: number; y: number; t: number } | null>(null);

  const handleScenePointerDown = useCallback((e: React.PointerEvent) => {
    if (e.button === 0) leftDownRef.current = { x: e.clientX, y: e.clientY, t: Date.now() };
    if (e.button === 2) rightDownRef.current = { x: e.clientX, y: e.clientY, t: Date.now() };
  }, []);

  const handleScenePointerUp = useCallback(
    (e: React.PointerEvent) => {
      if (e.button === 2) {
        const d = rightDownRef.current;
        rightDownRef.current = null;
        if (!d) return;
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > DRAG_THRESHOLD_PX || Date.now() - d.t > 500) return;
        const idx = pickObjectIndexAt(e, { proximityPx: OBJ_PROXIMITY_PX });
        if (idx !== null) {
          onObjectContextMenu?.(idx, e.clientX, e.clientY);
        } else if (raycastAt && zoneIdAt) {
          const r = raycastAt(e);
          const zid = r ? zoneIdAt(r) : null;
          if (zid) onZoneContextMenu?.(zid, e.clientX, e.clientY);
        }
        return;
      }
      if (e.button === 0) {
        const d = leftDownRef.current;
        leftDownRef.current = null;
        // Clic-gauche sans drag SÉLECTIONNE — seulement hors modes
        // interactifs (manipulate drag/assign/draw gèrent leur propre clic).
        if (!d) return;
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > DRAG_THRESHOLD_PX || Date.now() - d.t > 500) return;
        const s = useGraphStore.getState();
        if (s.manipulateMode || s.assignMode || s.drawMode) return;
        const idx = pickObjectIndexAt(e, { proximityPx: OBJ_PROXIMITY_PX });
        // Ctrl+clic = release instantané (parité radar — le clic-droit
        // ouvre désormais le menu, le release y est le 1er item).
        if (e.ctrlKey) {
          if (idx !== null) doClearPosition(idx);
          return;
        }
        // VI4c — convergence sur la sélection transverse : le tap écrit
        // manipSelection (LE set de sélection objets), selectedObjIndex
        // reste la récence inspector. clic = remplacer, shift+clic =
        // toggle — même grammaire qu'en manipulate, la sélection survit
        // aux modes. Clic à vide = purge explicite (convention CAD).
        s.setSelectedObjIndex(idx);
        if (idx !== null) {
          s.setSelectedZoneId(null);
          if (e.shiftKey) {
            s.toggleManipSelection(idx);
          } else {
            s.setManipSelection(new Set([idx]));
          }
        } else if (raycastAt && zoneIdAt) {
          // Pas d'objet sous le clic — une zone peut être visée : elle
          // devient la sélection, exactement comme un objet le serait.
          const r = raycastAt(e);
          const zid = r ? zoneIdAt(r) : null;
          s.setSelectedZoneId(zid);
          if (!zid && !e.shiftKey) s.setManipSelection(new Set());
        } else if (!e.shiftKey) {
          s.setManipSelection(new Set());
        }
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
      const idx = pickObjectIndexAt(e, { proximityPx: OBJ_PROXIMITY_PX });
      if (idx === null) return;
      const s = useGraphStore.getState();
      const trackId = s.holProject?.tracks[idx]?.id ?? s.manualOscIds[idx] ?? idx + 1;
      s.toggleTrackSelection(trackId);
    },
    [pickObjectIndexAt],
  );

  return { handleScenePointerDown, handleScenePointerUp, handleAssignDown };
}
