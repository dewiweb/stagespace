import { DRAG_THRESHOLD_PX } from '../utils/interactionConstants';
import { useRef, useCallback, useMemo, MutableRefObject } from 'react';import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { dollyCamera } from '../utils/three';

interface UseCameraGesturesParams {
  cameraRef: MutableRefObject<THREE.PerspectiveCamera | null>;
  controlsRef: MutableRefObject<OrbitControls | null>;
  containerRef: MutableRefObject<HTMLDivElement | null>;
}

/**
 * Gestes caméra unifiés — chantier VI1 (docs/design/viewer-interaction-review.md).
 * La caméra est INFRASTRUCTURELLE : manœuvrable dans tous les modes, jamais
 * verrouillée. OrbitControls étant désactivés dans les modes interactifs,
 * ce hook fournit la navigation manuelle partagée :
 *
 * - **orbite** : middle-drag ou Alt+left-drag (sphérique autour du target)
 * - **pan** : right-drag — le tap-droit reste au menu contextuel : le pan ne
 *   s'arme qu'au-delà du seuil de drag (6px), donc un clic droit immobile
 *   ne bouge jamais la caméra et le menu s'ouvre normalement au relâchement
 * - **zoom** : molette — délégué à `dollyCamera` (les modes gardent leur
 *   layering : cible transformable d'abord, zoom caméra ensuite)
 *
 * Usage dans un mode : tryStart en tête du pointerdown (true = la caméra
 * possède le geste, le mode ne fait rien), move dans le pointermove,
 * end dans le pointerup/cancel.
 */
export function useCameraGestures({ cameraRef, controlsRef, containerRef }: UseCameraGesturesParams) {
  // 'orbit' | 'pan' — un seul geste caméra à la fois. pan ne s'arme qu'au
  // mouvement (pending) : le tap droit reste disponible pour les menus.
  const gestureRef = useRef<{
    kind: 'orbit' | 'pan';
    x: number;
    y: number;
    pending: boolean;
  } | null>(null);

  const tryStart = useCallback(
    (e: React.PointerEvent): boolean => {
      // Orbite : middle-drag ou Alt+left-drag — immédiat, pas de conflit.
      if (e.button === 1 || (e.button === 0 && e.altKey)) {
        gestureRef.current = { kind: 'orbit', x: e.clientX, y: e.clientY, pending: false };
        try {
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        } catch {
          // pointeur inactif (synthétique ou déjà relâché) — pas bloquant
        }
        e.preventDefault();
        return true;
      }
      // Pan : right-drag — armé en pending, n'entre en action qu'au-delà
      // du seuil. Retourne false : le mode peut traiter le down (ex. aucun
      // mode n'utilise le drag droit aujourd'hui), le move décidera.
      if (e.button === 2) {
        gestureRef.current = { kind: 'pan', x: e.clientX, y: e.clientY, pending: true };
        return false;
      }
      return false;
    },
    [],
  );

  const move = useCallback(
    (e: React.PointerEvent): boolean => {
      const g = gestureRef.current;
      if (!g) return false;
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      if (!camera || !controls) return false;

      if (g.pending) {
        // Seuil tap/drag — en dessous, c'est peut-être un clic (menu).
        if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < DRAG_THRESHOLD_PX) return true;
        g.pending = false;
        g.x = e.clientX;
        g.y = e.clientY;
        try {
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
        } catch {
          // pointeur inactif — pas bloquant
        }
        return true;
      }

      const dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      g.x = e.clientX;
      g.y = e.clientY;
      const target = controls.target;

      if (g.kind === 'orbit') {
        // Orbite sphérique — même cinématique que l'ancien code manipulate :
        // theta horizontal, phi vertical clampé loin des pôles.
        const offset = camera.position.clone().sub(target);
        const sph = new THREE.Spherical().setFromVector3(offset);
        sph.theta -= dx * 0.006;
        sph.phi = Math.max(0.05, Math.min(Math.PI - 0.05, sph.phi - dy * 0.006));
        offset.setFromSpherical(sph);
        camera.position.copy(target).add(offset);
        camera.lookAt(target);
      } else {
        // Pan : translation caméra+target dans le plan écran, à l'échelle
        // de la distance — le monde suit le curseur (convention DCC).
        const container = containerRef.current;
        if (!container) return true;
        const rect = container.getBoundingClientRect();
        const dist = camera.position.distanceTo(target);
        const worldPerPx = (2 * dist * Math.tan((camera.fov * Math.PI) / 360)) / rect.height;
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
        const offset = right.multiplyScalar(-dx * worldPerPx).add(up.multiplyScalar(dy * worldPerPx));
        camera.position.add(offset);
        target.add(offset);
      }
      controls.update();
      return true;
    },
    [cameraRef, controlsRef, containerRef],
  );

  const end = useCallback((_e: React.PointerEvent) => {
    gestureRef.current = null;
  }, []);

  /// true si un geste caméra est engagé (orbite/pan actifs ou pan armé) —
  /// les modes ne doivent pas démarrer de drag d'entité pendant ce temps.
  const isActive = useCallback(() => gestureRef.current !== null, []);

  /// Molette — zoom caméra standard. Les modes l'appellent en dernier
  /// ressort de leur layering (après les cibles transformables).
  const wheel = useCallback(
    (e: React.WheelEvent) => {
      dollyCamera(controlsRef.current ?? null, e.deltaY < 0 ? 0.92 : 1.08);
    },
    [controlsRef],
  );

  // Objet memoïsé — les modes l'incluent dans les deps de leurs handlers ;
  // sans ça chaque render recréerait la chaîne de callbacks pour rien.
  return useMemo(
    () => ({ tryStart, move, end, isActive, wheel }),
    [tryStart, move, end, isActive, wheel],
  );
}
