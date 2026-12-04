import { DRAG_THRESHOLD_PX, OBJ_PROXIMITY_PX } from '../utils/interactionConstants';
import { useCallback, useRef } from 'react';import { useGraphStore } from '../store/useGraphStore';
import { doClearPosition } from '../utils/liveActions';
import { useCameraGestures } from './useCameraGestures';
import type { MutableRefObject } from 'react';
import * as THREE from 'three';
import { toThree } from '../utils/coords';
import { zoneCenter } from '../utils/zoneMenuItems';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

interface UseSceneGesturesParams {
  /// De useScenePicking — pick objet (raycast + fallback proximité).
  pickObjectIndexAt: (
    e: { clientX: number; clientY: number },
    opts?: { proximityPx?: number },
  ) => number | null;
  /// Refs scène — caméra unifiée + marquee en mode neutre (VI4c phase 2).
  cameraRef: MutableRefObject<THREE.PerspectiveCamera | null>;
  controlsRef: MutableRefObject<OrbitControls | null>;
  containerRef: MutableRefObject<HTMLDivElement | null>;
  objectsRef: MutableRefObject<THREE.Object3D[]>;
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
export function useSceneGestures({ pickObjectIndexAt, raycastAt, zoneIdAt, onObjectContextMenu, onZoneContextMenu, cameraRef, controlsRef, containerRef, objectsRef }: UseSceneGesturesParams) {
  const leftDownRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const rightDownRef = useRef<{ x: number; y: number; t: number } | null>(null);
  // Marquee neutre (VI4c) — même machine qu'en manipulate : pending au
  // down à vide, active au-delà du seuil, capture à la clôture.
  const marqueeRef = useRef<{ x0: number; y0: number; active: boolean; pending: boolean }>({ x0: 0, y0: 0, active: false, pending: false });
  const marqueeDivRef = useRef<HTMLDivElement | null>(null);
  const camGestures = useCameraGestures({ cameraRef, controlsRef, containerRef });

  const neutralActive = () => {
    const s = useGraphStore.getState();
    return !s.manipulateMode && !s.drawMode && !s.assignMode;
  };

  const handleScenePointerDown = useCallback((e: React.PointerEvent) => {
    // Caméra d'abord (VI1/VI4c) — en mode neutre aussi : orbite middle/alt,
    // pan right-drag. Si la caméra possède le geste, rien d'autre ne s'arme.
    if (neutralActive() && camGestures.tryStart(e)) return;
    if (e.button === 0) {
      leftDownRef.current = { x: e.clientX, y: e.clientY, t: Date.now() };
      // Marquee — armé seulement à vide (pas d'objet sous le down) et hors
      // alt (orbite). La désignation est le verbe primaire du bouton gauche.
      if (neutralActive() && !e.altKey) {
        const idx = pickObjectIndexAt(e, { proximityPx: OBJ_PROXIMITY_PX });
        if (idx === null) {
          marqueeRef.current = { x0: e.clientX, y0: e.clientY, active: false, pending: true };
          try {
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
          } catch {
            // pointeur inactif — pas bloquant
          }
        }
      }
    }
    if (e.button === 2) rightDownRef.current = { x: e.clientX, y: e.clientY, t: Date.now() };
  }, [camGestures, pickObjectIndexAt]);

  // Suivi — caméra en priorité, puis rectangle du marquee.
  const handleScenePointerMove = useCallback((e: React.PointerEvent) => {
    if (neutralActive() && camGestures.move(e)) return;
    const m = marqueeRef.current;
    if (!m.pending && !m.active) return;
    const container = containerRef.current;
    if (!container) return;
    if (m.pending) {
      if (Math.hypot(e.clientX - m.x0, e.clientY - m.y0) < DRAG_THRESHOLD_PX) return;
      m.pending = false;
      m.active = true;
    }
    const rect = container.getBoundingClientRect();
    let div = marqueeDivRef.current;
    if (!div) {
      div = document.createElement('div');
      div.style.cssText = 'position:absolute;pointer-events:none;border:1px solid var(--color-stagespace-accent,#3b82f6);background:rgba(59,130,246,0.12);z-index:30;display:none';
      container.appendChild(div);
      marqueeDivRef.current = div;
    }
    const x0 = m.x0 - rect.left, y0 = m.y0 - rect.top;
    const x1 = e.clientX - rect.left, y1 = e.clientY - rect.top;
    div.style.display = 'block';
    div.style.left = `${Math.min(x0, x1)}px`;
    div.style.top = `${Math.min(y0, y1)}px`;
    div.style.width = `${Math.abs(x1 - x0)}px`;
    div.style.height = `${Math.abs(y1 - y0)}px`;
  }, [camGestures, containerRef]);

  const handleScenePointerUp = useCallback(
    (e: React.PointerEvent) => {
      if (e.button === 2) {
        if (neutralActive()) camGestures.end(e);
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
        if (neutralActive()) camGestures.end(e);
        // Clôture du marquee — capture sans occlusion (convention DCC,
        // portée du manipulate) ; clic à vide sans drag = purge explicite.
        const m = marqueeRef.current;
        if (m.pending || m.active) {
          marqueeRef.current = { x0: 0, y0: 0, active: false, pending: false };
          if (marqueeDivRef.current) marqueeDivRef.current.style.display = 'none';
          const s = useGraphStore.getState();
          if (m.active) {
            const camera = cameraRef.current;
            const container = containerRef.current;
            if (camera && container) {
              const rect = container.getBoundingClientRect();
              const minX = Math.min(m.x0, e.clientX), maxX = Math.max(m.x0, e.clientX);
              const minY = Math.min(m.y0, e.clientY), maxY = Math.max(m.y0, e.clientY);
              const inside = new Set<number>();
              objectsRef.current.forEach((obj, i) => {
                if (!obj.visible) return;
                const p = obj.position.clone().project(camera);
                if (p.z < -1 || p.z > 1) return;
                const sx = rect.left + ((p.x + 1) / 2) * rect.width;
                const sy = rect.top + ((1 - p.y) / 2) * rect.height;
                if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) inside.add(i);
              });
              // Zones — capture par projection du centre (sphere center,
              // box midpoint) : même convention sans occlusion (VI4c ph3).
              const insideZones = new Set<string>();
              for (const z of s.zones) {
                const c = zoneCenter(z);
                if (!c) continue;
                const [tx, ty, tz] = toThree(c[0], c[1], c[2]);
                const p = new THREE.Vector3(tx, ty, tz).project(camera);
                if (p.z < -1 || p.z > 1) continue;
                const sx = rect.left + ((p.x + 1) / 2) * rect.width;
                const sy = rect.top + ((1 - p.y) / 2) * rect.height;
                if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) insideZones.add(z.id);
              }
              // Shift = union avec l'existant (modèle draw CP), sinon remplacement.
              if (e.shiftKey) {
                const union = new Set(s.manipSelection);
                inside.forEach((i) => union.add(i));
                s.setManipSelection(union);
                const zunion = new Set(s.zoneSelection);
                insideZones.forEach((z) => zunion.add(z));
                s.setZoneSelection(zunion);
              } else {
                s.setManipSelection(inside);
                s.setZoneSelection(insideZones);
              }
              if (inside.size === 1) s.setSelectedObjIndex([...inside][0]);
            }
          }
          try {
            (e.target as HTMLElement).releasePointerCapture(e.pointerId);
          } catch {
            // capture déjà relâchée — pas bloquant
          }
          return;
        }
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
          // rejoint la sélection transverse (VI4c ph3), même grammaire
          // que les objets : clic = remplacer, shift = toggle.
          const r = raycastAt(e);
          const zid = r ? zoneIdAt(r) : null;
          s.setSelectedZoneId(zid);
          if (zid) {
            if (e.shiftKey) s.toggleZoneSelection(zid);
            else s.setZoneSelection(new Set([zid]));
          } else if (!e.shiftKey) {
            // Clic à vide = purge explicite des DEUX types (convention CAD).
            s.setManipSelection(new Set());
            s.setZoneSelection(new Set());
          }
        } else if (!e.shiftKey) {
          s.setManipSelection(new Set());
          s.setZoneSelection(new Set());
        }
      }
    },
    [pickObjectIndexAt, raycastAt, zoneIdAt, onObjectContextMenu, onZoneContextMenu, camGestures, cameraRef, containerRef, objectsRef],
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

  return { handleScenePointerDown, handleScenePointerUp, handleScenePointerMove, handleAssignDown };
}
