import { useRef, useCallback, MutableRefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { safeInvoke as invoke } from '../utils/tauri';
import { useGraphStore } from '../store/useGraphStore';
import { throttleTrailingKeyed } from '../utils/throttle';
import { fromThree } from '../utils/coords';
import { doClearPosition } from '../utils/liveActions';
import { GestureSpine, SpineTarget, SpineEffect } from '../utils/gestureSpine';
import { orbitCamera, panCamera } from '../utils/cameraControl';
import { dollyCamera } from '../utils/three';
import { toast } from '../utils/toast-helpers';

interface UseInputSpineParams {
  cameraRef: MutableRefObject<THREE.PerspectiveCamera | null>;
  controlsRef: MutableRefObject<OrbitControls | null>;
  containerRef: MutableRefObject<HTMLDivElement | null>;
  objectsRef: MutableRefObject<THREE.Mesh[]>;
  pickObjectIndexAt: (e: { clientX: number; clientY: number }, opts?: { proximityPx?: number }) => number | null;
  raycastAt: (e: { clientX: number; clientY: number }) => THREE.Raycaster | null;
  zoneIdAt: (r: THREE.Raycaster) => string | null;
  /// Ref partagé avec useManipulateMode — le render loop l'y lit pour
  /// garder les membres visibles pendant le drag. Mutuelle exclusion des
  /// contextes ⇒ jamais de conflit d'écriture.
  draggingSetRef: MutableRefObject<Set<number>>;
}

type ActiveDrag =
  | { kind: 'object'; objectIndex: number; dragSet: Set<number> }
  | { kind: 'orbit' }
  | { kind: 'pan' };

/// Provenances non manipulables (arrêté owner — reboot partie 3) :
/// park survit à tout, freeze est une stase, psn est physiquement
/// réécrit par le tracker dans le même canal — le refus DIT pourquoi.
const LOCKED_PROVENANCES = new Set(['park', 'freeze', 'psn']);
export const lockReason = (prov: string | undefined): string | null =>
  prov === 'park' ? 'parked — unpark first (right-click menu)'
  : prov === 'freeze' ? 'frozen — release attention first'
  : prov === 'psn' ? 'psn-driven — the tracker owns this position'
  : null;

/**
 * useInputSpine — l'épine d'input du neutre (reboot tranche 1).
 *
 * Possède TOUT l'input du neutre : picking au press, arbitrage par cible
 * via la machine pure GestureSpine, dispatch contenu/caméra. Active
 * seulement quand aucun mode n'est armé (draw/assign/manipulate gardent
 * leurs overlays — coexistence transitoire bornée, voir le plan).
 *
 * Règles duales de la machine : le hook ne re-arbitre jamais — il
 * interprète les effets décidés par la machine, et l'identité du geste
 * est figée au seuil (les modificateurs lus en vol sont ignorés).
 */
export function useInputSpine({
  cameraRef,
  controlsRef,
  containerRef,
  objectsRef,
  pickObjectIndexAt,
  raycastAt,
  zoneIdAt,
  draggingSetRef,
}: UseInputSpineParams) {
  const spineRef = useRef<GestureSpine | null>(null);
  if (!spineRef.current) spineRef.current = new GestureSpine();
  const activeDragRef = useRef<ActiveDrag | null>(null);
  // Baseline du drag objet — posée au premier move (pas de saut à
  // l'accroche), même géométrie que le drag manipulate existant :
  // plan face caméra passant par la position courante de l'objet.
  const dragBaselineRef = useRef<{ x: number; y: number; z: number } | null>(null);

  // Drag 3D : un invoke par pointermove saturerait l'IPC — throttle trailing
  // ~33ms, keyed par objectIndex (repris tel quel de useManipulateMode).
  const pushManualPositionThrottled = useRef(
    throttleTrailingKeyed((objectIndex: number, position: [number, number, number]) => {
      invoke('set_manual_position', { objectIndex, position }).catch(console.error);
    }, 33),
  );

  const neutral = () => {
    const st = useGraphStore.getState();
    return !st.drawMode && !st.assignMode && !st.manipulateMode;
  };

  const applySelectionEffect = useCallback((eff: SpineEffect) => {
    const st = useGraphStore.getState();
    switch (eff.type) {
      case 'select-object-exclusive':
        st.setManipSelection(new Set([eff.index]));
        st.setSelectedObjIndex(eff.index);
        st.setSelectedZoneId(null);
        break;
      case 'toggle-object-selection':
        st.toggleManipSelection(eff.index);
        st.setSelectedObjIndex(eff.index);
        st.setSelectedZoneId(null);
        break;
      case 'select-zone':
        st.setSelectedZoneId(eff.id);
        st.setSelectedObjIndex(null);
        st.setManipSelection(new Set());
        break;
      case 'deselect-all':
        st.setManipSelection(new Set());
        st.setSelectedObjIndex(null);
        st.setSelectedZoneId(null);
        break;
      case 'release-object-position':
        doClearPosition(eff.index);
        break;
      default:
        break;
    }
  }, []);

  const beginDrag = useCallback((eff: SpineEffect) => {
    if (eff.type === 'begin-object-drag') {
      const st = useGraphStore.getState();
      // Membre = groupe ; non-membre = l'objet SEUL bouge et la sélection
      // n'est jamais touchée (arrêté owner — le drag ne sélectionne pas).
      const sel = st.manipSelection;
      const dragSet = sel.size > 1 && sel.has(eff.index) ? new Set(sel) : new Set([eff.index]);
      draggingSetRef.current = dragSet;
      activeDragRef.current = { kind: 'object', objectIndex: eff.index, dragSet };
      dragBaselineRef.current = null;
    } else if (eff.type === 'begin-orbit') {
      activeDragRef.current = { kind: 'orbit' };
    } else if (eff.type === 'begin-pan') {
      activeDragRef.current = { kind: 'pan' };
    }
  }, []);

  const endDrag = useCallback(() => {
    activeDragRef.current = null;
    dragBaselineRef.current = null;
    draggingSetRef.current = new Set();
  }, []);

  /// Drag objet — géométrie reprise de useManipulateMode : plan face
  /// caméra passant par la position courante de l'objet saisi, delta
  /// uniforme appliqué à tous les membres (positions relatives
  /// préservées), conversion backend + push throttlé.
  const moveObjectDrag = useCallback((e: { clientX: number; clientY: number }, drag: { objectIndex: number; dragSet: Set<number> }) => {
    const camera = cameraRef.current;
    const container = containerRef.current;
    if (!camera || !container) return;
    const rect = container.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);

    const objPos = objectsRef.current?.[drag.objectIndex]?.position ?? new THREE.Vector3();
    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, objPos);
    const intersection = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(plane, intersection)) return;

    if (dragBaselineRef.current === null) {
      dragBaselineRef.current = { x: intersection.x, y: intersection.y, z: intersection.z };
      return;
    }
    const dx = intersection.x - dragBaselineRef.current.x;
    const dy = intersection.y - dragBaselineRef.current.y;
    const dz = intersection.z - dragBaselineRef.current.z;
    dragBaselineRef.current = { x: intersection.x, y: intersection.y, z: intersection.z };
    if (dx === 0 && dy === 0 && dz === 0) return;
    const store = useGraphStore.getState();
    for (const i of drag.dragSet) {
      const mesh = objectsRef.current[i];
      if (!mesh) continue;
      mesh.position.x += dx;
      mesh.position.y += dy;
      mesh.position.z += dz;
      const backendPos = fromThree(mesh.position.x, mesh.position.y, mesh.position.z);
      store.setManualPosition(i, backendPos);
      pushManualPositionThrottled.current(i, backendPos);
    }
  }, []);

  const handleSpineDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || !neutral()) return;
    const objIdx = pickObjectIndexAt(e, { proximityPx: 40 });
    let target: SpineTarget;
    if (objIdx !== null) {
      const prov = useGraphStore.getState().objectStates[objIdx];
      target = { kind: 'object', index: objIdx, locked: LOCKED_PROVENANCES.has(prov) };
    } else {
      const r = raycastAt(e);
      const zid = r ? zoneIdAt(r) : null;
      target = zid ? { kind: 'zone', id: zid } : { kind: 'void' };
    }
    spineRef.current?.press(e.clientX, e.clientY, target, { ctrl: e.ctrlKey, shift: e.shiftKey }, e.timeStamp ?? Date.now());
    // Capture sur le conteneur — les moves hors fenêtre continuent de
    // suivre. Les pointerId synthétiques jettent (pas de pointeur actif)
    // — la capture est un confort, pas une exigence.
    try {
      containerRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* pointerId sans pointeur actif (événements synthétiques de test) */
    }
  }, [pickObjectIndexAt, raycastAt, zoneIdAt]);

  const handleSpineMove = useCallback((e: React.PointerEvent) => {
    const spine = spineRef.current;
    if (!spine || spine.phase === 'idle' || !neutral()) return;
    const effects = spine.move(e.clientX, e.clientY);
    for (const eff of effects) {
      if (eff.type === 'refused-object-drag') {
        const st = useGraphStore.getState();
        const prov = st.objectStates[eff.index];
        const label = st.manualOscIds[eff.index] ?? eff.index + 1;
        toast.warning(`#${label} ${lockReason(prov) ?? 'cannot be dragged'}`);
      } else if (eff.type.startsWith('begin-')) {
        beginDrag(eff);
      } else if (eff.type === 'drag-delta') {
        const drag = activeDragRef.current;
        if (!drag) continue;
        const camera = cameraRef.current;
        const target = controlsRef.current?.target;
        if (drag.kind === 'object') {
          moveObjectDrag(e, drag);
        } else if (drag.kind === 'orbit' && camera && target) {
          orbitCamera(camera, target, eff.dx, eff.dy);
        } else if (drag.kind === 'pan' && camera && target) {
          const h = containerRef.current?.getBoundingClientRect().height ?? 0;
          panCamera(camera, target, eff.dx, eff.dy, h);
        }
      }
    }
  }, [beginDrag, moveObjectDrag]);

  const finishGesture = useCallback((x: number, y: number, time: number, cancelled: boolean) => {
    const spine = spineRef.current;
    if (!spine) return;
    const effects = cancelled ? spine.cancel() : spine.release(x, y, time);
    for (const eff of effects) {
      if (eff.type === 'end-drag') {
        endDrag();
      } else {
        applySelectionEffect(eff);
      }
    }
  }, [endDrag, applySelectionEffect]);

  const handleSpineUp = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    // Pas de gate neutral() ici — le geste peut être né en neutre et le
    // mode activé entre-temps : le geste doit toujours se conclure.
    finishGesture(e.clientX, e.clientY, e.timeStamp ?? Date.now(), false);
  }, [finishGesture]);

  const handleSpineCancel = useCallback(() => {
    finishGesture(0, 0, 0, true);
  }, [finishGesture]);

  /// Molette = zoom caméra — invariant infrastructure, jamais arbitré
  /// par cible. Actif en neutre seulement (les overlays des modes ont
  /// leurs propres handlers wheel).
  const handleSpineWheel = useCallback((e: React.WheelEvent) => {
    if (!neutral()) return;
    dollyCamera(controlsRef.current, e.deltaY < 0 ? 0.92 : 1.08);
  }, []);

  return { handleSpineDown, handleSpineMove, handleSpineUp, handleSpineCancel, handleSpineWheel };
}
