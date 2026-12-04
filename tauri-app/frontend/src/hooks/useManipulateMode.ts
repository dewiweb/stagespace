import { DRAG_THRESHOLD_PX } from '../utils/interactionConstants';
import { useRef, useState, useCallback, MutableRefObject } from 'react';import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { safeInvoke as invoke } from '../utils/tauri';
import { useGraphStore } from '../store/useGraphStore';
import { useMoveEditorStore } from '../store/useMoveEditorStore';
import { throttleTrailingKeyed } from '../utils/throttle';
import { fromThree, toThree } from '../utils/coords';
import { getOfflineCentroid } from '../utils/offlineCentroid';
import { zoneToParams, zoneToParamsResized } from '../store/slices/spatialFxSlice';
import { doClearPosition } from '../utils/liveActions';
import { useCameraGestures } from './useCameraGestures';

interface UseManipulateModeParams {
  cameraRef: MutableRefObject<THREE.PerspectiveCamera | null>;
  controlsRef?: MutableRefObject<OrbitControls | null>;
  containerRef: MutableRefObject<HTMLDivElement | null>;
  objectsRef: MutableRefObject<THREE.Mesh[]>;
  handleRef: MutableRefObject<THREE.Mesh | null>;
  manipulateMode: boolean;
  /// De useScenePicking — id de zone au raycast : les zones sont des
  /// citoyennes du manipulate-mode au même titre que les objets (drag
  /// centre, scroll resize) — fin du zoneEditMode orphelin.
  zoneIdAt?: (r: THREE.Raycaster) => string | null;
}

/**
 * Gère le mode manipulation : drag des objets 3D et du handle,
 * rotation (shift+drag), scale (scroll sur le handle).
 * (L'assignation de tracks se fait dans la TrackGrid — mode assign retiré.)
 */
export function useManipulateMode({
  cameraRef,
  controlsRef,
  containerRef,
  objectsRef,
  handleRef,
  manipulateMode,
  zoneIdAt,
}: UseManipulateModeParams) {
  const [draggingObject, setDraggingObject] = useState<number | null>(null);
  const draggingObjectRef = useRef<number | null>(null);
  // Drag de zone — l'id stable de la zone saisie (null = pas de drag zone).
  // Même discipline throttle que les objets : un invoke par pointermove
  // saturerait l'IPC.
  const draggingZoneRef = useRef<string | null>(null);
  const lastZonePushRef = useRef(0);
  const [draggingHandle, setDraggingHandle] = useState(false);
  // Ensemble draggé — 1 objet ou toute la manipSelection. Lu par le render
  // loop pour garder les membres visibles pendant le drag.
  const draggingSetRef = useRef<Set<number>>(new Set());
  // Rectangle de sélection (marquee) — drag à vide en manipulate
  // (docs/design/trajectory-visibility.md, décision A+B). 'pending' =
  // pointer down à vide mais pas encore de mouvement : si le clic se
  // relâche sans drag, c'est la désélection classique (convention CAD).
  const marqueeRef = useRef<{ x0: number; y0: number; active: boolean; pending: boolean }>({ x0: 0, y0: 0, active: false, pending: false });
  const marqueeDivRef = useRef<HTMLDivElement | null>(null);
  // Dernier point d'intersection du drag — baseline du delta appliqué
  // uniformément à tous les membres (multi-drag = même déplacement).
  const dragDeltaRef = useRef<{ x: number; y: number; z: number } | null>(null);
  // Position/yaw au down — baseline du shift+drag (rotate). Le shift est
  // lu en live dans handleManipulateMove (e.shiftKey) : basculer
  // move↔rotate en cours de drag est possible.
  const dragStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const dragStartYawRef = useRef(0);
  // Baseline monde du drag offline du handle (VI2) — incrémental, posée
  // au premier move, nulle au down/up. Coords three x/z (= backend x/y).
  const handleDragBaseRef = useRef<{ x: number; z: number } | null>(null);

  const movements = useGraphStore((s) => s.movements);
  const macros = useGraphStore((s) => s.macros);
  const setMacros = useGraphStore((s) => s.setMacros);

  // Refs pour les valeurs lues dans les callbacks — évite les stale closures
  const movementsRef = useRef(movements);

  // Move store ref — pour la manipulation directe 3D (offset, scale, rotation)
  const animStoreRef = useRef(useMoveEditorStore.getState());
  animStoreRef.current = useMoveEditorStore.getState();

  // Sync des refs à chaque render React (cheap — pas d'effet de bord)
  // movementPositions est lu via getState() dans les callbacks pour éviter
  // 60 re-renders/seconde (event global-positions à 60fps).
  movementsRef.current = movements;
  draggingObjectRef.current = draggingObject;

  // Drag 3D : un invoke par pointermove saturerait l'IPC — throttle trailing
  // ~33ms (30fps suffit pour le merge, la dernière position est toujours poussée).
  const pushManualPositionThrottled = useRef(
    throttleTrailingKeyed((objectIndex: number, position: [number, number, number]) => {
      invoke('set_manual_position', { objectIndex, position }).catch(console.error);
    }, 33),
  );

  // Gestes caméra unifiés (VI1) — orbite middle/alt, pan right-drag,
  // zoom en dernier ressort de la molette. La caméra est infrastructurelle :
  // manœuvrable sans quitter le mode.
  const camGestures = useCameraGestures({
    cameraRef,
    controlsRef: controlsRef as MutableRefObject<OrbitControls | null>,
    containerRef,
  });

  // Manipulate handlers — drag objects or handle
  const handleManipulateDown = useCallback(
    (e: React.PointerEvent) => {
      if (!manipulateMode) return;
      // Caméra d'abord (VI1) — orbite middle/alt-left capturée par le hook
      // partagé ; le right-drag y arme le pan (pending — le tap droit reste
      // au menu contextuel du conteneur).
      if (camGestures.tryStart(e)) return;
      if (e.button !== 0) return; // clic droit = release/menu (handler conteneur), pas drag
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

      // Check handle first
      if (handleRef.current) {
        const hits = raycaster.intersectObject(handleRef.current);
        if (hits.length > 0) {
          setDraggingHandle(true);
          dragStartPosRef.current = { x: e.clientX, y: e.clientY };
          dragStartYawRef.current = animStoreRef.current.current.yaw;
          handleDragBaseRef.current = null;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          return;
        }
      }

      // Check objects — recursive:true pour traverser les enfants (labels CSS2DObject)
      // IMPORTANT: Raycaster ne teste PAS le flag `visible` — sans ce filtre,
      // les tracks cachées par le focus slot restent cliquables/draggables.
      const visibleObjs = objectsRef.current.filter((o) => o.visible);
      const objHits = raycaster.intersectObjects(visibleObjs, true);
      let idx = -1;
      if (objHits.length > 0) {
        // Trouver l'objet parent dans objectsRef (peut être un enfant si labels ajoutés)
        let hitObj = objHits[0].object as THREE.Mesh;
        idx = objectsRef.current.indexOf(hitObj);
        // Si l'objet touché est un enfant (ex: label), remonter au parent
        while (idx < 0 && hitObj.parent) {
          hitObj = hitObj.parent as THREE.Mesh;
          idx = objectsRef.current.indexOf(hitObj);
        }
      }
      // Fallback proximité : une sphère en mouvement est dure à viser —
      // l'objet le plus proche du clic (< 40px écran) est saisi, comme la
      // sélection proximité du radar. Projection NDC → pixels.
      if (idx < 0) {
        let bd = 40;
        for (let i = 0; i < visibleObjs.length; i++) {
          const p = visibleObjs[i].position.clone().project(camera);
          if (p.z < -1 || p.z > 1) continue; // derrière la caméra
          const sx = ((p.x + 1) / 2) * rect.width;
          const sy = ((1 - p.y) / 2) * rect.height;
          const d = Math.hypot(sx - (e.clientX - rect.left), sy - (e.clientY - rect.top));
          if (d < bd) { bd = d; idx = objectsRef.current.indexOf(visibleObjs[i]); }
        }
      }
      // Résolution unifiée objets/zones — la sélection décide l'ambiguïté
      // (option arrêtée avec l'utilisateur) : une zone explicitement
      // sélectionnée prime sur l'objet sous le clic ; à défaut l'objet,
      // acteur premier de la scène, gagne ; sinon la zone visée est saisie
      // comme n'importe quel citoyen de la scène.
      const zid = zoneIdAt?.(raycaster) ?? null;
      const selZone = useGraphStore.getState().selectedZoneId;
      const grabZone = zid !== null && (zid === selZone || idx < 0);
      if (grabZone && zid) {
        const s = useGraphStore.getState();
        s.setSelectedZoneId(zid);
        s.setSelectedObjIndex(null);
        draggingZoneRef.current = zid;
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        return;
      }
      if (idx >= 0) {
        // Ctrl+clic = relâcher l'objet tenu en manuel — clic-droit =
        // menu natif webview, Alt+clic = move-fenêtre du WM Linux.
        if (e.ctrlKey) {
          doClearPosition(idx);
          return;
        }
        const s = useGraphStore.getState();
        // Shift+clic = toggle dans la multi-sélection (pas de drag) —
        // la sélection persiste tant qu'on reste en manipulate.
        if (e.shiftKey) {
          s.toggleManipSelection(idx);
          s.setSelectedObjIndex(idx);
          return;
        }
        // Drag : un membre de la sélection → tout l'ensemble bouge ;
        // un non-membre → la sélection devient l'objet seul (clic = focus).
        const sel = s.manipSelection;
        const dragSet = sel.size > 1 && sel.has(idx) ? new Set(sel) : new Set([idx]);
        if (!sel.has(idx)) s.setManipSelection(new Set([idx]));
        s.setSelectedObjIndex(idx);
        draggingSetRef.current = dragSet;
        dragDeltaRef.current = null;
        setDraggingObject(idx);
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
      } else if (!e.shiftKey) {
        // Pointerdown à vide (ni objet ni handle ni zone) — arme le
        // marquee. La désélection n'est PAS immédiate : elle n'a lieu
        // qu'au relâchement sans drag (clic à vide = désélection,
        // convention CAD préservée) ; au-delà de 6px le rectangle de
        // sélection prend le relais.
        marqueeRef.current = { x0: e.clientX, y0: e.clientY, active: false, pending: true };
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
      }
    },
    [manipulateMode, cameraRef, containerRef, handleRef, objectsRef, zoneIdAt, camGestures],
  );

  const handleManipulateMove = useCallback(
    (e: React.PointerEvent) => {
      if (!manipulateMode) return;
      // Caméra (VI1) — orbite/pan en cours : la caméra possède le geste.
      if (camGestures.move(e)) return;
      // Marquee — activation au-delà de 6px puis suivi du rectangle.
      if (marqueeRef.current.pending || marqueeRef.current.active) {
        const container = containerRef.current;
        if (!container) return;
        const m = marqueeRef.current;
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
        return;
      }
      if (draggingObject === null && !draggingHandle && draggingZoneRef.current === null) return;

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

      // Drag de zone — le centre suit le pointeur sur le plan horizontal
      // à la hauteur de la zone (même géométrie que l'ancien zoneEditMode,
      // même throttle 30Hz que le drag d'objets).
      if (draggingZoneRef.current !== null) {
        const now = performance.now();
        if (now - lastZonePushRef.current < 33) return;
        lastZonePushRef.current = now;
        const s = useGraphStore.getState();
        const zone = s.zones.find((z) => z.id === draggingZoneRef.current);
        if (!zone) { draggingZoneRef.current = null; return; }
        const cz = zone.shape.shape === 'sphere'
          ? zone.shape.center
          : zone.shape.shape === 'box'
            ? [(zone.shape.min[0] + zone.shape.max[0]) / 2, (zone.shape.min[1] + zone.shape.max[1]) / 2, (zone.shape.min[2] + zone.shape.max[2]) / 2] as [number, number, number]
            : [0, 0, 0] as [number, number, number];
        // Plan de drag face caméra passant par le centre — le plan horizontal
        // dégénérait en vues Front/Side (caméra horizontale → rayon quasi
        // parallèle au plan, le mouvement écran se projetait en profondeur).
        // La zone reste collée au curseur dans toutes les vues ; Front/Side
        // deviennent les vues où la hauteur s'édite (convention multi-vues CAD).
        const [tx, ty, tz] = toThree(cz[0], cz[1], cz[2]);
        const camDirZ = new THREE.Vector3();
        camera.getWorldDirection(camDirZ);
        const planeZ = new THREE.Plane().setFromNormalAndCoplanarPoint(camDirZ, new THREE.Vector3(tx, ty, tz));
        const pt = new THREE.Vector3();
        if (!raycaster.ray.intersectPlane(planeZ, pt)) return;
        const [bx, by, bz] = fromThree(pt.x, pt.y, pt.z);
        s.updateZone(zone.id, zoneToParams(zone, [bx, by, bz]))
          .catch((err) => console.error('zone drag update failed:', err));
        return;
      }

      // Plan de projection du drag — le handle reste sur le plan horizontal
      // (shift vertical inexistant dans les macros, shiftZ=0) ; les objets
      // utilisent le plan face caméra passant par leur position — le plan
      // horizontal dégénère en vues Front/Side (caméra horizontale → rayon
      // quasi parallèle, mouvement écran projeté en profondeur) et la hauteur
      // d'un objet est une coordonnée éditable à part entière.
      let plane: THREE.Plane;
      if (draggingHandle) {
        const currentY = handleRef.current?.position.y ?? 0;
        plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -currentY);
      } else {
        const objPos = draggingObject !== null
          ? objectsRef.current?.[draggingObject]?.position ?? new THREE.Vector3()
          : new THREE.Vector3();
        const camDir = new THREE.Vector3();
        camera.getWorldDirection(camDir);
        plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, objPos);
      }
      const intersection = new THREE.Vector3();
      if (!raycaster.ray.intersectPlane(plane, intersection)) return;

      if (draggingHandle) {
        // Shift+drag = rotation (yaw) — shift lu en live : basculer
        // move↔rotate en cours de drag sans relâcher.
        if (e.shiftKey && dragStartPosRef.current) {
          const dx = e.clientX - dragStartPosRef.current.x;
          // 1 pixel = 0.5° de rotation
          const newYaw = dragStartYawRef.current + dx * 0.5;
          // Clamp à -180..180
          const clampedYaw = Math.max(-180, Math.min(180, newYaw));
          // Mettre à jour l'animation store (nouveau système)
          animStoreRef.current.updateCurrent({ yaw: clampedYaw });
          // Aussi mettre à jour les macros legacy pour compat
          setMacros({ ...macros, yaw: clampedYaw });
          return;
        }

        // Normal drag = move the whole trajectory (offset)
        // Utilise les positions du backend (global-positions) — pas de recalcul
        const mvts = movementsRef.current;
        const mvPosMap = useGraphStore.getState().movementPositions;
        let cx = 0, cy = 0, count = 0;

        if (mvts.length > 0) {
          // Multi-movement: utiliser les positions mergées du backend
          // Les positions du backend sont en coords Z-up (x, y=depth, z=up)
          // intersection est en coords Three.js Y-up (x, y=up, z=depth)
          // Pour le centroid, on utilise x et z (depth) du backend
          const globalPos = mvPosMap['global'];
          if (globalPos) {
            for (const p of globalPos) { cx += p.x; cy += p.y; count++; }
            if (count > 0) { cx /= count; cy /= count; }
          }
        }

        if (count > 0) {
          // intersection.x = Three.js x = backend x
          // intersection.z = Three.js z (depth) = backend y
          const newShiftX = intersection.x - cx;
          const newShiftY = intersection.z - cy;
          // Mettre à jour les macros legacy
          setMacros({
            ...macros,
            shiftX: newShiftX,
            shiftY: newShiftY,
            shiftZ: 0,
          });
          // Mettre à jour l'animation store (nouveau système)
          animStoreRef.current.updateCurrent({
            offset_x: newShiftX,
            offset_y: newShiftY,
          });
        } else {
          // VI2 — offline : rien ne joue, pas de positions live à lire.
          // Drag incrémental : le centroïde suit exactement le curseur,
          // shift += delta d'intersection. Robuste à la latence du
          // re-sampling (une forme absolue sur centroïde samplé y
          // accumulerait une erreur — le centroïde affiché inclut déjà
          // le shift). Baseline posée au premier move, nulle au up.
          const oc = getOfflineCentroid();
          if (oc) {
            if (handleDragBaseRef.current === null) {
              handleDragBaseRef.current = { x: intersection.x, z: intersection.z };
              return;
            }
            const dx = intersection.x - handleDragBaseRef.current.x;
            const dz = intersection.z - handleDragBaseRef.current.z;
            handleDragBaseRef.current = { x: intersection.x, z: intersection.z };
            if (dx === 0 && dz === 0) return;
            // Lecture FRAÎCHE du store — pas animStoreRef.current (snapshot
            // du dernier render React) : dans un drag, les move events se
            // succèdent sans render intermédiaire et une base stale ferait
            // écraser chaque write au lieu d'accumuler (mesuré en validation :
            // seul le delta du dernier event survivait, ~1/10 du geste).
            const cur = useMoveEditorStore.getState().current;
            useMoveEditorStore.getState().updateCurrent({
              offset_x: cur.offset_x + dx,
              offset_y: cur.offset_y + dz,
            });
          }
        }
      } else if (draggingObject !== null) {
        // Multi-drag : le même delta (dx, dz) est appliqué à tous les
        // membres de l'ensemble — les positions relatives sont préservées.
        // Baseline posée au premier move → pas de saut à l'accroche.
        const set = draggingSetRef.current;
        if (dragDeltaRef.current === null) {
          dragDeltaRef.current = { x: intersection.x, y: intersection.y, z: intersection.z };
          return;
        }
        const dx = intersection.x - dragDeltaRef.current.x;
        const dy = intersection.y - dragDeltaRef.current.y;
        const dz = intersection.z - dragDeltaRef.current.z;
        dragDeltaRef.current = { x: intersection.x, y: intersection.y, z: intersection.z };
        if (dx === 0 && dy === 0 && dz === 0) return;
        const store = useGraphStore.getState();
        for (const i of set) {
          const mesh = objectsRef.current[i];
          if (!mesh) continue;
          mesh.position.x += dx;
          mesh.position.y += dy;
          mesh.position.z += dz;
          // Conversion Three.js (x, y=up, z=depth) → backend (x, y=depth, z=up)
          const backendPos = fromThree(mesh.position.x, mesh.position.y, mesh.position.z);
          store.setManualPosition(i, backendPos);
          // Toujours invoquer — depuis P1.1 une position manuelle émet
          // même sans move live ; le throttle est keyed par objectIndex.
          pushManualPositionThrottled.current(i, backendPos);
        }
      }
    },
    [manipulateMode, draggingObject, draggingHandle, macros, setMacros, cameraRef, containerRef, handleRef, objectsRef, camGestures],
  );

  const handleManipulateUp = useCallback(
    (e: React.PointerEvent) => {
      camGestures.end(e);
      // Clôture du marquee : sélection des objets dont la projection écran
      // tombe dans le rectangle (sans test d'occlusion — convention DCC,
      // simple à comprendre). Clic à vide sans drag = désélection
      // classique. Les zones restent hors-scope : leur sélection est
      // unitaire (selectedZoneId), pas de multi-sélection de zones à ce
      // stade.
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
            const visibleObjs = objectsRef.current.filter((o) => o.visible);
            for (const obj of visibleObjs) {
              const p = obj.position.clone().project(camera);
              if (p.z < -1 || p.z > 1) continue;
              const sx = rect.left + ((p.x + 1) / 2) * rect.width;
              const sy = rect.top + ((1 - p.y) / 2) * rect.height;
              if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) {
                inside.add(objectsRef.current.indexOf(obj));
              }
            }
            s.setManipSelection(inside);
            if (inside.size === 1) s.setSelectedObjIndex([...inside][0]);
          }
        } else {
          // Clic à vide = désélection — convention CAD, valable pour les
          // deux types d'entités.
          if (s.manipSelection.size > 0) s.setManipSelection(new Set());
          s.setSelectedObjIndex(null);
          s.setSelectedZoneId(null);
        }
        try {
          (e.target as HTMLElement).releasePointerCapture(e.pointerId);
        } catch {
          // capture déjà relâchée — pas bloquant
        }
        return;
      }
      // Si on relâche un objet draggé, garder l'override (ne pas effacer)
      setDraggingObject(null);
      setDraggingHandle(false);
      draggingZoneRef.current = null;
      draggingSetRef.current = new Set();
      dragDeltaRef.current = null;
      dragStartPosRef.current = null;
      handleDragBaseRef.current = null;
      try {
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {
        // capture déjà relâchée (sortie de canvas, unmount) — pas bloquant
      }
    },
    [],
  );

  // Clic-droit = relâcher l'objet tenu — géré au niveau conteneur dans
  // Scene3D (pointerdown/up <6px <500ms + pickObjectIndexAt) pour marcher
  // dans TOUS les modes, pas seulement manipulate.

  // Scroll : scale la trajectoire UNIQUEMENT au-dessus du handle — ailleurs
  // la molette zoome la caméra (restauré : avant, scroll n'importe où
  // scalait et le zoom était impossible dans tous les modes interactifs).
  const handleManipulateWheel = useCallback(
    (e: React.WheelEvent) => {
      if (!manipulateMode) return;
      const camera = cameraRef.current;
      const container = containerRef.current;
      // Molette unifiée — résolution en couches : handle d'abord (petite
      // cible précise), zone sous le curseur ensuite (resize — même geste
      // que le scale du handle), zoom caméra enfin. Fin du zoom impossible
      // au-dessus d'une zone : le resize ne se déclenche que si le scroll
      // vise réellement sa surface.
      if (camera && container) {
        const rect = container.getBoundingClientRect();
        const ndc = new THREE.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          -((e.clientY - rect.top) / rect.height) * 2 + 1,
        );
        const raycaster = new THREE.Raycaster();
        raycaster.setFromCamera(ndc, camera);
        const onHandle = handleRef.current
          ? raycaster.intersectObject(handleRef.current).length > 0
          : false;
        if (!onHandle) {
          const zid = zoneIdAt?.(raycaster) ?? null;
          if (zid) {
            const s = useGraphStore.getState();
            const zone = s.zones.find((z) => z.id === zid);
            if (zone) {
              const dir = e.deltaY < 0 ? 1 : -1;
              const params = zone.shape.shape === 'sphere'
                ? zoneToParamsResized(zone, { radius: zone.shape.radius + dir * 0.25 })
                : zoneToParamsResized(zone, { scale: 1 + dir * 0.05 });
              s.updateZone(zone.id, params).catch((err) => console.error('zone resize failed:', err));
              return;
            }
          }
          camGestures.wheel(e);
          return;
        }
      }
      // deltaY < 0 = scroll up = agrandir
      const factor = e.deltaY < 0 ? 1.05 : 0.95;
      const animStore = animStoreRef.current;
      const newScale = Math.max(0.1, Math.min(4.0, animStore.current.scale * factor));
      animStore.updateCurrent({ scale: newScale });
      // Aussi mettre à jour les macros legacy
      setMacros({ ...useGraphStore.getState().macros, scale: newScale });
    },
    [manipulateMode, cameraRef, controlsRef, containerRef, handleRef, setMacros, zoneIdAt, camGestures],
  );

  return {
    draggingObject,
    setDraggingObject,
    draggingHandle,
    setDraggingHandle,
    draggingObjectRef,
    draggingSetRef,
    handleManipulateDown,
    handleManipulateMove,
    handleManipulateUp,
    handleManipulateWheel,
  };
}
