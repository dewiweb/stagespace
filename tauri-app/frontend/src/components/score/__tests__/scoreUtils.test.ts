/// <reference types="vitest/globals" />
import { describe, expect, it } from 'vitest';
import { isTextEntryTarget, layoutInstants, eventBoundaries, prevEventMs, nextEventMs } from '../scoreUtils';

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


describe('eventBoundaries — repères de navigation du transport', () => {
  it('collecte starts et fins, triés et dédupliqués', () => {
    const clips = [
      { startMs: 5000, durationMs: 2000 },  // 5000 + 7000
      { startMs: 1000 },                     // ponctuel/ouvert — start seul
      { startMs: 3000, durationMs: 2000 },  // fin exactement sur un start : 5000 dédupliqué
    ];
    expect(eventBoundaries(clips)).toEqual([1000, 3000, 5000, 7000]);
  });

  it('un clip sans durée ne produit pas de borne de fin', () => {
    expect(eventBoundaries([{ startMs: 4000 }])).toEqual([4000]);
  });

  it('partition vide → aucune borne', () => {
    expect(eventBoundaries([])).toEqual([]);
  });
});

describe('prevEventMs / nextEventMs — sauts de transport', () => {
  const bounds = [1000, 3000, 5000, 7000];

  it('prev = la borne strictement avant le curseur', () => {
    expect(prevEventMs(bounds, 4500)).toBe(3000);
    expect(nextEventMs(bounds, 4500)).toBe(5000);
  });

  it('curseur exactement sur une borne : strictement avant/après (re-appui = avance)', () => {
    expect(prevEventMs(bounds, 3000)).toBe(1000);
    expect(nextEventMs(bounds, 3000)).toBe(5000);
  });

  it('aucune borne dans la direction → null (no-op, les extrêmes restent à ⏮/⏭)', () => {
    expect(prevEventMs(bounds, 1000)).toBeNull();
    expect(prevEventMs(bounds, 500)).toBeNull();
    expect(nextEventMs(bounds, 7000)).toBeNull();
    expect(nextEventMs(bounds, 9000)).toBeNull();
  });

  it('avant le premier événement : next rejoint le premier', () => {
    expect(nextEventMs(bounds, 200)).toBe(1000);
    expect(prevEventMs(bounds, 200)).toBeNull();
  });

  it('bornes vides → null dans les deux sens', () => {
    expect(prevEventMs([], 1000)).toBeNull();
    expect(nextEventMs([], 1000)).toBeNull();
  });
});
