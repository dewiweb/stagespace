import { useEffect, useRef, useState, MutableRefObject } from 'react';
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { useGraphStore } from '../store/useGraphStore';
import { useMoveEditorStore } from '../store/useMoveEditorStore';
import { translateDelta, rotateDelta, scaleRatio, MacroSnapshot } from '../utils/gizmoMapping';
import { setGizmoDragging } from '../utils/gizmoState';

interface UseTransformGizmoParams {
  sceneRef: MutableRefObject<THREE.Scene | null>;
  cameraRef: MutableRefObject<THREE.PerspectiveCamera | null>;
  containerRef: MutableRefObject<HTMLDivElement | null>;
  handleRef: MutableRefObject<THREE.Mesh | null>;
  manipulateMode: boolean;
}

export type GizmoMode = 'translate' | 'rotate' | 'scale';

/**
 * Chantier VI7 — l'octaèdre nu devient un vrai gizmo TransformControls
 * (stock three.js) : flèches translate, anneaux rotate, cube scale.
 * Chaque degré de liberté a sa poignée visible — la rotation quitte
 * Shift+drag, la violation disparaît par construction.
 *
 * Architecture : le gizmo est attaché au handle mesh existant (dont la
 * position reste data-driven — centroïde live ou offline). Pendant le
 * drag, le render loop cesse de repositionner le handle (gizmoState) ;
 * le delta depuis le pointerdown est converti en macros ABSOLUES et
 * écrit par le même double canal que l'ancien drag (animStore +
 * setMacros — la sémantique live/offline de VI2 est préservée
 * exactement). En fin de drag, rotation/scale de l'objet sont
 * réinitialisées : la transform visuelle repart data-driven.
 *
 * Le domElement passé aux contrôles est le CONTAINER — les couches
 * d'interaction overlay sont ses enfants, les events y bullent
 * naturellement ; les listeners natifs de TransformControls courent
 * avant les handlers React synthétiques (délégation à la racine), ce
 * qui garantit que tc.dragging est déjà vrai quand useManipulateMode
 * examine le même pointerdown.
 */
export function useTransformGizmo({
  sceneRef,
  cameraRef,
  containerRef,
  handleRef,
  manipulateMode,
}: UseTransformGizmoParams) {
  const tcRef = useRef<TransformControls | null>(null);
  const [mode, setModeState] = useState<GizmoMode>('translate');
  const dragStartRef = useRef<{
    macros: MacroSnapshot;
    pos: THREE.Vector3;
    quat: THREE.Quaternion;
    scale: number;
  } | null>(null);

  const setMode = (m: GizmoMode) => {
    setModeState(m);
    tcRef.current?.setMode(m);
  };

  // Création/destruction du gizmo avec le mode manipulate — retry rAF
  // car le handle mesh naît dans useManipulateHandle par la même
  // course (scene potentiellement pas prête au même tick).
  useEffect(() => {
    if (!manipulateMode) return;
    let cancelled = false;
    let raf = 0;
    let tc: TransformControls | null = null;
    let helper: THREE.Object3D | null = null;
    let sceneForCleanup: THREE.Scene | null = null;

    const tryCreate = () => {
      if (cancelled) return;
      const scene = sceneRef.current;
      const camera = cameraRef.current;
      const container = containerRef.current;
      const handle = handleRef.current;
      if (!scene || !camera || !container || !handle) {
        raf = requestAnimationFrame(tryCreate);
        return;
      }

      tc = new TransformControls(camera, container);
      tc.setMode(mode);
      tc.attach(handle);
      helper = tc.getHelper();
      scene.add(helper);
      sceneForCleanup = scene;
      tcRef.current = tc;

      tc.addEventListener('dragging-changed', (e) => {
        const isDragging = (e as unknown as { value: boolean }).value;
        setGizmoDragging(isDragging);
        if (isDragging) {
          const m = useGraphStore.getState().macros;
          dragStartRef.current = {
            macros: {
              shiftX: m.shiftX, shiftY: m.shiftY, shiftZ: m.shiftZ,
              yaw: m.yaw, pitch: m.pitch, roll: m.roll, scale: m.scale,
            },
            pos: handle.position.clone(),
            quat: handle.quaternion.clone(),
            scale: handle.scale.x,
          };
        } else {
          dragStartRef.current = null;
          // Fin de drag — la transform de l'objet repart data-driven :
          // rotation/scale ne sont que des véhicules du delta, pas des
          // états persistants (la position sera réécrite par le render
          // loop à la frame suivante).
          handle.rotation.set(0, 0, 0);
          handle.scale.set(1, 1, 1);
        }
      });

      tc.addEventListener('objectChange', () => {
        const start = dragStartRef.current;
        if (!start) return;
        const g = useGraphStore.getState();
        const anim = useMoveEditorStore.getState();
        const writeMacros = (patch: Partial<MacroSnapshot>) => {
          g.setMacros({ ...useGraphStore.getState().macros, ...patch });
        };
        if (tc!.mode === 'translate') {
          const d = handle.position.clone().sub(start.pos);
          const abs = translateDelta(start.macros, d.x, d.y, d.z);
          writeMacros(abs);
          anim.updateCurrent({ offset_x: abs.shiftX, offset_y: abs.shiftY, offset_z: abs.shiftZ });
        } else if (tc!.mode === 'rotate') {
          // Delta quaternioniel → euler YXZ (yaw dominant). Extraction
          // dans le repère de l'objet — approximation acceptable pour
          // des rotations incrémentales, validée en live.
          const dq = handle.quaternion.clone().multiply(start.quat.clone().invert());
          const euler = new THREE.Euler().setFromQuaternion(dq, 'YXZ');
          const abs = rotateDelta(start.macros, euler.x, euler.y, euler.z);
          writeMacros(abs);
          anim.updateCurrent({ yaw: abs.yaw, pitch: abs.pitch, roll: abs.roll });
        } else {
          const ratio = handle.scale.x / (start.scale || 1);
          const abs = scaleRatio(start.macros, ratio);
          writeMacros({ scale: abs });
          anim.updateCurrent({ scale: abs });
        }
      });
    };
    raf = requestAnimationFrame(tryCreate);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      setGizmoDragging(false);
      if (tc) {
        tc.detach();
        tc.dispose();
        tcRef.current = null;
      }
      if (helper && sceneForCleanup) {
        sceneForCleanup.remove(helper);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manipulateMode]);

  // Clés W/E/R — la convention des éditeurs (three.js editor inclus) —
  // actives seulement en manipulate et hors saisie de texte.
  useEffect(() => {
    if (!manipulateMode) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'w' || e.key === 'W') setMode('translate');
      else if (e.key === 'e' || e.key === 'E') setMode('rotate');
      else if (e.key === 'r' || e.key === 'R') setMode('scale');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [manipulateMode]);

  return { tcRef, mode, setMode };
}
