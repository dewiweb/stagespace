/// A-VENUE — la dérivation boîte englobante : proportions préservées,
/// garde-fous, identité par défaut.
import { describe, it, expect } from 'vitest';
import { deriveVenueScale, formatScale, DEFAULT_VENUE_BOX } from '../venueAdaptation';

describe('deriveVenueScale — boîte englobante', () => {
  it('salle identique = scale unité — aucune adaptation', () => {
    expect(deriveVenueScale(DEFAULT_VENUE_BOX, DEFAULT_VENUE_BOX)).toEqual([1, 1, 1]);
  });

  it('salle deux fois plus large : x double, les autres axes intacts', () => {
    const s = deriveVenueScale(
      { width: 10, depth: 10, height: 6 },
      { width: 20, depth: 10, height: 6 },
    );
    expect(s).toEqual([2, 1, 1]);
  });

  it('salle plus petite compresse proportionnellement', () => {
    const s = deriveVenueScale(
      { width: 20, depth: 16, height: 8 },
      { width: 10, depth: 8, height: 4 },
    );
    expect(s).toEqual([0.5, 0.5, 0.5]);
  });

  it('non-proportionnel par axe — le choix boîte englobante assumé', () => {
    // Salle large mais peu profonde : x gonfle, y compresse. Un cercle
    // devient ellipse — c'est « remplir la salle », pas le reproduire.
    const s = deriveVenueScale(
      { width: 10, depth: 10, height: 6 },
      { width: 20, depth: 5, height: 6 },
    );
    expect(s[0]).toBe(2);
    expect(s[1]).toBe(0.5);
    expect(s[2]).toBe(1);
  });

  it('référence dégénérée → scale unité, jamais de division par zéro', () => {
    expect(deriveVenueScale({ width: 0, depth: 10, height: 6 }, { width: 20, depth: 10, height: 6 })[0]).toBe(1);
    expect(deriveVenueScale({ width: -5, depth: 10, height: 6 }, { width: 20, depth: 10, height: 6 })[0]).toBe(1);
    expect(deriveVenueScale({ width: NaN, depth: 10, height: 6 }, { width: 20, depth: 10, height: 6 })[0]).toBe(1);
  });

  it('cible dégénérée → scale unité — jamais d\'aplatissement spatial', () => {
    expect(deriveVenueScale({ width: 10, depth: 10, height: 6 }, { width: 0, depth: 10, height: 6 })[0]).toBe(1);
  });
});

describe('formatScale — wire existant', () => {
  it('format "x,y,z" arrondi au centième', () => {
    expect(formatScale([2, 0.5, 1])).toBe('2,0.5,1');
    expect(formatScale([1.234567, 1, 1])).toBe('1.23,1,1');
  });
});
