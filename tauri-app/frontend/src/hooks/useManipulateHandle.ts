import { useEffect, useRef, MutableRefObject } from 'react';
import * as THREE from 'three';

interface UseManipulateHandleParams {
  sceneRef: MutableRefObject<THREE.Scene | null>;
  manipulateMode: boolean;
  /// Formation désignée (editingSlotId != null) — reboot tranche 4a :
  /// le handle est le corps manipulable du noun formation désigné, PAS
  /// une fixture du mode manipulate (frontière-noun, arrêté owner).
  formationDesignated: boolean;
}

/**
 * Crée le handle (octahedron) + trajectory line quand une formation est
 * désignée (editingSlotId) ou en manipulateMode (transitoire — tranche 5
 * supprimera le mode). Position mise à jour dans le render loop.
 */
export function useManipulateHandle({ sceneRef, manipulateMode, formationDesignated }: UseManipulateHandleParams) {
  const handleRef = useRef<THREE.Mesh | null>(null);
  const trajectoryLineRef = useRef<THREE.Line | null>(null);

  useEffect(() => {
    let cancelled = false;
    let raf = 0;
    const syncHandle = () => {
    if (cancelled) return;
    const scene = sceneRef.current;
    if (!scene) {
      // Retry à la frame suivante si la scène n'existe pas encore —
      // même course que useObjects3D/useHolMarkers (StrictMode remount).
      if (!cancelled) raf = requestAnimationFrame(syncHandle);
      return;
    }

    // Remove old handle + line
    if (handleRef.current) {
      scene.remove(handleRef.current);
      handleRef.current.geometry.dispose();
      (handleRef.current.material as THREE.Material).dispose();
      handleRef.current = null;
    }
    if (trajectoryLineRef.current) {
      scene.remove(trajectoryLineRef.current);
      trajectoryLineRef.current.geometry.dispose();
      (trajectoryLineRef.current.material as THREE.Material).dispose();
      trajectoryLineRef.current = null;
    }

    const active = manipulateMode || formationDesignated;
    if (!active) return;

    // Handle = octahedron (position mise à jour dans le render loop)
    const handleGeo = new THREE.OctahedronGeometry(0.2, 0);
    const handleMat = new THREE.MeshBasicMaterial({
      color: 0xff8800,
      transparent: true,
      opacity: 0.8,
    });
    const handle = new THREE.Mesh(handleGeo, handleMat);
    scene.add(handle);
    handleRef.current = handle;

    // Trajectory line — geometry vide au départ, mise à jour dans le render loop
    const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0)]);
    const lineMat = new THREE.LineDashedMaterial({
      color: 0xff8800,
      dashSize: 0.15,
      gapSize: 0.1,
      transparent: true,
      opacity: 0.5,
    });
    const line = new THREE.Line(lineGeo, lineMat);
    line.computeLineDistances();
    scene.add(line);
    trajectoryLineRef.current = line;
    };
    syncHandle();
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [manipulateMode, formationDesignated, sceneRef]);

  return { handleRef, trajectoryLineRef };
}
