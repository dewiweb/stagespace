import { MutableRefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

interface UseInteractionModesParams {
  controlsRef: MutableRefObject<OrbitControls | null>;
  rendererRef: MutableRefObject<THREE.WebGLRenderer | null>;
  drawMode: boolean;
  manipulateMode: boolean;
  assignMode: boolean;
}

/**
 * Gère les pointer events du canvas WebGL selon le mode (draw/manipulate).
 *
 * OrbitControls est définitivement hors input (reboot tranche 1) : le
 * neutre est possédé par l'épine (useInputSpine — arbitrage par cible)
 * et les modes interactifs ont leur propre orbite manuelle. L'instance
 * survit comme rig passif — target + update() idempotent sans input.
 *
 * Mutation impérative de refs Three.js — pas besoin de useEffect car :
 * - ce sont des refs (pas du DOM React)
 * - la mutation est idempotente et cheap
 * - pas de cleanup nécessaire
 */
export function useInteractionModes({
  controlsRef,
  rendererRef,
  drawMode,
  manipulateMode,
  assignMode,
}: UseInteractionModesParams) {
  const interactMode = drawMode || manipulateMode || assignMode;
  if (controlsRef.current) {
    controlsRef.current.enabled = false;
  }
  // Le canvas WebGL reçoit les events seulement quand OrbitControls est actif
  // (sinon les couches draw/manipulate au-dessus s'en chargent)
  if (rendererRef.current) {
    rendererRef.current.domElement.style.pointerEvents = interactMode ? 'none' : 'auto';
  }
}
