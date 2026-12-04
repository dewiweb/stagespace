import * as THREE from 'three';

/**
 * cameraControl — orbite / pan manuels pour l'épine d'input (reboot).
 *
 * OrbitControls est une porte binaire (activé = mange tout l'input,
 * désactivé = rien) incompatible avec l'arbitrage par cible : la caméra
 * du neutre est réimplémentée ici (plan d'implémentation, décision
 * d'architecture). Le zoom reste `dollyCamera` (utils/three) qui clampe
 * déjà min/max distance.
 *
 * L'instance OrbitControls survit comme RIG passif (target + update
 * idempotent sans input) — jamais comme processeur d'événements.
 */

/// Orbite sphérique autour du target — même cinématique que l'orbite
/// manipulate existante (theta horizontal, phi vertical clampé contre
/// les pôles). dx/dy en pixels écran, sensibilité reprise de l'existant.
export function orbitCamera(
  camera: THREE.PerspectiveCamera,
  target: THREE.Vector3,
  dx: number,
  dy: number,
) {
  const offset = camera.position.clone().sub(target);
  const sph = new THREE.Spherical().setFromVector3(offset);
  sph.theta -= dx * 0.006;
  sph.phi = Math.max(0.05, Math.min(Math.PI - 0.05, sph.phi - dy * 0.006));
  offset.setFromSpherical(sph);
  camera.position.copy(target).add(offset);
  camera.lookAt(target);
}

/// Pan dans le plan écran — translation caméra ET target (le pivot
/// d'orbite suit : la caméra ne tourne pas en panant). Le monde suit le
/// curseur (convention grab-the-world) : drag à droite déplace la caméra
/// à gauche, la scène paraît suivre la main.
/// Mise à l'échelle par la distance au target — le monde reste collé au
/// curseur quelle que soit la profondeur de vue.
export function panCamera(
  camera: THREE.PerspectiveCamera,
  target: THREE.Vector3,
  dx: number,
  dy: number,
  viewportHeightPx: number,
) {
  if (viewportHeightPx <= 0) return;
  const dist = camera.position.distanceTo(target);
  if (dist < 1e-9) return;
  const fovRad = (camera.fov * Math.PI) / 180;
  const worldPerPixel = (2 * dist * Math.tan(fovRad / 2)) / viewportHeightPx;
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
  const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
  const translation = right
    .multiplyScalar(-dx * worldPerPixel)
    .addScaledVector(up, dy * worldPerPixel);
  camera.position.add(translation);
  target.add(translation);
  camera.lookAt(target);
}
