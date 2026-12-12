/// UX-017 — cadrage de la sélection dans le viewer 3D (réflexe Blender/Unity
/// « F »). Géométrie pure, testable hors WebGL : la sphère englobante des
/// points visés + la distance caméra nécessaire pour la faire tenir dans le
/// champ. La direction de vue est PRÉSERVÉE (orbite mentale — recadrer ne
/// doit pas désorienter) ; seuls la distance et la cible bougent.

export type FrameSphere = {
  center: [number, number, number];
  radius: number;
};

/// Sphère englobante d'un nuage de points : centre = milieu de la boîte
/// englobante axis-aligned, rayon = distance max depuis ce centre (la
/// demi-diagonale ne suffit pas — un nuage asymétrique sortirait du champ).
export function boundingSphereOfPoints(
  points: Array<[number, number, number]>,
): FrameSphere | null {
  if (points.length === 0) return null;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const [x, y, z] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cz = (minZ + maxZ) / 2;
  let radius = 0;
  for (const [x, y, z] of points) {
    const d = Math.hypot(x - cx, y - cy, z - cz);
    if (d > radius) radius = d;
  }
  return { center: [cx, cy, cz], radius };
}

export interface FramingOptions {
  /// Air autour de la sphère — 1 = ajustement exact, 1.15 = respiration.
  margin?: number;
  /// Rayon plancher — un point unique (rayon 0) doit rester cadrable.
  minRadius?: number;
  /// Bornes des OrbitControls — le cadrage ne doit pas produire une
  /// distance que le contrôle corrigerait au premier drag.
  minDist?: number;
  maxDist?: number;
}

/// Calcule position+cible caméra pour cadrer la sphère.
/// - direction de vue conservée depuis (cameraPos - currentTarget)
/// - distance = rayon / sin(min(vfov, hfov)/2) × marge, clampée aux bornes
/// - hfov déduit du vfov et de l'aspect (le format portrait contraint plus)
export function computeFraming(
  sphere: FrameSphere,
  cameraPos: [number, number, number],
  currentTarget: [number, number, number],
  vfovDeg: number,
  aspect: number,
  opts: FramingOptions = {},
): { position: [number, number, number]; target: [number, number, number] } {
  const margin = opts.margin ?? 1.15;
  const radius = Math.max(sphere.radius, opts.minRadius ?? 1.5);

  // Direction de vue courante — fallback vertical si dégénérée (caméra
  // exactement sur la cible : aucune préférence, le dessus est neutre).
  let dx = cameraPos[0] - currentTarget[0];
  let dy = cameraPos[1] - currentTarget[1];
  let dz = cameraPos[2] - currentTarget[2];
  let len = Math.hypot(dx, dy, dz);
  if (len < 1e-9) {
    dx = 0; dy = 1; dz = 0.0001; // quasi-vertical, infime tilt pour la stabilité
    len = Math.hypot(dx, dy, dz);
  }
  const ux = dx / len, uy = dy / len, uz = dz / len;

  // Fit sphère : sin(fov/2) = r / d — couvre la sphère entière, pas juste
  // son projection plane (un nuage 3D a de la profondeur).
  const vfov = vfovDeg * (Math.PI / 180);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * Math.max(aspect, 1e-6));
  const halfFov = Math.min(vfov, hfov) / 2;
  let dist = (radius / Math.sin(halfFov)) * margin;
  if (opts.minDist != null) dist = Math.max(dist, opts.minDist);
  if (opts.maxDist != null) dist = Math.min(dist, opts.maxDist);

  const [cx, cy, cz] = sphere.center;
  return {
    position: [cx + ux * dist, cy + uy * dist, cz + uz * dist],
    target: [cx, cy, cz],
  };
}
