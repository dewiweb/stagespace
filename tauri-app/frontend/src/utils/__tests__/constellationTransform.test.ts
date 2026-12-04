import { describe, it, expect } from 'vitest';
import { centroid, rotateAroundCentroid, scaleAroundCentroid, Pos3 } from '../constellationTransform';

describe('constellationTransform — centroïde', () => {
  it('centroïde de positions symétriques', () => {
    expect(centroid([[1, 0, 0], [-1, 0, 0], [0, 2, 0], [0, -2, 4]])).toEqual([0, 0, 1]);
  });

  it('vide → origine (jamais NaN)', () => {
    expect(centroid([])).toEqual([0, 0, 0]);
  });
});

describe('constellationTransform — rotation yaw autour du centroïde', () => {
  it('rotation 90° sens trigo dans le plan plateau, z inchangé', () => {
    // carré centré en (1,1) : le point (2,1) passe à (1,2)
    const out = rotateAroundCentroid([[2, 1, 0.5]], [1, 1, 0], 90);
    expect(out[0][0]).toBeCloseTo(1, 10);
    expect(out[0][1]).toBeCloseTo(2, 10);
    expect(out[0][2]).toBeCloseTo(0.5, 10); // hauteur inchangée
  });

  it('le centroïde est invariant de sa propre rotation', () => {
    const pts: Pos3[] = [[3, 0, 1], [0, 3, 2], [-3, 0, 3], [0, -3, 4]];
    const c = centroid(pts);
    const rotated = rotateAroundCentroid(pts, c, 37);
    const rc = centroid(rotated);
    expect(rc[0]).toBeCloseTo(c[0], 10);
    expect(rc[1]).toBeCloseTo(c[1], 10);
  });

  it('les distances au centroïde sont préservées (rotation = isométrie)', () => {
    const pts: Pos3[] = [[4, 1, 0], [1, 5, 0], [-2, -1, 0]];
    const c = centroid(pts);
    const rotated = rotateAroundCentroid(pts, c, 55);
    for (let i = 0; i < pts.length; i++) {
      const d0 = Math.hypot(pts[i][0] - c[0], pts[i][1] - c[1]);
      const d1 = Math.hypot(rotated[i][0] - c[0], rotated[i][1] - c[1]);
      expect(d1).toBeCloseTo(d0, 10);
    }
  });

  it('rotation à 0° = identité', () => {
    const pts: Pos3[] = [[1, 2, 3]];
    const out = rotateAroundCentroid(pts, [0, 0, 0], 0);
    expect(out[0][0]).toBeCloseTo(1, 10);
    expect(out[0][1]).toBeCloseTo(2, 10);
    expect(out[0][2]).toBeCloseTo(3, 10);
  });
});

describe('constellationTransform — échelle radiale autour du centroïde', () => {
  it('facteur 2 double les distances au centroïde, y compris en z', () => {
    const out = scaleAroundCentroid([[2, 1, 1.5]], [1, 1, 0.5], 2);
    expect(out[0]).toEqual([3, 1, 2.5]);
  });

  it('facteur 1 = identité ; le centroïde est point fixe', () => {
    const pts: Pos3[] = [[1, 2, 3], [-1, 0, 1]];
    const c = centroid(pts);
    expect(scaleAroundCentroid(pts, c, 1)).toEqual(pts);
    const scaled = scaleAroundCentroid(pts, c, 1.7);
    const cScaled = centroid(scaled);
    expect(cScaled[0]).toBeCloseTo(c[0], 10);
    expect(cScaled[1]).toBeCloseTo(c[1], 10);
    expect(cScaled[2]).toBeCloseTo(c[2], 10);
  });
});
