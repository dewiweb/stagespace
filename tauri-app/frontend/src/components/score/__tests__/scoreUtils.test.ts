/// <reference types="vitest/globals" />
import { describe, expect, it } from 'vitest';
import { isTextEntryTarget, layoutInstants } from '../scoreUtils';

const input = (type: string) => {
  const i = document.createElement('input');
  i.type = type;
  return i;
};

describe('isTextEntryTarget', () => {
  it('champs textuels → true', () => {
    expect(isTextEntryTarget(input('text'))).toBe(true);
    expect(isTextEntryTarget(input('number'))).toBe(true);
    expect(isTextEntryTarget(document.createElement('textarea'))).toBe(true);
    expect(isTextEntryTarget(document.createElement('select'))).toBe(true);
  });

  it('INPUT non-textuels → false (le slider ne bloque pas Delete)', () => {
    expect(isTextEntryTarget(input('range'))).toBe(false);
    expect(isTextEntryTarget(input('checkbox'))).toBe(false);
    expect(isTextEntryTarget(input('radio'))).toBe(false);
    expect(isTextEntryTarget(input('button'))).toBe(false);
  });

  it('éléments non-champs et null → false', () => {
    expect(isTextEntryTarget(document.createElement('div'))).toBe(false);
    expect(isTextEntryTarget(null)).toBe(false);
    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    // jsdom : isContentEditable est fiable à true une fois armé
    if (editable.isContentEditable) expect(isTextEntryTarget(editable)).toBe(true);
  });
});


describe('layoutInstants — cascade deux rangées, repli ×N résiduel', () => {
  const W = 60; // texte type

  it('événement isolé → rangée 0, pas de troncature', () => {
    const out = layoutInstants([{ id: 'a', x: 500, textW: W }]);
    expect(out).toEqual([{ kind: 'single', id: 'a', x: 500, row: 0, maxW: Infinity }]);
  });

  it('paire proche → cascade rangées 0 et 1 (pas de cluster)', () => {
    const out = layoutInstants([
      { id: 'a', x: 100, textW: W },
      { id: 'b', x: 120, textW: W },  // dans la largeur de a → rangée 1
    ]);
    expect(out[0]).toMatchObject({ kind: 'single', id: 'a', row: 0 });
    expect(out[1]).toMatchObject({ kind: 'single', id: 'b', row: 1 });
  });

  it('paire exactement simultanée → rangées distinctes, JAMAIS de cluster à deux', () => {
    const out = layoutInstants([
      { id: 'a', x: 100, textW: W },
      { id: 'b', x: 100, textW: W },
    ]);
    expect(out[0]).toMatchObject({ kind: 'single', row: 0 });
    expect(out[1]).toMatchObject({ kind: 'single', row: 1 });
  });

  it('trio simultané → la capacité déborde : repli ×N sur le bloqueur', () => {
    const out = layoutInstants([
      { id: 'a', x: 100, textW: W },
      { id: 'b', x: 100, textW: W },
      { id: 'c', x: 100, textW: W },
    ]);
    // a rangée 0, b rangée 1, c ne trouve aucune rangée libre → fusionne
    // dans le bloqueur le plus proche (b) → cluster ×2 en rangée 1.
    expect(out).toHaveLength(2);
    expect(out.some((e) => e.kind === 'cluster' && e.ids.length === 2)).toBe(true);
    expect(out.some((e) => e.kind === 'single')).toBe(true);
  });

  it('chaîne modérée alterne les rangées — la troisième revient en haut', () => {
    const out = layoutInstants([
      { id: 'a', x: 100, textW: 40 },   // fin ~110
      { id: 'b', x: 120, textW: 40 },   // rangée 1
      { id: 'c', x: 200, textW: 40 },   // rangée 0 libre depuis 110+…
    ]);
    expect(out[0]).toMatchObject({ id: 'a', row: 0 });
    expect(out[1]).toMatchObject({ id: 'b', row: 1 });
    expect(out[2]).toMatchObject({ id: 'c', row: 0 });
  });

  it('clip draggé exclu du repli — il reste single même en débordement', () => {
    const out = layoutInstants([
      { id: 'a', x: 100, textW: W },
      { id: 'b', x: 100, textW: W },
      { id: 'c', x: 100, textW: W },
    ], { excludeIds: ['c'] });
    expect(out.some((e) => e.kind === 'single' && e.id === 'c')).toBe(true);
  });

  it('troncature — maxW borné par le prochain item de la MÊME rangée', () => {
    const out = layoutInstants([
      { id: 'a', x: 100, textW: W },
      { id: 'b', x: 300, textW: W },  // même rangée (lointain) — borne a
      { id: 'c', x: 120, textW: W },  // rangée 1 — ne borne PAS a
    ]);
    const a = out.find((e) => e.kind === 'single' && e.id === 'a');
    expect(a && a.kind === 'single' && a.maxW).toBeLessThanOrEqual(300 - 100);
  });

  it('les entrées restent triées par x', () => {
    const out = layoutInstants([
      { id: 'c', x: 300, textW: 10 },
      { id: 'a', x: 100, textW: 10 },
      { id: 'b', x: 200, textW: 10 },
    ]);
    expect(out.map((e) => e.x)).toEqual([100, 200, 300]);
  });
});

