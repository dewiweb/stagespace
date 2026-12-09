import { describe, it, expect } from 'vitest';
import { liveCentroidToThree } from '../formationVisual';

describe('liveCentroidToThree — régression centroïde miroir (T6 incomplet)', () => {
  it('renvoie null sans positions', () => {
    expect(liveCentroidToThree([])).toBeNull();
  });

  it('une formation décalée en +y backend (depth) part en −z three, PAS en +z', () => {
    // Le bug : la permutation inline (x, z, y) rendait le centroïde en miroir —
    // avec un move transform shifté en y, la formation partait d'un côté et
    // le centroïde de l'autre. La rotation propre impose y backend → −z three.
    const c = liveCentroidToThree([
      { x: 0, y: 5, z: 0 },
      { x: 0, y: 7, z: 0 },
    ]);
    expect(c).not.toBeNull();
    const [, , tz] = c!;
    expect(tz).toBe(-6); // moyenne y=6 → three z = −6 (PAS +6 miroir)
  });

  it('x et z backend préservés dans les bons canaux', () => {
    const c = liveCentroidToThree([{ x: 2, y: 0, z: 3 }])!;
    expect(c[0]).toBe(2); // x three = x backend
    expect(c[1]).toBe(3); // y three = z backend (up)
    expect(Math.abs(c[2])).toBe(0); // z three = −y backend = 0 (−0/±0)
  });

  it('le centroïde suit la formation sous un shift arbitraire (cohérence x/y/z)', () => {
    // Formation nominale puis shiftée (+4, +6, +1) — le centroïde three doit
    // être exactement toThree de la moyenne backend, jamais son miroir.
    const base = [
      { x: 1, y: 1, z: 0 },
      { x: -1, y: -1, z: 0 },
    ];
    const shifted = base.map((p) => ({ x: p.x + 4, y: p.y + 6, z: p.z + 1 }));
    const c = liveCentroidToThree(shifted)!;
    expect(c[0]).toBeCloseTo(4);
    expect(c[1]).toBeCloseTo(1);
    expect(c[2]).toBeCloseTo(-6); // pas +6 — le mirror côté du bug
  });
});
