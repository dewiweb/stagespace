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


describe('layoutInstants — glyphes constants, agrégation, texte conditionnel', () => {
  const GW = 14; // largeur de la boîte-glyphe en px

  it('événement isolé en fin de lane → single avec texte', () => {
    const out = layoutInstants([{ id: 'a', x: 500, textW: 60 }], GW);
    expect(out).toEqual([{ kind: 'single', id: 'a', x: 500, showText: true }]);
  });

  it('deux événements distants → singles, texte si la place est libre', () => {
    const out = layoutInstants([
      { id: 'a', x: 100, textW: 60 },
      { id: 'b', x: 300, textW: 50 },
    ], GW);
    expect(out[0]).toMatchObject({ kind: 'single', id: 'a', showText: true });
    expect(out[1]).toMatchObject({ kind: 'single', id: 'b', showText: true });
  });

  it('texte masqué quand le voisin suivant est dans la largeur du label', () => {
    // a en 100, b en 130 — glyphes séparés (30 >= 14) mais le texte de a
    // (60px + glyphe 14 + marge) dépasserait sur b → pas de texte pour a.
    const out = layoutInstants([
      { id: 'a', x: 100, textW: 60 },
      { id: 'b', x: 130, textW: 50 },
    ], GW);
    expect(out[0]).toMatchObject({ kind: 'single', id: 'a', showText: false });
    expect(out[1]).toMatchObject({ kind: 'single', id: 'b', showText: true });
  });

  it('glyphes qui se chevauchent → agrégation en cluster ×N à la position du premier', () => {
    const out = layoutInstants([
      { id: 'a', x: 100, textW: 60 },
      { id: 'b', x: 105, textW: 50 },  // 5 < 14 → chevauchement
    ], GW);
    expect(out).toEqual([{ kind: 'cluster', ids: ['a', 'b'], x: 100 }]);
  });

  it('chaîne de trois → un seul cluster (règle de voisinage, pas de rayon)', () => {
    const out = layoutInstants([
      { id: 'a', x: 100, textW: 10 },
      { id: 'b', x: 110, textW: 10 },  // chaîne avec a
      { id: 'c', x: 120, textW: 10 },  // chaîne avec b — loin de a mais absorbé
    ], GW);
    expect(out).toEqual([{ kind: 'cluster', ids: ['a', 'b', 'c'], x: 100 }]);
  });

  it('trou dans la chaîne → le cluster se referme, le reste repart single', () => {
    const out = layoutInstants([
      { id: 'a', x: 100, textW: 10 },
      { id: 'b', x: 108, textW: 10 },  // cluster avec a
      { id: 'c', x: 140, textW: 10 },  // 32px de b → libre
    ], GW);
    expect(out[0]).toMatchObject({ kind: 'cluster', ids: ['a', 'b'] });
    expect(out[1]).toMatchObject({ kind: 'single', id: 'c', showText: true });
  });

  it('le texte avant un cluster tient compte de la position du cluster', () => {
    const out = layoutInstants([
      { id: 'a', x: 100, textW: 50 },
      { id: 'b', x: 130, textW: 10 },
      { id: 'c', x: 135, textW: 10 },  // cluster b+c en 130
    ], GW);
    // a→cluster à 130 : 130-100 = 30 < 14+50+4 → pas de texte
    expect(out[0]).toMatchObject({ kind: 'single', id: 'a', showText: false });
    expect(out[1]).toMatchObject({ kind: 'cluster', ids: ['b', 'c'], x: 130 });
  });

  it('entrée non triée → tri interne', () => {
    const out = layoutInstants([
      { id: 'b', x: 105, textW: 10 },
      { id: 'a', x: 100, textW: 10 },
    ], GW);
    expect(out).toEqual([{ kind: 'cluster', ids: ['a', 'b'], x: 100 }]);
  });
});
