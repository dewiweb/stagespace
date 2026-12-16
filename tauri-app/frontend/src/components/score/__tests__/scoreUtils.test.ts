/// <reference types="vitest/globals" />
import { describe, expect, it } from 'vitest';
import { instantRowAssignments, isTextEntryTarget } from '../scoreUtils';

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

describe('instantRowAssignments — cascade des étiquettes ponctuelles', () => {
  // Deux rangées dans une lane de 24px : haute (0) par défaut, basse (1)
  // quand collision horizontale. `x` = position px du tir, `w` = largeur
  // estimée de l'étiquette.
  it('événements isolés → tous en rangée haute', () => {
    const rows = instantRowAssignments([
      { id: 'a', x: 100, w: 60 },
      { id: 'b', x: 300, w: 50 },
    ]);
    expect(rows.get('a')).toBe(0);
    expect(rows.get('b')).toBe(0);
  });

  it('paire superposée → la seconde descend en rangée basse', () => {
    const rows = instantRowAssignments([
      { id: 'a', x: 100, w: 60 },  // occupe 100-160
      { id: 'b', x: 110, w: 50 },  // collision — rangée 1
    ]);
    expect(rows.get('a')).toBe(0);
    expect(rows.get('b')).toBe(1);
  });

  it('trio imbriqué → alternance haute/basse sans recouvrement par rangée', () => {
    const rows = instantRowAssignments([
      { id: 'a', x: 100, w: 90 },  // rangée 0 : 100-190
      { id: 'b', x: 110, w: 55 },  // rangée 1 : 110-165
      { id: 'c', x: 120, w: 70 },  // rangée 0 occupée (120<190) mais rangée 1 aussi (120<165) → rejoue la moins pleine
    ]);
    expect(rows.get('a')).toBe(0);
    expect(rows.get('b')).toBe(1);
    // c doit aller sur la rangée dont la fin est la plus proche (1, fin 165 < 190)
    expect(rows.get('c')).toBe(1);
  });

  it('libération de rangée — un événement lointain remonte en haute', () => {
    const rows = instantRowAssignments([
      { id: 'a', x: 100, w: 60 },  // 100-160 rangée 0
      { id: 'b', x: 110, w: 50 },  // rangée 1
      { id: 'c', x: 200, w: 50 },  // rangée 0 libre (200 > 160+gap)
    ]);
    expect(rows.get('c')).toBe(0);
  });

  it('entrée non triée → même résultat (tri interne par x)', () => {
    const rows = instantRowAssignments([
      { id: 'b', x: 110, w: 50 },
      { id: 'a', x: 100, w: 60 },
    ]);
    expect(rows.get('a')).toBe(0);
    expect(rows.get('b')).toBe(1);
  });
});
