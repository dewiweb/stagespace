/// <reference types="vitest/globals" />
import { describe, it, expect } from 'vitest';
import { insertionIndexForPoint, type RectLike } from '../padReorder';

/// Grid 3 colonnes : cellules 100×80, gap 0, origine 0,0.
/// a b c   (y 0-80)
/// d e f   (y 80-160)
const row = (y: number): RectLike[] => [0, 1, 2].map((c) => ({ left: c * 100, top: y, width: 100, height: 80 }));
const grid: RectLike[] = [...row(0), ...row(80)];

describe('insertionIndexForPoint — UX-013', () => {
  it('avant le centre de la première cellule → 0', () => {
    expect(insertionIndexForPoint(grid, 20, 40)).toBe(0);
  });

  it('après le centre de a mais avant celui de b → 1', () => {
    expect(insertionIndexForPoint(grid, 80, 40)).toBe(1);
  });

  it('fin de la première ligne → index du début de la ligne suivante', () => {
    // curseur tout à droite de la ligne 1 (x 290, y 40) — insertion
    // après c = index 3 (début ligne 2), pas à la fin du mur.
    expect(insertionIndexForPoint(grid, 290, 40)).toBe(3);
  });

  it('milieu de la deuxième ligne, avant centre de e → 4', () => {
    expect(insertionIndexForPoint(grid, 120, 120)).toBe(4);
  });

  it('fin de la dernière ligne → n', () => {
    expect(insertionIndexForPoint(grid, 290, 120)).toBe(6);
  });

  it('en dessous de tout → n', () => {
    expect(insertionIndexForPoint(grid, 50, 500)).toBe(6);
  });

  it('au-dessus de tout → 0', () => {
    expect(insertionIndexForPoint(grid, 500, -50)).toBe(0);
  });

  it('grid vide → 0', () => {
    expect(insertionIndexForPoint([], 100, 100)).toBe(0);
  });
});
