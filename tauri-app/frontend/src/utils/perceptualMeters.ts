/// Perceptual meters (A-PERC) — ce que le public PERÇOIT, pas ce que le
/// moteur calcule. La littérature (docs/research/spatial-object-mixing-study) :
///
/// - **Legibility** — la vitesse ANGULAIRE au point d'écoute est le
///   paramètre cardinal (pas la vitesse métrique) : MAMA ~1-3°/s de
///   seuil de perception, flou de localisation au-delà d'un seuil de
///   vitesse angulaire. Un move à 8 m/s est illisible à 2 m, fluide à 15 m.
/// - **Looming** — l'approche est systématiquement surestimée (Neuhoff)
///   avec signature émotionnelle mesurée : le seul geste spatial à effet
///   prouvé. Vitesse radiale négative = approche.
/// - **Vection** — la rotation cohérente du champ entier induit le
///   sentiment d'auto-mouvement (Riecke) ; puissant, à doser (~10-15 s).
///
/// Seuils par défaut [2°, 30°]/s — valeurs de craft ajustables, la
/// littérature donne des ordres de grandeur, pas des constantes exactes.

export interface PerceptualThresholds {
  /// En dessous : mouvement imperceptible (MAMA ~1-3°/s).
  mamaDegPerSec: number;
  /// Au-delà : flou de localisation (l'image spatiale se brouille).
  blurDegPerSec: number;
}

export const DEFAULT_THRESHOLDS: PerceptualThresholds = {
  mamaDegPerSec: 2,
  blurDegPerSec: 30,
};

export interface LegibilityMeter {
  /// Vitesse angulaire médiane en °/s au point d'écoute.
  medianDegPerSec: number;
  /// Proportions de temps passé dans chaque bande (0-1, somme ≈ 1).
  pctImperceptible: number;
  pctLegible: number;
  pctBlur: number;
}

export interface LoomingMeter {
  /// Approche la plus rapide (m/s, positif = vers l'auditeur).
  maxApproachMs: number;
  /// Proportion du temps passé en approche (0-1).
  approachPct: number;
}

export interface VectionMeter {
  /// Cohérence rotationnelle du champ (0-1) — tous les objets tournent-ils
  /// ensemble autour de l'auditeur ? 1 = rotation parfaitement cohérente.
  coherence: number;
  /// Proportion du temps en rotation cohérente (0-1).
  rotationPct: number;
}

export interface PerceptualMeters {
  legibility: LegibilityMeter;
  looming: LoomingMeter;
  vection: VectionMeter;
}

type Point = [number, number, number, number]; // [t, x, y, z]
type Listener = [number, number, number];

const sub = (p: Point, l: Listener): [number, number, number] => [p[1] - l[0], p[2] - l[1], p[3] - l[2]];

/// Angle horizontal (plan x/y — le plan de localisation dominant) entre
/// deux positions relatives, signé par le produit vectoriel (rotation).
function signedAngle(a: [number, number, number], b: [number, number, number]): number {
  const cross = a[0] * b[1] - a[1] * b[0];
  const dot = a[0] * b[0] + a[1] * b[1];
  return Math.atan2(cross, dot);
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/// Calcule les meters d'une trajectoire multi-objets échantillonnée.
/// `paths` = objets → points [t,x,y,z] triés en t ; `listener` = point
/// d'écoute (défaut origine — le sweet spot).
export function computePerceptualMeters(
  paths: Array<{ points: Point[] }>,
  listener: Listener = [0, 0, 0],
  thresholds: PerceptualThresholds = DEFAULT_THRESHOLDS,
): PerceptualMeters {
  const angSpeeds: number[] = [];
  const radialVels: number[] = [];
  // Cohérence vection : à chaque pas de temps, les objets tournent-ils
  // dans le même sens autour de l'auditeur ?
  let rotationSteps = 0;
  let totalSteps = 0;
  const signAgreement: number[] = [];

  // Pas de temps communs — on évalue la cohérence par index de sample
  // (les paths partagent le même sampling par construction).
  const nSamples = Math.min(...paths.map((p) => p.points.length));
  for (let i = 1; i < nSamples; i++) {
    const signs: number[] = [];
    for (const path of paths) {
      const p0 = sub(path.points[i - 1], listener);
      const p1 = sub(path.points[i], listener);
      const dt = Math.max(1e-6, path.points[i][0] - path.points[i - 1][0]);
      // Vitesse angulaire horizontale — le plan de localisation dominant.
      const dTheta = signedAngle(p0, p1);
      angSpeeds.push((Math.abs(dTheta) * 180) / Math.PI / dt);
      signs.push(Math.sign(dTheta));
      // Vitesse radiale 3D — l'approche concerne toute la sphère.
      const r0 = Math.hypot(...p0);
      const r1 = Math.hypot(...p1);
      radialVels.push((r1 - r0) / dt);
    }
    // Cohérence : proportion du champ partageant le sens dominant.
    if (signs.length > 1) {
      totalSteps++;
      const pos = signs.filter((s) => s > 0).length;
      const neg = signs.filter((s) => s < 0).length;
      const agree = Math.max(pos, neg) / signs.length;
      signAgreement.push(agree);
      if (agree >= 0.99) rotationSteps++;
    }
  }

  const legible = angSpeeds.filter(
    (w) => w >= thresholds.mamaDegPerSec && w <= thresholds.blurDegPerSec,
  ).length;
  const imperceptible = angSpeeds.filter((w) => w < thresholds.mamaDegPerSec).length;
  const blur = angSpeeds.filter((w) => w > thresholds.blurDegPerSec).length;
  const total = Math.max(1, angSpeeds.length);

  // Deadband perceptuel : 1 mm/s n'est pas un loom — sans lui le bruit
  // numérique d'une orbite parfaite compterait comme de l'approche.
  const LOOM_DEADBAND = 1e-3;
  const approaches = radialVels.filter((v) => v < -LOOM_DEADBAND).map((v) => -v);

  return {
    legibility: {
      medianDegPerSec: median(angSpeeds),
      pctImperceptible: imperceptible / total,
      pctLegible: legible / total,
      pctBlur: blur / total,
    },
    looming: {
      maxApproachMs: approaches.length > 0 ? Math.max(...approaches) : 0,
      approachPct: approaches.length / Math.max(1, radialVels.length),
    },
    vection: {
      coherence: signAgreement.length > 0 ? signAgreement.reduce((a, b) => a + b, 0) / signAgreement.length : 0,
      rotationPct: totalSteps > 0 ? rotationSteps / totalSteps : 0,
    },
  };
}
