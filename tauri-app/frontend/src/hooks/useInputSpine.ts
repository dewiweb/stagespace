import { useRef, useCallback, MutableRefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { useGraphStore } from '../store/useGraphStore';
import { useMoveEditorStore } from '../store/useMoveEditorStore';
import { throttleTrailingKeyed } from '../utils/throttle';
import { fromThree } from '../utils/coords';
import { doClearPosition, doPositionStream } from '../utils/liveActions';
import { GestureSpine, SpineTarget, SpineEffect } from '../utils/gestureSpine';
import { orbitCamera, panCamera } from '../utils/cameraControl';
import { dollyCamera } from '../utils/three';
import { toast } from '../utils/toast-helpers';
import { applyFormationShiftDelta, applyFormationRotationDelta, applyFormationScaleFactor } from '../utils/formationDrag';
import { centroid, rotateAroundCentroid, scaleAroundCentroid, Pos3 } from '../utils/constellationTransform';
import { toThree } from '../utils/coords';
import { zoneToParams } from '../store/slices/spatialFxSlice';

interface UseInputSpineParams {
  cameraRef: MutableRefObject<THREE.PerspectiveCamera | null>;
  controlsRef: MutableRefObject<OrbitControls | null>;
  containerRef: MutableRefObject<HTMLDivElement | null>;
  objectsRef: MutableRefObject<THREE.Mesh[]>;
  /// Handle de la formation désignée — cible prioritaire de l'épine
  /// (instrument : saisir la formation passe par lui, avant les objets).
  handleRef: MutableRefObject<THREE.Mesh | null>;
  /// Isobarycentre de la multi-sélection — cible prioritaire comme le
  /// handle de formation (arrêté owner 5 déc.) : saisir la constellation
  /// passe par son centroïde visible.
  constellationHandleRef?: MutableRefObject<THREE.Mesh | null>;
  pickObjectIndexAt: (e: { clientX: number; clientY: number }, opts?: { proximityPx?: number }) => number | null;
  raycastAt: (e: { clientX: number; clientY: number }) => THREE.Raycaster | null;
  zoneIdAt: (r: THREE.Raycaster) => string | null;
  /// Ref possédé par Scene3D — le render loop l'y lit pour garder les
  /// membres visibles pendant le drag. L'épine est le seul contexte de
  /// drag depuis la tranche 5 — un seul écrivain.
  draggingSetRef: MutableRefObject<Set<number>>;
  /// Lignes de trajectoire partagées — le drag de translation de
  /// formation les translate du même delta que le handle : la forme
  /// ne change pas pendant une translation, aucun resampling n'est
  /// nécessaire à 60fps — la trajectoire suit le geste en direct.
  trajectoryLinesRef: MutableRefObject<THREE.Line[]>;
  /// Centroïde offline partagé — même correction que les lignes : il
  /// n'est recomputé qu'au sampling, donc pendant le drag le handle
  /// resterait à la position d'avant-geste. Il suit le même delta.
  offlineCentroidRef: MutableRefObject<import('../utils/formationVisual').OfflineFormationCentroid>;
}

type ActiveDrag =
  | { kind: 'object'; objectIndex: number; dragSet: Set<number> }
  // Le slot est capturé au début du geste : la formation saisie ne change
  // pas si la désignation bouge pendant le drag (identité du geste figée).
  | { kind: 'handle'; slotId: string }
  // Translation rigide de la constellation — les membres sont lus
  // live dans manipSelection (l'identité du noun est la sélection
  // elle-même, pas une capture : désélectionner en vol vide le geste
  // de sa substance, le delta ne s'applique plus à rien).
  | { kind: 'centroid' }
  | { kind: 'orbit' }
  | { kind: 'pan' }
  // Marquee — x0/y0 = origine du press (coords client, fournies par
  // l'effet begin-marquee) ; le coin opposé suit le pointeur.
  | { kind: 'marquee'; x0: number; y0: number }
  // Verbes à étendue (tranche 4c) — formation = macros move-transform du
  // slot (pivot centre de trajectoire, gratuit) ; constellation = positions
  // manuelles écrites en absolu depuis la baseline figée au début du geste
  // (jamais de dérive incrémentale), pivot = centroïde figé avec elle.
  | { kind: 'rotate-formation'; slotId: string }
  | { kind: 'scale-formation'; slotId: string }
  | { kind: 'rotate-constellation'; members: number[]; baseline: Pos3[]; center: Pos3; cumAngleDeg: number }
  | { kind: 'scale-constellation'; members: number[]; baseline: Pos3[]; center: Pos3; cumFactor: number }
  | { kind: 'zone'; zoneId: string };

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
 * Possède TOUT l'input du neutre (qui est désormais l'état par défaut —
 * manipulate supprimé en tranche 5, seuls draw/assign restent des modes) :
 * picking au press, arbitrage par cible
 * via la machine pure GestureSpine, dispatch contenu/caméra. Active
 * seulement quand aucun mode n'est armé (draw/assign gardent leurs
 * overlays).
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
  handleRef,
  constellationHandleRef,
  pickObjectIndexAt,
  raycastAt,
  zoneIdAt,
  draggingSetRef,
  trajectoryLinesRef,
  offlineCentroidRef,
}: UseInputSpineParams) {
  const spineRef = useRef<GestureSpine | null>(null);
  if (!spineRef.current) spineRef.current = new GestureSpine();
  const activeDragRef = useRef<ActiveDrag | null>(null);
  // Baseline du drag objet — posée au premier move (pas de saut à
  // l'accroche), même géométrie que le drag manipulate existant :
  // plan face caméra passant par la position courante de l'objet.
  // Baseline polaire des verbes à étendue (arrêté 5 déc.) — angle /
  // rayon du pointeur autour du centroïde projeté. null au begin :
  // le premier move pose la baseline sans effet, comme les autres drags.
  const polarBaselineRef = useRef<{ angleDeg: number; radiusPx: number } | null>(null);
  const dragBaselineRef = useRef<{ x: number; y: number; z: number } | null>(null);
  // Rectangle marquee — div impérative (repris de useManipulateMode :
  // pas de re-render React pour du suivi de pointeur).
  const marqueeDivRef = useRef<HTMLDivElement | null>(null);
  // Throttle du drag zone — un invoke par pointermove saturerait l'IPC
  // (même discipline 30Hz que le drag d'objets, reprise de l'existant).
  const lastZonePushRef = useRef(0);

  // Drag 3D : un invoke par pointermove saturerait l'IPC — throttle trailing
  // ~33ms, keyed par objectIndex (repris tel quel de useManipulateMode).
  // Le chemin streaming de la couche action — capture write-through
  // (courbes pos.x/y/z) + push backend + état store. Le drag ne bypasse
  // plus la prise : la trajectoire de la main s'écrit dans la partition.
  const pushManualPositionThrottled = useRef(
    throttleTrailingKeyed((objectIndex: number, position: [number, number, number]) => {
      doPositionStream(objectIndex, position[0], position[1], position[2]);
    }, 33),
  );

  const neutral = () => {
    const st = useGraphStore.getState();
    return !st.drawMode && !st.assignMode;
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
      case 'designate-formation': {
        // Résolution du proxy (tranche 4d) : `movement:<id>` live → le
        // slot qui possède ce movement ; `slot:<id>` offline → direct.
        // Orphelin (movement sans slot) = no-op silencieux — désigner
        // un corps sans noun n'a pas de sens.
        const slash = eff.owner.indexOf(':');
        const kind = eff.owner.slice(0, slash);
        const id = eff.owner.slice(slash + 1);
        const slotId = kind === 'slot'
          ? id
          : st.moveSlots.find((sl) => sl.movementId === id)?.id;
        if (slotId && st.moveSlots.some((sl) => sl.id === slotId)) {
          st.selectSlotForEditing(slotId);
        }
        break;
      }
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
    } else if (eff.type === 'begin-handle-drag') {
      const slotId = useGraphStore.getState().editingSlotId;
      // Sans formation désignée le handle n'a pas de noun — geste mort
      // (ne devrait pas arriver : il n'est visible que sous désignation).
      if (slotId) {
        activeDragRef.current = { kind: 'handle', slotId };
        dragBaselineRef.current = null;
      }
    } else if (eff.type === 'begin-centroid-drag') {
      activeDragRef.current = { kind: 'centroid' };
      dragBaselineRef.current = null;
      // Les membres restent visibles pendant le geste — même discipline
      // que le drag objet multi-membres.
      draggingSetRef.current = new Set(useGraphStore.getState().manipSelection);
    } else if (eff.type === 'begin-orbit') {
      activeDragRef.current = { kind: 'orbit' };
    } else if (eff.type === 'begin-pan') {
      activeDragRef.current = { kind: 'pan' };
    } else if (eff.type === 'begin-marquee') {
      activeDragRef.current = { kind: 'marquee', x0: eff.x, y0: eff.y };
    } else if (eff.type === 'begin-rotate' || eff.type === 'begin-scale') {
      polarBaselineRef.current = null;
      const st = useGraphStore.getState();
      if (eff.objectIndex === null) {
        // Formation — via les macros du slot désigné (même capture que le
        // drag handle : le noun est figé au début du geste).
        const slotId = st.editingSlotId;
        if (!slotId) return;
        activeDragRef.current = eff.type === 'begin-rotate'
          ? { kind: 'rotate-formation', slotId }
          : { kind: 'scale-formation', slotId };
      } else {
        // Constellation — la multi-sélection entière (l'objet saisi en est
        // membre par construction de la sélection). Baseline figée :
        // position manuelle si elle existe, sinon position émise live,
        // sinon position du mesh (conversion three → backend). Écrire en
        // absolu depuis cette baseline à chaque delta — pas de dérive.
        const members = [...st.manipSelection];
        const baseline: Pos3[] = [];
        const kept: number[] = [];
        for (const i of members) {
          const manual = st.manualPositions?.[i];
          const emitted = st.emittedPositions?.[i];
          if (manual) { baseline.push([...manual] as Pos3); }
          else if (emitted) { baseline.push([...emitted] as Pos3); }
          else {
            const mesh = objectsRef.current[i];
            if (!mesh) continue;
            baseline.push(fromThree(mesh.position.x, mesh.position.y, mesh.position.z));
          }
          kept.push(i);
        }
        if (kept.length < 2) return;
        const center = centroid(baseline);
        activeDragRef.current = eff.type === 'begin-rotate'
          ? { kind: 'rotate-constellation', members: kept, baseline, center, cumAngleDeg: 0 }
          : { kind: 'scale-constellation', members: kept, baseline, center, cumFactor: 1 };
      }
    } else if (eff.type === 'begin-zone-drag') {
      activeDragRef.current = { kind: 'zone', zoneId: eff.id };
      lastZonePushRef.current = 0;
    }
  }, []);

  /// Rectangle marquee — création paresseuse + suivi. Géométrie en
  /// coords conteneur (le div y vit en absolu).
  const updateMarqueeDiv = useCallback((x0: number, y0: number, x1: number, y1: number) => {
    const container = containerRef.current;
    if (!container) return;
    let div = marqueeDivRef.current;
    if (!div) {
      div = document.createElement('div');
      div.style.cssText = 'position:absolute;pointer-events:none;border:1px solid var(--color-stagespace-accent,#3b82f6);background:rgba(59,130,246,0.12);z-index:30;display:none';
      container.appendChild(div);
      marqueeDivRef.current = div;
    }
    const rect = container.getBoundingClientRect();
    const ax = x0 - rect.left, ay = y0 - rect.top;
    const bx = x1 - rect.left, by = y1 - rect.top;
    div.style.display = 'block';
    div.style.left = `${Math.min(ax, bx)}px`;
    div.style.top = `${Math.min(ay, by)}px`;
    div.style.width = `${Math.abs(bx - ax)}px`;
    div.style.height = `${Math.abs(by - ay)}px`;
  }, []);

  const hideMarqueeDiv = useCallback(() => {
    if (marqueeDivRef.current) marqueeDivRef.current.style.display = 'none';
  }, []);

  /// Clôture du marquee — capture UNION (arrêté : né sous shift =
  /// famille accumulation). Projection écran des positions visibles,
  /// sans test d'occlusion (convention DCC reprise de l'existant).
  /// Objets seuls : les nouns mixtes n'ont aucun verbe commun, les
  /// zones restent à sélection unitaire.
  const captureMarquee = useCallback((drag: { x0: number; y0: number }, x1: number, y1: number) => {
    const camera = cameraRef.current;
    const container = containerRef.current;
    if (!camera || !container) return;
    const rect = container.getBoundingClientRect();
    const minX = Math.min(drag.x0, x1), maxX = Math.max(drag.x0, x1);
    const minY = Math.min(drag.y0, y1), maxY = Math.max(drag.y0, y1);
    const inside = new Set<number>();
    objectsRef.current.forEach((mesh, i) => {
      if (!mesh?.visible) return;
      const p = mesh.position.clone().project(camera);
      if (p.z < -1 || p.z > 1) return;
      const sx = rect.left + ((p.x + 1) / 2) * rect.width;
      const sy = rect.top + ((1 - p.y) / 2) * rect.height;
      if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) inside.add(i);
    });
    const st = useGraphStore.getState();
    const union = new Set([...st.manipSelection, ...inside]);
    st.setManipSelection(union);
    st.setSelectedZoneId(null);
    // selectedObjIndex = objet « principal » (inspecteur) : une capture
    // unitaire le désigne, une multi n'y touche pas (pas de primaire
    // arbitraire).
    if (union.size === 1) st.setSelectedObjIndex([...union][0]);
  }, []);


  const endDrag = useCallback((x: number, y: number, cancelled: boolean) => {
    const drag = activeDragRef.current;
    if (drag?.kind === 'marquee') {
      hideMarqueeDiv();
      // Cancel = geste interrompu — jamais de capture (un geste
      // interrompu ne produit pas de sélection, règle machine).
      if (!cancelled) captureMarquee(drag, x, y);
    }
    activeDragRef.current = null;
    dragBaselineRef.current = null;
    polarBaselineRef.current = null;
    draggingSetRef.current = new Set();
  }, [hideMarqueeDiv, captureMarquee]);

  /// Drag centroïde — translation rigide de la constellation entière.
  /// Même géométrie que le drag objet (plan face caméra, delta uniforme,
  /// write-path positions manuelles) ; le plan passe par le centroïde
  /// visible — c'est lui qu'on tient, il reste sous le pointeur.
  const moveCentroidDrag = useCallback((e: { clientX: number; clientY: number }) => {
    const camera = cameraRef.current;
    const container = containerRef.current;
    const centMesh = constellationHandleRef?.current;
    if (!camera || !container || !centMesh) return;
    const rect = container.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);

    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, centMesh.position);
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
    for (const i of store.manipSelection) {
      const mesh = objectsRef.current[i];
      if (!mesh) continue;
      mesh.position.x += dx;
      mesh.position.y += dy;
      mesh.position.z += dz;
      const backendPos = fromThree(mesh.position.x, mesh.position.y, mesh.position.z);
      store.setManualPosition(i, backendPos);
      pushManualPositionThrottled.current(i, backendPos);
    }
  }, [constellationHandleRef]);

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

  /// Drag handle — translation de la formation entière, plan face caméra
  /// (hauteur comprise depuis la correction front/side). Contrairement à
  /// l'ancienne formule absolue, le delta est incrémental : reprendre le
  /// handle après un premier drag ne ramène pas la formation à l'origine.
  const moveHandleDrag = useCallback((e: { clientX: number; clientY: number }, drag: { slotId: string }) => {
    const camera = cameraRef.current;
    const container = containerRef.current;
    const handle = handleRef.current;
    if (!camera || !container || !handle) return;
    const rect = container.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);

    // Plan FACE CAMÉRA passant par le handle — même géométrie que le
    // drag objet (cohérence de grammaire). Le plan horizontal hérité du
    // manipulate projetait le vertical en profondeur en vue front/side
    // (inversion vécue) et interdisait l'édition de la hauteur.
    const camDirH = new THREE.Vector3();
    camera.getWorldDirection(camDirH);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDirH, handle.position);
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
    // fromThree rend [x, depth, height] — la hauteur est éditée par le
    // geste depuis le passage au plan face caméra (vue front/side).
    const [dX, dDepth, dHeight] = fromThree(dx, dy, dz);
    applyFormationShiftDelta(drag.slotId, dX, dDepth, dHeight);
    // La trajectoire suit le geste EN DIRECT — translation pure, la
    // forme est invariante : appliquer le même delta aux lignes de la
    // formation saisie coûte trois additions par frame, là où le
    // resampling était impayable à 60fps. Le swap-on-ready final
    // resynchronise exactement au drop.
    const slot = useGraphStore.getState().moveSlots.find((sl) => sl.id === drag.slotId);
    const ownerKey = slot?.movementId ? `movement:${slot.movementId}` : `slot:${drag.slotId}`;
    for (const line of trajectoryLinesRef.current) {
      if (line.userData.owner !== ownerKey) continue;
      line.position.x += dx;
      line.position.y += dy;
      line.position.z += dz;
    }
    // Le centroïde offline suit le même delta — sinon le handle reste
    // à la position d'avant-geste pendant que la formation s'en va :
    // c'est lui qu'on tient, il doit rester sous le pointeur.
    const cent = offlineCentroidRef.current;
    if (cent.slotId === drag.slotId && cent.position) {
      cent.position = [cent.position[0] + dx, cent.position[1] + dy, cent.position[2] + dz];
    }
  }, [trajectoryLinesRef, offlineCentroidRef]);

  /// Verbes à étendue — mesure POLAIRE autour du centroïde (arrêté
  /// owner 5 déc.) : rotation = angle du pointeur autour du pivot
  /// projeté écran, échelle = ratio radial. Une seule géométrie mentale
  /// — tout est référé au pivot qu'on tient. Le mapping linéaire dx/dy
  /// de 4c était un proxy d'écran ; la facette-anneau appelle la mesure
  /// circulaire, le bouton d'extrémité la mesure radiale.
  /// Signe de rotation : l'angle écran croît horaire (y down) — un delta
  /// anti-horaire visuel correspond au yaw positif monde (repère
  /// right-handed, vu de dessus). Constante de calibration éprouvé.
  const POLAR_ROTATE_SIGN = -1;

  /// Point polaire du pointeur autour d'un mesh monde — null si le mesh
  /// est indisponible. Coordonnées écran px dans le conteneur.
  const polarAround = (mesh: THREE.Mesh | null, clientX: number, clientY: number): { angleDeg: number; radiusPx: number } | null => {
    const camera = cameraRef.current;
    const container = containerRef.current;
    if (!camera || !container || !mesh) return null;
    const rect = container.getBoundingClientRect();
    const p = mesh.position.clone().project(camera);
    const cx = rect.left + ((p.x + 1) / 2) * rect.width;
    const cy = rect.top + ((1 - p.y) / 2) * rect.height;
    const dx = clientX - cx;
    const dy = clientY - cy;
    return { angleDeg: Math.atan2(dy, dx) * 180 / Math.PI, radiusPx: Math.hypot(dx, dy) };
  };

  const moveExtentVerb = useCallback((e: { clientX: number; clientY: number }, drag: ActiveDrag) => {
    const isFormation = drag.kind === 'rotate-formation' || drag.kind === 'scale-formation';
    const mesh = isFormation ? handleRef.current : (constellationHandleRef?.current ?? null);
    const polar = polarAround(mesh, e.clientX, e.clientY);
    if (!polar) return;
    const base = polarBaselineRef.current;
    if (!base) {
      polarBaselineRef.current = polar;
      return;
    }
    polarBaselineRef.current = polar;

    if (drag.kind === 'rotate-formation' || drag.kind === 'rotate-constellation') {
      // Delta angulaire normalisé [-180, 180] — le wrap ne doit pas
      // produire un saut de 360° quand le pointeur franchit ±180°.
      let dAngle = polar.angleDeg - base.angleDeg;
      if (dAngle > 180) dAngle -= 360;
      if (dAngle < -180) dAngle += 360;
      const yawDelta = POLAR_ROTATE_SIGN * dAngle;
      if (drag.kind === 'rotate-formation') {
        applyFormationRotationDelta(drag.slotId, yawDelta);
      } else {
        drag.cumAngleDeg += yawDelta;
        const positions = rotateAroundCentroid(drag.baseline, drag.center, drag.cumAngleDeg);
        const store = useGraphStore.getState();
        drag.members.forEach((objIdx, k) => {
          store.setManualPosition(objIdx, positions[k]);
          pushManualPositionThrottled.current(objIdx, positions[k]);
        });
      }
    } else if (drag.kind === 'scale-formation' || drag.kind === 'scale-constellation') {
      // Ratio radial — borné par frame contre les à-coups quand le
      // pointeur frôle le pivot (le rayon y devient minuscule et le
      // ratio explose). Drag vers l'extérieur = expansion : la géométrie
      // du geste épouse le sens physique.
      if (base.radiusPx < 8) return; // trop proche du pivot — mesure instable
      const ratio = Math.max(0.5, Math.min(2, polar.radiusPx / base.radiusPx));
      if (drag.kind === 'scale-formation') {
        applyFormationScaleFactor(drag.slotId, ratio);
      } else {
        drag.cumFactor = Math.max(0.05, Math.min(20, drag.cumFactor * ratio));
        const positions = scaleAroundCentroid(drag.baseline, drag.center, drag.cumFactor);
        const store = useGraphStore.getState();
        drag.members.forEach((objIdx, k) => {
          store.setManualPosition(objIdx, positions[k]);
          pushManualPositionThrottled.current(objIdx, positions[k]);
        });
      }
    }
  }, [constellationHandleRef]);

  /// Drag zone — géométrie reprise de useManipulateMode : plan face
  /// caméra passant par le centre de la zone (le plan horizontal
  /// dégénérait en vues Front/Side), throttle 30Hz. Ctrl/Alt+drag zone
  /// sont des cases vides (rotation/resize souris gelés — arrêté owner).
  const moveZoneDrag = useCallback((e: { clientX: number; clientY: number }, zoneId: string) => {
    const now = performance.now();
    if (now - lastZonePushRef.current < 33) return;
    const camera = cameraRef.current;
    const container = containerRef.current;
    if (!camera || !container) return;
    const s = useGraphStore.getState();
    const zone = s.zones.find((z) => z.id === zoneId);
    if (!zone) return;
    const cz = zone.shape.shape === 'sphere'
      ? zone.shape.center
      : zone.shape.shape === 'box'
        ? [(zone.shape.min[0] + zone.shape.max[0]) / 2, (zone.shape.min[1] + zone.shape.max[1]) / 2, (zone.shape.min[2] + zone.shape.max[2]) / 2] as [number, number, number]
        : [0, 0, 0] as [number, number, number];
    const rect = container.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);
    const [tx, ty, tz] = toThree(cz[0], cz[1], cz[2]);
    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, new THREE.Vector3(tx, ty, tz));
    const pt = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(plane, pt)) return;
    lastZonePushRef.current = now;
    const [bx, by, bz] = fromThree(pt.x, pt.y, pt.z);
    s.updateZone(zone.id, zoneToParams(zone, [bx, by, bz]))
      .catch((err) => console.error('zone drag update failed:', err));
  }, []);

  const handleSpineDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || !neutral()) return;
    const r = raycastAt(e);
    const handle = handleRef.current;
    // Le handle prime sur les objets — c'est l'instrument de saisie de la
    // formation ; sinon une sphère passant devant lui le rendrait
    // intermittemment impossible à attraper.
    // Picking récursif — les facettes (anneau/boutons) sont enfants du
    // handle : le premier hit détermine la zone saisie, userData.facet
    // porte le verbe (arrêté owner 5 déc. — option A). Le corps sans
    // facette reste la translation.
    const facetAt = (root: THREE.Mesh): 'rotate' | 'scale' | undefined => {
      if (!r || !root.visible) return undefined;
      const hits = r.intersectObject(root, true);
      if (hits.length === 0) return undefined;
      return hits[0].object.userData.facet as 'rotate' | 'scale' | undefined;
    };
    const onHandle = !!(r && handle && handle.visible && r.intersectObject(handle, true).length > 0);
    const centMesh = constellationHandleRef?.current;
    const onCentroid = !!(r && centMesh && centMesh.visible && r.intersectObject(centMesh, true).length > 0);
    let target: SpineTarget;
    if (onHandle) {
      target = { kind: 'handle', facet: facetAt(handle) };
    } else if (onCentroid) {
      target = { kind: 'centroid', facet: centMesh ? facetAt(centMesh) : undefined };
    } else {
      const objIdx = pickObjectIndexAt(e, { proximityPx: 40 });
      if (objIdx !== null) {
        const st = useGraphStore.getState();
        const prov = st.objectStates[objIdx];
        target = {
          kind: 'object',
          index: objIdx,
          locked: LOCKED_PROVENANCES.has(prov),
        };
      } else {
        // Proxy trajectoire (tranche 4d) — avant la zone : la ligne est
        // fine et précise, une zone englobante la masquerait sinon.
        // Threshold en unités monde — borné petit pour que le vide
        // existe encore (même discipline que la proximité objet).
        let trajOwner: string | null = null;
        if (r) {
          r.params.Line = { threshold: 0.15 };
          const lines = trajectoryLinesRef.current.filter((l) => l.visible);
          const hits = r.intersectObjects(lines, false);
          if (hits.length > 0) {
            trajOwner = (hits[0].object.userData.owner as string | undefined) ?? null;
          }
        }
        if (trajOwner) {
          target = { kind: 'trajectory', owner: trajOwner };
        } else {
          const zid = r ? zoneIdAt(r) : null;
          target = zid ? { kind: 'zone', id: zid } : { kind: 'void' };
        }
      }
    }
    // Press-and-hold en surface Jeu (tranche 6 — protection par le temps,
    // arrêté owner) : le drag objet ne s'arme qu'après 300ms. La grammaire
    // est strictement inchangée ailleurs — paramètre continu, pas un mode.
    const jeu = useMoveEditorStore.getState().surface === 'jeu';
    const holdMs = jeu && target.kind === 'object' ? 300 : 0;
    spineRef.current?.press(e.clientX, e.clientY, target, { ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, holdMs }, e.timeStamp ?? Date.now());
    // Feedback de prise immédiat (P5) : l'objet se désigne visuellement
    // dès le press, avant toute conséquence — la capture accidentelle
    // se voit et s'annule sans effet.
    if (jeu && target.kind === 'object' && !target.locked) {
      useGraphStore.getState().setPressHoldObject(target.index);
    }
    // Capture sur le conteneur — les moves hors fenêtre continuent de
    // suivre. Les pointerId synthétiques jettent (pas de pointeur actif)
    // — la capture est un confort, pas une exigence.
    try {
      containerRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* pointerId sans pointeur actif (événements synthétiques de test) */
    }
  }, [pickObjectIndexAt, raycastAt, zoneIdAt, trajectoryLinesRef]);

  const handleSpineMove = useCallback((e: React.PointerEvent) => {
    const spine = spineRef.current;
    if (!spine || spine.phase === 'idle' || !neutral()) return;
    const effects = spine.move(e.clientX, e.clientY, e.timeStamp ?? Date.now());
    for (const eff of effects) {
      if (eff.type === 'refused-object-drag') {
        const st = useGraphStore.getState();
        const prov = st.objectStates[eff.index];
        const label = st.manualOscIds[eff.index] ?? eff.index + 1;
        toast.warning(`#${label} ${lockReason(prov) ?? 'cannot be dragged'}`);
      } else if (eff.type.startsWith('begin-')) {
        useGraphStore.getState().setPressHoldObject(null);
        beginDrag(eff);
      } else if (eff.type === 'drag-delta') {
        const drag = activeDragRef.current;
        if (!drag) continue;
        const camera = cameraRef.current;
        const target = controlsRef.current?.target;
        if (drag.kind === 'object') {
          moveObjectDrag(e, drag);
        } else if (drag.kind === 'handle') {
          moveHandleDrag(e, drag);
        } else if (drag.kind === 'centroid') {
          moveCentroidDrag(e);
        } else if (drag.kind === 'orbit' && camera && target) {
          orbitCamera(camera, target, eff.dx, eff.dy);
        } else if (drag.kind === 'pan' && camera && target) {
          const h = containerRef.current?.getBoundingClientRect().height ?? 0;
          panCamera(camera, target, eff.dx, eff.dy, h);
        } else if (drag.kind === 'marquee') {
          updateMarqueeDiv(drag.x0, drag.y0, e.clientX, e.clientY);
        } else if (drag.kind === 'zone') {
          moveZoneDrag(e, drag.zoneId);
        } else {
          // Verbes à étendue — rotate/scale formation ou constellation :
          // le delta écran suffit, pas de raycast (arrêté : le yaw est
          // indépendant de la caméra, prévisible).
          moveExtentVerb(e, drag);
        }
      }
    }
  }, [beginDrag, moveObjectDrag, moveHandleDrag, updateMarqueeDiv, moveZoneDrag, moveExtentVerb]);

  const finishGesture = useCallback((x: number, y: number, time: number, cancelled: boolean) => {
    const spine = spineRef.current;
    if (!spine) return;
    useGraphStore.getState().setPressHoldObject(null);
    const effects = cancelled ? spine.cancel() : spine.release(x, y, time);
    for (const eff of effects) {
      if (eff.type === 'end-drag') {
        endDrag(x, y, cancelled);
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
