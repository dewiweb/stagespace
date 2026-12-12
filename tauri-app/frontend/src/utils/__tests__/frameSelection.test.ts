import { describe, it, expect } from 'vitest';
import { boundingSphereOfPoints, computeFraming } from '../frameSelection';

describe('boundingSphereOfPoints', () => {
  it('retourne null pour un nuage vide', () => {
    expect(boundingSphereOfPoints([])).toBeNull();
  });

  it('point unique — centre = le point, rayon nul', () => {
    const s = boundingSphereOfPoints([[2, 3, 1]]);
    expect(s).not.toBeNull();
    expect(s!.center).toEqual([2, 3, 1]);
    expect(s!.radius).toBeCloseTo(0);
  });

  it('centre = milieu de la boîte englobante', () => {
    const s = boundingSphereOfPoints([
      [0, 0, 0],
      [4, 0, 0],
      [0, 4, 0],
      [4, 4, 0],
    ]);
    expect(s!.center[0]).toBeCloseTo(2);
    expect(s!.center[1]).toBeCloseTo(2);
    expect(s!.center[2]).toBeCloseTo(0);
    // coin à distance √8 ≈ 2.83 du centre
    expect(s!.radius).toBeCloseTo(Math.sqrt(8), 5);
  });

  it('le rayon couvre le point le plus lointain (pas seulement la demi-diagonale)', () => {
    // deux points proches + un lointain : le centre AABB est tiré vers
    // le lointain mais le rayon doit couvrir les proches
    const s = boundingSphereOfPoints([
      [0, 0, 0],
      [0.1, 0, 0],
      [10, 0, 0],
    ]);
    expect(s!.center[0]).toBeCloseTo(5);
    // max distance depuis le centre : 5 (les deux extrêmes)
    expect(s!.radius).toBeCloseTo(5, 5);
  });
});

describe('computeFraming', () => {
  const sphere = { center: [0, 0, 0] as [number, number, number], radius: 2 };

  it('target = centre de la sphère', () => {
    const f = computeFraming(sphere, [0, 0, 10], [0, 0, 0], 50, 16 / 9);
    expect(f.target[0]).toBeCloseTo(0);
    expect(f.target[1]).toBeCloseTo(0);
    expect(f.target[2]).toBeCloseTo(0);
  });

  it('la sphère tient dans le fov vertical — distance ≥ radius/sin(fov/2)', () => {
    const fov = 50;
    const f = computeFraming(sphere, [0, 0, 10], [0, 0, 0], fov, 16 / 9, { margin: 1 });
    const dist = Math.hypot(f.position[0], f.position[1], f.position[2]);
    const needed = sphere.radius / Math.sin((fov / 2) * (Math.PI / 180));
    expect(dist).toBeGreaterThanOrEqual(needed - 1e-6);
  });

  it('préserve la direction de vue courante (orbite, pas de saut d angle)', () => {
    // caméra en (5, 5, 5) regardant l'origine — la direction doit rester (1,1,1)/√3
    const f = computeFraming(sphere, [5, 5, 5], [0, 0, 0], 50, 16 / 9, { margin: 1 });
    const dir = [
      f.position[0] - f.target[0],
      f.position[1] - f.target[1],
      f.position[2] - f.target[2],
    ];
    const len = Math.hypot(...dir);
    const inv = 1 / Math.sqrt(3);
    expect(dir[0] / len).toBeCloseTo(inv, 4);
    expect(dir[1] / len).toBeCloseTo(inv, 4);
    expect(dir[2] / len).toBeCloseTo(inv, 4);
  });

  it('la marge éloigne d autant', () => {
    const f1 = computeFraming(sphere, [0, 0, 10], [0, 0, 0], 50, 16 / 9, { margin: 1 });
    const f2 = computeFraming(sphere, [0, 0, 10], [0, 0, 0], 50, 16 / 9, { margin: 1.3 });
    const d1 = Math.hypot(...f1.position);
    const d2 = Math.hypot(...f2.position);
    expect(d2 / d1).toBeCloseTo(1.3, 4);
  });

  it('rayon plancher pour un point unique — sinon distance nulle', () => {
    const point = { center: [1, 2, 3] as [number, number, number], radius: 0 };
    const f = computeFraming(point, [10, 10, 10], [0, 0, 0], 50, 16 / 9, { minRadius: 1.5, margin: 1 });
    const dist = Math.hypot(
      f.position[0] - 1,
      f.position[1] - 2,
      f.position[2] - 3,
    );
    const needed = 1.5 / Math.sin((50 / 2) * (Math.PI / 180));
    expect(dist).toBeCloseTo(needed, 3);
  });

  it('clamp à maxDistance des OrbitControls', () => {
    const big = { center: [0, 0, 0] as [number, number, number], radius: 100 };
    const f = computeFraming(big, [0, 0, 10], [0, 0, 0], 50, 16 / 9, { maxDist: 30 });
    const dist = Math.hypot(...f.position);
    expect(dist).toBeLessThanOrEqual(30 + 1e-6);
  });

  it('clamp à minDistance des OrbitControls', () => {
    const tiny = { center: [0, 0, 0] as [number, number, number], radius: 0.01 };
    const f = computeFraming(tiny, [0, 0, 10], [0, 0, 0], 50, 16 / 9, { minRadius: 0.01, minDist: 2, margin: 1 });
    const dist = Math.hypot(...f.position);
    expect(dist).toBeGreaterThanOrEqual(2 - 1e-6);
  });

  it('direction dégénérée (caméra sur la cible) — fallback vertical', () => {
    const f = computeFraming(sphere, [0, 0, 0], [0, 0, 0], 50, 16 / 9, { margin: 1 });
    const dist = Math.hypot(...f.position);
    expect(dist).toBeGreaterThan(1);
    expect(Number.isFinite(dist)).toBe(true);
  });

  it('format portrait — le fov horizontal contraint davantage', () => {
    // aspect < 1 : hfov < vfov — la distance doit être plus grande qu en paysage
    const land = computeFraming(sphere, [0, 0, 10], [0, 0, 0], 50, 16 / 9, { margin: 1 });
    const port = computeFraming(sphere, [0, 0, 10], [0, 0, 0], 50, 9 / 16, { margin: 1 });
    const dl = Math.hypot(...land.position);
    const dp = Math.hypot(...port.position);
    expect(dp).toBeGreaterThan(dl);
  });
});
