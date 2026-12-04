import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useGraphStore } from '../../store/useGraphStore';
import type { Zone } from '../../store/slices/spatialFxSlice';
import { toThree } from '../../utils/coords';
import { VIZ } from '../../utils/uiColors';


const MANUAL_COLOR = VIZ.zoneManual;
const HELD_COLOR = VIZ.zoneHeld;

interface ZoneVisualizationProps {
  sceneRef: React.RefObject<THREE.Scene | null>;
}

function disposeObject(obj: THREE.Object3D) {
  obj.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
      o.geometry.dispose();
      const m = o.material;
      if (Array.isArray(m)) m.forEach((mm) => mm.dispose());
      else (m as THREE.Material).dispose();
    }
  });
}

/// Construit les meshes d'une zone : volume translucide + wireframe,
/// plus une enveloppe externe étendue de `falloff` (zone de transition).
function buildZoneMeshes(zone: Zone, color: string): THREE.Object3D[] {
  const enabled = zone.enabled;
  const fillMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: enabled ? 0.07 : 0.02,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const wireMat = new THREE.MeshBasicMaterial({
    color,
    wireframe: true,
    transparent: true,
    opacity: enabled ? 0.3 : 0.08,
    depthWrite: false,
  });
  const shellMat = new THREE.MeshBasicMaterial({
    color,
    wireframe: true,
    transparent: true,
    opacity: enabled ? 0.12 : 0.04,
    depthWrite: false,
  });

  const meshes: THREE.Object3D[] = [];

  if (zone.shape.shape === 'sphere') {
    const { center, radius } = zone.shape;
    const [x, y, z] = toThree(center[0], center[1], center[2]);
    const geo = new THREE.SphereGeometry(Math.max(radius, 0.01), 24, 16);
    const solid = new THREE.Mesh(geo, fillMat);
    const wire = new THREE.Mesh(geo.clone(), wireMat);
    solid.position.set(x, y, z);
    wire.position.set(x, y, z);
    meshes.push(solid, wire);
    if (zone.falloff > 0) {
      const shell = new THREE.Mesh(
        new THREE.SphereGeometry(radius + zone.falloff, 24, 16),
        shellMat,
      );
      shell.position.set(x, y, z);
      meshes.push(shell);
    }
  } else {
    const { min, max } = zone.shape;
    const c = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    const [x, y, z] = toThree(c[0], c[1], c[2]);
    // backend (dx, dy, dz) → three (dx, dz, dy) — permutation d'axes comme toThree
    const sx = Math.max(max[0] - min[0], 0.01);
    const sy = Math.max(max[2] - min[2], 0.01);
    const sz = Math.max(max[1] - min[1], 0.01);
    const geo = new THREE.BoxGeometry(sx, sy, sz);
    const solid = new THREE.Mesh(geo, fillMat);
    const wire = new THREE.Mesh(geo.clone(), wireMat);
    solid.position.set(x, y, z);
    wire.position.set(x, y, z);
    meshes.push(solid, wire);
    if (zone.falloff > 0) {
      const f = zone.falloff * 2;
      const shell = new THREE.Mesh(
        new THREE.BoxGeometry(sx + f, sy + f, sz + f),
        shellMat,
      );
      shell.position.set(x, y, z);
      meshes.push(shell);
    }
  }
  return meshes;
}

/**
 * Visualisation 3D des zones d'effets spatiaux — volumes translucides
 * (sphere/box) + enveloppe de falloff, pour voir où l'effet agit.
 */
export const ZoneVisualization: React.FC<ZoneVisualizationProps> = ({ sceneRef }) => {
  const zones = useGraphStore((s) => s.zones);
  const showZones = useGraphStore((s) => s.viewerShowZones);
  const groupRef = useRef<THREE.Group | null>(null);

  // (Re)construit les meshes quand la liste des zones change
  const zonesKey = JSON.stringify(zones);
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (groupRef.current) {
      scene.remove(groupRef.current);
      disposeObject(groupRef.current);
    }
    const group = new THREE.Group();
    group.name = 'spatial-zones';
    // userData.zoneId sur chaque mesh d'une zone MANUELLE — le picking
    // unifié (hover/tap-select/manipulate) les raycaste par identité
    // stable. Les zones déclarées dans le graph global ne sont pas
    // éditables ici (leur source de vérité est le graphe, pas le slice FX).
    //
    zones.forEach((z) =>
      // Tenue = teinte programmer — l'état tenu est visible dans la scène
      // (WYSIWYG console : on sait toujours ce qu'on tient).
      buildZoneMeshes(z, z.held ? HELD_COLOR : MANUAL_COLOR).forEach((m) => {
        m.userData.isZone = true;
        m.userData.zoneId = z.id;
        // Opacité de base taguée — le boost hover/selection repart d'elle
        // sans avoir à redeviner le rôle du mesh (fill/wire/shell).
        if (m instanceof THREE.Mesh) {
          const mat = m.material as THREE.MeshBasicMaterial;
          m.userData.baseOpacity = mat.opacity;
        }
        group.add(m);
      })
    );
    scene.add(group);
    groupRef.current = group;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zonesKey, sceneRef]);

  // Toggle Z — masquage sans reconstruction : le groupe reste monté,
  // seule sa visibilité bascule (geste fréquent, zéro coût).
  useEffect(() => {
    if (groupRef.current) groupRef.current.visible = showZones;
  }, [showZones, zonesKey]);

  // Survol pré-sélection — même feedback que les objets (emissive chez
  // eux, opacité ici, MeshBasicMaterial n'a pas d'emissive) : la zone
  // détectée sous le pointeur se renforce avant même le clic.
  const hoveredEntity = useGraphStore((s) => s.hoveredEntity);
  const editingZoneId = useGraphStore((s) => s.editingZoneId);
  const selectedZoneId = useGraphStore((s) => s.selectedZoneId);
  const zoneSelection = useGraphStore((s) => s.zoneSelection);
  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    const hoveredId = hoveredEntity?.kind === 'zone' ? hoveredEntity.id : null;
    group.children.forEach((m) => {
      if (!(m instanceof THREE.Mesh) || m.userData.zoneId === undefined) return;
      const mat = m.material as THREE.MeshBasicMaterial;
      const base = (m.userData.baseOpacity as number) ?? mat.opacity;
      // Édition > sélection > survol > base — même hiérarchie que
      // l'emissive objets (VI3 : la sélection de zone était invisible
      // dans la scène — seuls l'édition et le hover avaient un rendu).
      // Membre de la sélection transverse OU récence — même cran (VI4c ph3).
      const inSelection = zoneSelection.has(m.userData.zoneId as string) || m.userData.zoneId === selectedZoneId;
      if (m.userData.zoneId === editingZoneId) mat.opacity = Math.min(base * 4.5, 0.95);
      else if (inSelection) mat.opacity = Math.min(base * 3.7, 0.9);
      else if (m.userData.zoneId === hoveredId) mat.opacity = Math.min(base * 3, 0.85);
      else mat.opacity = base;
    });
  }, [hoveredEntity, editingZoneId, selectedZoneId, zoneSelection, zonesKey]);

  // Cleanup à l'unmount — removeFromParent détache du parent réel (le ref
  // scene peut avoir été réassigné entre-temps).
  useEffect(() => {
    return () => {
      if (groupRef.current) {
        groupRef.current.removeFromParent();
        disposeObject(groupRef.current);
        groupRef.current = null;
      }
    };
  }, []);

  return null;
};
