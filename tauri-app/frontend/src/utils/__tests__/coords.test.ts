import { describe, it, expect } from 'vitest';
import { toThree, fromThree } from '../coords';

/// Régression — la conversion backend (z-up) ↔ three.js (y-up) doit être
/// une ROTATION propre (déterminant +1), pas une symétrie miroir. La
/// permutation naïve (x, z, y) rendait toute la scène 3D inversée
/// gauche/droite vs le monde physique (l'opérateur draguait à droite de
/// l'écran, le public entendait à gauche) et inversait la chiralité des
/// rotations vues de dessus. Déterminant de la matrice de conversion =
/// produit des signes — un miroir a det −1.
describe('coords — conversion monde ↔ three.js', () => {
  it('round-trip exact backend → three → backend', () => {
    for (const [x, y, z] of [[1, 2, 3], [-4, 5.5, -0.25], [0, 0, 0]] as const) {
      const t = toThree(x, y, z);
      expect(fromThree(t[0], t[1], t[2])).toEqual([x, y, z]);
    }
  });

  it('round-trip exact three → backend → three', () => {
    for (const [x, y, z] of [[1, 2, 3], [-4, 5.5, -0.25]] as const) {
      const b = fromThree(x, y, z);
      expect(toThree(b[0], b[1], b[2])).toEqual([x, y, z]);
    }
  });

  it('z-up monde → y-up three (la verticale est préservée)', () => {
    const t = toThree(1, 2, 5);
    expect(t[0]).toBeCloseTo(1);
    expect(t[1]).toBeCloseTo(5);
    expect(t[2]).toBeCloseTo(-2);
  });

  it('x latéral inchangé de signe', () => {
    expect(toThree(3, 0, 0)[0]).toBe(3);
  });

  it('la conversion est une rotation propre — la chiralité est préservée', () => {
    // Base monde image : si la transformation est propre, les trois
    // vecteurs images forment un repère direct dans three.js.
    // x̂ × ŷ = ẑ dans le monde doit rester x̂' × ŷ' = ẑ' dans three.
    const ix = toThree(1, 0, 0);
    const iy = toThree(0, 1, 0);
    const iz = toThree(0, 0, 1);
    const cross = [
      ix[1] * iy[2] - ix[2] * iy[1],
      ix[2] * iy[0] - ix[0] * iy[2],
      ix[0] * iy[1] - ix[1] * iy[0],
    ];
    expect(cross[0]).toBeCloseTo(iz[0]);
    expect(cross[1]).toBeCloseTo(iz[1]);
    expect(cross[2]).toBeCloseTo(iz[2]);
  });

  it('upstage (+y monde) part en −z three — éloigné du spectateur dans une vue de face', () => {
    // Convention écran three.js : la caméra par défaut regarde −z, donc
    // +z_three vient VERS le spectateur. Pour que +y monde (upstage,
    // direction du regard du public) s'éloigne du spectateur dans une
    // vue de face, il faut +y → −z_three.
    expect(toThree(0, 1, 0)).toEqual([0, 0, -1]);
  });
});
