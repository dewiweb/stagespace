import { useEffect, useRef, MutableRefObject } from 'react';
import * as THREE from 'three';

interface UseManipulateHandleParams {
  sceneRef: MutableRefObject<THREE.Scene | null>;
  /// Formation désignée (editingSlotId != null) — reboot tranche 4a/5 :
  /// le handle est le corps manipulable du noun formation désigné. Le
  /// mode manipulate est supprimé, la désignation seule gouverne.
  formationDesignated: boolean;
}

/**
 * Crée le handle (octahedron) + trajectory line quand une formation est
 * désignée (editingSlotId). Position mise à jour dans le render loop.
 */

/**
 * Ajoute les facettes verbales à un handle (arrêté owner 5 déc. — option A) :
 * anneau horizontal = rotation yaw, boutons aux extrémités = échelle.
 * Enfants du mesh parent — la position suit sans travail du render loop.
 * Le corps de l'octaèdre reste la translation. Rendu discret mais
 * saisissable (l'éprouvé owner jugera le curseur visuel).
 */
function addFacets(parent: THREE.Mesh, scale: number) {
  const ringGeo = new THREE.TorusGeometry(0.5 * scale, 0.05, 8, 48);
  // Blanc cassé — teinte instrument neutre, distincte de l'orange
  // formation comme du cyan constellation : la facette appartient
  // au verbe, pas au noun.
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xeeeeee, transparent: true, opacity: 0.55 });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = Math.PI / 2; // tore horizontal — plan du yaw (three: y=up)
  ring.userData.facet = 'rotate';
  parent.add(ring);

  const knobGeo = new THREE.SphereGeometry(0.09 * scale, 12, 12);
  const knobMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 });
  for (const sign of [-1, 1]) {
    const knob = new THREE.Mesh(knobGeo, knobMat);
    knob.position.x = sign * 0.68 * scale;
    knob.userData.facet = 'scale';
    parent.add(knob);
  }
}

export function useManipulateHandle({ sceneRef, formationDesignated }: UseManipulateHandleParams) {
  const handleRef = useRef<THREE.Mesh | null>(null);
  const trajectoryLineRef = useRef<THREE.Line | null>(null);
  // Isobarycentre de la multi-sélection (arrêté owner 5 déc.) — mesh
  // permanent à visibilité pilotée par le render loop : la constellation
  // expose son centroïde comme la formation le sien. Teinte distincte
  // (cyan désaturé — l'orange reste la couleur de la formation).
  const constellationHandleRef = useRef<THREE.Mesh | null>(null);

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

    // Centroïde constellation — créé quelle que soit la désignation :
    // son noun (la multi-sélection) est indépendant de la formation.
    if (constellationHandleRef.current) {
      scene.remove(constellationHandleRef.current);
      constellationHandleRef.current.geometry.dispose();
      (constellationHandleRef.current.material as THREE.Material).dispose();
      constellationHandleRef.current = null;
    }
    const centGeo = new THREE.OctahedronGeometry(0.16, 0);
    const centMat = new THREE.MeshBasicMaterial({
      color: 0x66bbdd,
      transparent: true,
      opacity: 0.85,
    });
    const centMesh = new THREE.Mesh(centGeo, centMat);
    centMesh.visible = false; // le render loop l'allume si sélection ≥ 2
    addFacets(centMesh, 0.85);
    scene.add(centMesh);
    constellationHandleRef.current = centMesh;

    const active = formationDesignated;
    if (!active) return;

    // Handle = octahedron (position mise à jour dans le render loop)
    const handleGeo = new THREE.OctahedronGeometry(0.2, 0);
    const handleMat = new THREE.MeshBasicMaterial({
      color: 0xff8800,
      transparent: true,
      opacity: 0.8,
    });
    const handle = new THREE.Mesh(handleGeo, handleMat);
    addFacets(handle, 1);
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
  }, [formationDesignated, sceneRef]);

  return { handleRef, trajectoryLineRef, constellationHandleRef };
}
