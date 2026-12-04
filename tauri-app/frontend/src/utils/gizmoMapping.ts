/// Mapping pur gizmo TransformControls → macros du move — chantier VI7.
///
/// Le gizmo mute la transform de l'objet auquel il est attaché ; ces
/// fonctions convertissent le delta depuis le début du drag en valeurs
/// ABSOLUES de macros (le drag repart toujours de l'instantané pris au
/// pointerdown). Logique pure, sans three.js ni stores — testable.
///
/// Coordonnées : three.js est Y-up (x, y=up, z=depth-croissant-vers
/// l'avant-scène) ; le backend est Z-up (x, y=depth, z=up). La
/// conversion suit celle de utils/coords : three.y ↔ backend.z (up),
/// three.z ↔ backend.y (depth), x commun.

export interface MacroSnapshot {
  shiftX: number;
  shiftY: number;
  shiftZ: number;
  yaw: number;
  pitch: number;
  roll: number;
  scale: number;
}

/// Valeurs absolues après un delta de translation three.js.
/// shiftY/offet_y = depth (three.z), shiftZ/offset_z = up (three.y) —
/// la translation verticale est un vrai degré de liberté du gizmo
/// (l'ancien drag-plane horizontal la rendait inaccessible).
export function translateDelta(
  start: MacroSnapshot,
  dx: number,
  dy: number,
  dz: number,
): Pick<MacroSnapshot, 'shiftX' | 'shiftY' | 'shiftZ'> {
  return {
    shiftX: start.shiftX + dx,
    shiftY: start.shiftY + dz,
    shiftZ: start.shiftZ + dy,
  };
}

/// Valeurs absolues après un delta de rotation (euler three.js,
/// extrait en ordre YXZ — yaw dominant). yaw = rotation autour de
/// l'up (three.y = backend.z) ; pitch autour de three.x ; roll autour
/// de three.z (depth). Les signes de pitch/roll sont validés en live —
/// le mapping euler multi-axes n'est pas triviallement séparable.
export function rotateDelta(
  start: MacroSnapshot,
  eulerX: number,
  eulerY: number,
  eulerZ: number,
): Pick<MacroSnapshot, 'yaw' | 'pitch' | 'roll'> {
  const deg = (r: number) => (r * 180) / Math.PI;
  const clamp = (v: number) => Math.max(-180, Math.min(180, v));
  return {
    yaw: clamp(start.yaw + deg(eulerY)),
    pitch: clamp(start.pitch + deg(eulerX)),
    roll: clamp(start.roll + deg(eulerZ)),
  };
}

/// Valeur absolue après un ratio de scale uniforme — clampé comme le
/// wheel-scale historique (0.1..5, cohérent avec les macros live).
export function scaleRatio(start: MacroSnapshot, ratio: number): number {
  return Math.max(0.1, Math.min(5, start.scale * ratio));
}
