import { describe, it, expect } from 'vitest';
import { completeCommand, type CompletionInput } from '../commandCompletion';

/// Verrous C2 — complétion contextuelle (design note COMMAND §6). Le
/// moteur est pur : il lit un snapshot des données vivantes (patch,
/// cues, poses, slots) et produit les candidats du token courant.

const CTX: CompletionInput = {
  patchedTracks: [1, 2, 3, 4, 5, 6, 7, 8],
  cues: [
    { position: 1, name: 'Ouverture' },
    { position: 2, name: 'Ensemble' },
    { position: 3, name: 'Duo + halo' },
  ],
  poses: ['mesh', 'face au public'],
  slots: [1, 2, 3, 4, 5],
  zones: [
    { position: 1, name: 'sphere' },
    { position: 2, name: 'zone sud' },
    { position: 3, name: '' },
  ],
  mods: [
    { position: 1, name: 'vibrato' },
    { position: 2, name: '' },
  ],
};

const labels = (input: string) => completeCommand(input, CTX).map((c) => c.insert);

describe('completeCommand — position initiale', () => {
  it('vide propose entités et verbes', () => {
    const l = labels('');
    expect(l).toContain('trk');
    expect(l).toContain('cue');
    expect(l).toContain('pose');
    expect(l).toContain('slot');
    expect(l).toContain('go');
    expect(l).toContain('store');
    expect(l).toContain('clear');
  });
  it('préfixe filtre — "tr" → trk', () => {
    const l = labels('tr');
    expect(l).toContain('trk');
    expect(l).not.toContain('cue');
  });
  it('verbes trk nus proposés aussi (verbe-first)', () => {
    expect(labels('')).toContain('park');
    expect(labels('')).toContain('pos');
  });
});

describe('completeCommand — cibles trk', () => {
  it('trk + espace propose les tracks patchées', () => {
    const l = labels('trk ');
    expect(l).toContain('1');
    expect(l).toContain('8');
    expect(l).not.toContain('9');
  });
  it('trk 1 + espace propose verbes et suite de range', () => {
    const l = labels('trk 1 ');
    expect(l).toContain('park');
    expect(l).toContain('pos');
    expect(l).toContain('+'); // continuation de range
  });
  it('trk 1 park + espace ne propose rien (verbe complet sans args)', () => {
    expect(labels('trk 1 park ')).toEqual([]);
  });
  it('trk 1 pos + espace ne propose pas de verbe', () => {
    const l = labels('trk 1 pos ');
    expect(l).not.toContain('park');
  });
});

describe('completeCommand — cues', () => {
  it('cue + espace propose positions, noms et verbes nus', () => {
    const l = labels('cue ');
    expect(l).toContain('1');
    expect(l).toContain('"Duo + halo"'); // nom à espaces quoté
    expect(l).toContain('Ensemble');
    expect(l).toContain('go');
    expect(l).toContain('next');
  });
  it('cue 2 + espace propose arm/recall', () => {
    const l = labels('cue 2 ');
    expect(l).toContain('arm');
    expect(l).toContain('recall');
    expect(l).not.toContain('go');
  });
  it('détail des positions cue = nom', () => {
    const c = completeCommand('cue ', CTX).find((x) => x.insert === '1');
    expect(c?.detail).toBe('Ouverture');
  });
});

describe('completeCommand — poses et slots', () => {
  it('pose + espace propose noms quotés et capture', () => {
    const l = labels('pose ');
    expect(l).toContain('mesh');
    expect(l).toContain('"face au public"');
    expect(l).toContain('capture');
  });
  it('pose mesh + espace propose snap/goto/morph', () => {
    const l = labels('pose mesh ');
    expect(l).toContain('snap');
    expect(l).toContain('goto');
  });
  it('slot + espace propose les numéros de slots', () => {
    const l = labels('slot ');
    expect(l).toContain('1');
    expect(l).toContain('5');
    expect(l).not.toContain('6');
  });
  it('slot 3 + espace propose play/stop/solo', () => {
    const l = labels('slot 3 ');
    expect(l).toEqual(expect.arrayContaining(['play', 'stop', 'solo']));
  });
});

describe('completeCommand — arguments de verbes globaux', () => {
  it('macro + espace propose les noms de macros', () => {
    const l = labels('macro ');
    expect(l).toContain('speed');
    expect(l).toContain('scale');
  });
  it('soundcheck + espace propose les sous-verbes', () => {
    const l = labels('soundcheck ');
    expect(l).toEqual(expect.arrayContaining(['start', 'stop', 'next', 'prev']));
  });
  it('explode + espace ne propose rien (arg numérique libre)', () => {
    expect(labels('explode ')).toEqual([]);
  });
});

describe('completeCommand — filtrage par préfixe partiel', () => {
  it('pose me → mesh', () => {
    const l = labels('pose me');
    expect(l).toContain('mesh');
    expect(l).not.toContain('capture');
  });
  it('trk 1 pa → park', () => {
    const l = labels('trk 1 pa');
    expect(l).toEqual(['park']);
  });
  it('insensible à la casse', () => {
    expect(labels('TR')).toContain('trk');
  });
});

describe('completeCommand — homogénéité H', () => {
  it('zone/mod sont des entités proposées en tête', () => {
    expect(labels('')).toContain('zone');
    expect(labels('')).toContain('mod');
  });
  it('disarm et attention (off nu) proposés en tête', () => {
    expect(labels('')).toContain('disarm');
    expect(labels('')).toContain('attention');
  });
  it('zone nu — noms quotés, index, jamais les sans-nom par nom', () => {
    const l = labels('zone ');
    expect(l).toContain('sphere');
    expect(l).toContain('"zone sud"');
    expect(l).toContain('1');
    expect(l).toContain('3'); // la sans-nom reste adressable par index
    expect(l).not.toContain('""');
  });
  it('zone cible consommée — release/delete', () => {
    const l = labels('zone sphere ');
    expect(l).toEqual(['release', 'delete']);
  });
  it('zone index consommé — release/delete', () => {
    const l = labels('zone 2 ');
    expect(l).toEqual(['release', 'delete']);
  });
  it('mod nu — noms et index', () => {
    const l = labels('mod ');
    expect(l).toContain('vibrato');
    expect(l).toContain('2');
  });
  it('mod cible consommée — release/delete', () => {
    expect(labels('mod vibrato ')).toEqual(['release', 'delete']);
  });
  it('clear espace — propose son propre doublon', () => {
    const l = labels('clear ');
    expect(l).toContain('clear');
  });
  it('préfixe « zo » filtre vers zone', () => {
    const l = labels('zo');
    expect(l).toContain('zone');
    expect(l).not.toContain('mod');
  });
});

describe('complétion — maintenance pose (cohérence update/duplicate/delete)', () => {
  it('pose mesh + espace propose les verbes de tir ET de maintenance', () => {
    const l = labels('pose mesh ');
    expect(l).toContain('snap');
    expect(l).toContain('goto');
    expect(l).toContain('update');
    expect(l).toContain('duplicate');
    expect(l).toContain('delete');
  });
});
