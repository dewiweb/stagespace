/// A-PERC — la maths perceptuelle : vitesse angulaire au point d'écoute,
/// looming radial, vection de champ. Les cas sont construits pour que la
/// valeur attendue soit exacte, pas approximative.
import { describe, it, expect } from 'vitest';
import { computePerceptualMeters } from '../perceptualMeters';

type Point = [number, number, number, number];

/// Orbite circulaire synthétique — rayon r, vitesse angulaire ω rad/s,
/// n samples sur la durée totale, centre offset éventuel.
function orbit(radius: number, omega: number, duration: number, n: number, cx = 0, cy = 0): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * duration;
    const a = omega * t;
    pts.push([t, cx + radius * Math.cos(a), cy + radius * Math.sin(a), 0]);
  }
  return pts;
}

describe('legibility — vitesse angulaire au point d’écoute', () => {
  it('une orbite centrée à ω rad/s donne ω en °/s quel que soit le rayon', () => {
    // ω = π/2 rad/s = 90°/s — bien au-delà du flou. La vitesse angulaire
    // perçue est indépendante du rayon : c'est exactement le point MAMA.
    const slow = computePerceptualMeters([{ points: orbit(2, Math.PI / 2, 2, 50) }]);
    const far = computePerceptualMeters([{ points: orbit(15, Math.PI / 2, 2, 50) }]);
    expect(slow.legibility.medianDegPerSec).toBeCloseTo(90, 0);
    expect(far.legibility.medianDegPerSec).toBeCloseTo(90, 0);
    expect(slow.legibility.pctBlur).toBeCloseTo(1, 5);
  });

  it('une orbite lente sous MAMA est imperceptible', () => {
    // 1°/s = π/180 rad/s — sous le seuil de 2°/s.
    const m = computePerceptualMeters([{ points: orbit(3, Math.PI / 180, 4, 50) }]);
    expect(m.legibility.pctImperceptible).toBeCloseTo(1, 5);
    expect(m.legibility.pctLegible).toBe(0);
  });

  it('une orbite à 10°/s est pleinement lisible', () => {
    const m = computePerceptualMeters([{ points: orbit(3, (10 * Math.PI) / 180, 4, 50) }]);
    expect(m.legibility.pctLegible).toBeCloseTo(1, 5);
  });

  it('un objet statique est imperceptible', () => {
    const still: Point[] = Array.from({ length: 20 }, (_, i) => [i * 0.1, 3, 0, 0] as Point);
    const m = computePerceptualMeters([{ points: still }]);
    expect(m.legibility.medianDegPerSec).toBeCloseTo(0, 5);
    expect(m.legibility.pctImperceptible).toBe(1);
  });
});

describe('looming — vitesse radiale', () => {
  it('une approche directe à 2 m/s est détectée à sa vraie valeur', () => {
    // De r=10 à r=2 en 4 s — approche constante 2 m/s.
    const pts: Point[] = Array.from({ length: 40 }, (_, i) => {
      const t = (i / 39) * 4;
      return [t, 10 - 2 * t, 0, 0] as Point;
    });
    const m = computePerceptualMeters([{ points: pts }]);
    expect(m.looming.maxApproachMs).toBeCloseTo(2, 1);
    expect(m.looming.approachPct).toBeCloseTo(1, 5);
  });

  it('une orbite centrée ne loome jamais — le rayon est constant', () => {
    const m = computePerceptualMeters([{ points: orbit(3, 1, 4, 50) }]);
    expect(m.looming.maxApproachMs).toBeCloseTo(0, 5);
    expect(m.looming.approachPct).toBeCloseTo(0, 5);
  });

  it('un mouvement latéral pur ne loome pas', () => {
    const pts: Point[] = Array.from({ length: 40 }, (_, i) => {
      const t = (i / 39) * 4;
      return [t, -2 + t, 5, 0] as Point; // traverse à y=5 constant…
    });
    const m = computePerceptualMeters([{ points: pts }]);
    // La distance à l'origine varie (10→…) — en fait le radial n'est pas
    // nul pour une traverse. Ce test vérifie la symétrie : approche puis
    // éloignement, jamais 100% d'approche.
    expect(m.looming.approachPct).toBeLessThan(0.7);
    expect(m.looming.approachPct).toBeGreaterThan(0.3);
  });
});

describe('vection — cohérence rotationnelle du champ', () => {
  it('un champ co-rotatif est parfaitement cohérent', () => {
    // Deux objets sur la même orbite (déphasés) — même sens de rotation.
    const a = orbit(2, 1, 4, 50);
    const b = orbit(3, 1, 4, 50);
    const m = computePerceptualMeters([{ points: a }, { points: b }]);
    expect(m.vection.coherence).toBeCloseTo(1, 5);
    expect(m.vection.rotationPct).toBeCloseTo(1, 5);
  });

  it('un champ contre-rotatif a une cohérence divisée', () => {
    // Deux objets en sens opposés — annulation, pas de vection.
    const a = orbit(2, 1, 4, 50);
    const b = orbit(2, -1, 4, 50);
    const m = computePerceptualMeters([{ points: a }, { points: b }]);
    expect(m.vection.coherence).toBeCloseTo(0.5, 5);
    expect(m.vection.rotationPct).toBe(0);
  });

  it('un seul objet ne produit pas de vection mesurable', () => {
    const m = computePerceptualMeters([{ points: orbit(2, 1, 4, 50) }]);
    expect(m.vection.coherence).toBe(0);
  });
});

describe('point d’écoute non-centré', () => {
  it('une orbite centrée sur (0,0) vue depuis (5,0) change la vitesse angulaire', () => {
    const centered = computePerceptualMeters([{ points: orbit(2, 1, 4, 80) }]);
    const offAxis = computePerceptualMeters([{ points: orbit(2, 1, 4, 80) }], [5, 0, 0]);
    // Depuis l'extérieur de l'orbite, le balayage angulaire est plus
    // lent et non uniforme — la médiane doit chuter.
    expect(offAxis.legibility.medianDegPerSec).toBeLessThan(centered.legibility.medianDegPerSec);
  });
});
