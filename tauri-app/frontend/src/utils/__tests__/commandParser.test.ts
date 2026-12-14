import { describe, it, expect } from 'vitest';
import { parseCommand } from '../commandParser';

/// Verrous C1 — la grammaire de la console à commandes (design note
/// COMMAND §3). Le parser est pur : il valide la syntaxe et l'arithmétie
/// des verbes, jamais l'existence des cibles (dispatch-time, le patch
/// et les stores sont du vivant).

describe('parseCommand — sélection pure', () => {
  it('trk N sélectionne une track', () => {
    const r = parseCommand('trk 1');
    expect(r).toEqual({ ok: true, command: { entity: 'trk', target: [1], verb: undefined, args: [], selectOnly: true } });
  });
  it('trk 1+3 union', () => {
    const r = parseCommand('trk 1+3');
    expect(r.ok && r.command.target).toEqual([1, 3]);
  });
  it('trk 1-4 intervalle expand', () => {
    const r = parseCommand('trk 1-4');
    expect(r.ok && r.command.target).toEqual([1, 2, 3, 4]);
  });
  it('trk 1+3-5+8 mixte', () => {
    const r = parseCommand('trk 1+3-5+8');
    expect(r.ok && r.command.target).toEqual([1, 3, 4, 5, 8]);
  });
  it('thru est du sucre pour -', () => {
    const r = parseCommand('trk 1 thru 3');
    expect(r.ok && r.command.target).toEqual([1, 2, 3]);
  });
  it('espaces autour de + tolérés (saisie pavé/clavier)', () => {
    const r = parseCommand('trk 1 + 3');
    expect(r.ok && r.command.target).toEqual([1, 3]);
  });
  it('doublons dédupliqués', () => {
    const r = parseCommand('trk 1+1+2');
    expect(r.ok && r.command.target).toEqual([1, 2]);
  });
});

describe('parseCommand — trk verbes', () => {
  it('trk 2 pos 1 2 3', () => {
    const r = parseCommand('trk 2 pos 1 2 3');
    expect(r).toMatchObject({ ok: true, command: { entity: 'trk', target: [2], verb: 'pos', args: [1, 2, 3], selectOnly: false } });
  });
  it('pos accepte les négatifs', () => {
    const r = parseCommand('trk 2 pos -1 0 -2.5');
    expect(r.ok && r.command.args).toEqual([-1, 0, -2.5]);
  });
  it('trk 1+3 park / unpark / release / off / origin', () => {
    for (const v of ['park', 'unpark', 'release', 'origin']) {
      const r = parseCommand(`trk 1+3 ${v}`);
      expect(r.ok && r.command.verb).toBe(v);
    }
  });
  it('trk 3 throw 1 0 0', () => {
    const r = parseCommand('trk 3 throw 1 0 0');
    expect(r.ok && r.command.args).toEqual([1, 0, 0]);
  });
  it('trk 2 attention', () => {
    const r = parseCommand('trk 2 attention');
    expect(r.ok && r.command.verb).toBe('attention');
  });
  it('pos avec 2 args est une erreur', () => {
    const r = parseCommand('trk 2 pos 1 2');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/pos/);
  });
  it('verbe inconnu sur trk', () => {
    const r = parseCommand('trk 2 explode');
    expect(r.ok).toBe(false);
  });
});

describe('parseCommand — verbe seul (cible = sélection courante)', () => {
  it('pos 2 1 0 sans entité', () => {
    const r = parseCommand('pos 2 1 0');
    expect(r).toMatchObject({ ok: true, command: { verb: 'pos', args: [2, 1, 0] } });
    expect(r.ok && r.command.entity).toBeUndefined();
  });
  it('park seul', () => {
    const r = parseCommand('park');
    expect(r).toMatchObject({ ok: true, command: { verb: 'park' } });
  });
});

describe('parseCommand — cues', () => {
  it('cue 4 arm', () => {
    const r = parseCommand('cue 4 arm');
    expect(r).toMatchObject({ ok: true, command: { entity: 'cue', target: [4], verb: 'arm' } });
  });
  it('cue 2 recall', () => {
    const r = parseCommand('cue 2 recall');
    expect(r.ok && r.command.verb).toBe('recall');
  });
  it('cue go / next / prev sans cible', () => {
    for (const v of ['go', 'next', 'prev']) {
      const r = parseCommand(`cue ${v}`);
      expect(r.ok && r.command.verb).toBe(v);
      expect(r.ok && r.command.target).toBeUndefined();
    }
  });
  it('cue 4 seul arme (sélection console)', () => {
    const r = parseCommand('cue 4');
    expect(r).toMatchObject({ ok: true, command: { entity: 'cue', target: [4], selectOnly: true } });
  });
  it('cue par nom entre guillemets', () => {
    const r = parseCommand('cue "Duo + halo" recall');
    expect(r.ok && r.command.target).toBe('Duo + halo');
  });
  it('cue go avec cible est rejeté (go ne prend pas de cible)', () => {
    const r = parseCommand('cue 4 go');
    expect(r.ok).toBe(false);
  });
});

describe('parseCommand — poses', () => {
  it('pose mesh snap', () => {
    const r = parseCommand('pose mesh snap');
    expect(r).toMatchObject({ ok: true, command: { entity: 'pose', target: 'mesh', verb: 'snap' } });
  });
  it('pose mesh goto 4', () => {
    const r = parseCommand('pose mesh goto 4');
    expect(r.ok && r.command.args).toEqual([4]);
  });
  it('pose mesh update — maintenance d\'entité', () => {
    const r = parseCommand('pose mesh update');
    expect(r).toMatchObject({ ok: true, command: { entity: 'pose', target: 'mesh', verb: 'update' } });
  });
  it('pose mesh duplicate', () => {
    const r = parseCommand('pose mesh duplicate');
    expect(r).toMatchObject({ ok: true, command: { entity: 'pose', target: 'mesh', verb: 'duplicate' } });
  });
  it('pose mesh delete', () => {
    const r = parseCommand('pose mesh delete');
    expect(r).toMatchObject({ ok: true, command: { entity: 'pose', target: 'mesh', verb: 'delete' } });
  });
  it('pose "ma pose" snap — guillemets', () => {
    const r = parseCommand('pose "ma pose" snap');
    expect(r.ok && r.command.target).toBe('ma pose');
  });
  it('pose capture auto-nommée', () => {
    const r = parseCommand('pose capture');
    expect(r).toMatchObject({ ok: true, command: { entity: 'pose', verb: 'capture' } });
  });
  it('pose capture nommée', () => {
    const r = parseCommand('pose capture mesh');
    expect(r.ok && r.command.verb).toBe('capture');
    expect(r.ok && r.command.args).toEqual(['mesh']);
  });
});

describe('parseCommand — slots et globaux', () => {
  it('slot 3 play / stop / solo', () => {
    for (const v of ['play', 'stop', 'solo']) {
      const r = parseCommand(`slot 3 ${v}`);
      expect(r.ok && r.command.verb).toBe(v);
      expect(r.ok && r.command.target).toEqual([3]);
    }
  });
  it('verbes globaux nus', () => {
    for (const v of ['go', 'clear', 'stop', 'panic', 'unsolo', 'update', 'front', 'soundcheck']) {
      const r = parseCommand(v);
      expect(r.ok && r.command.verb).toBe(v);
    }
  });
  it('explode avec ou sans force', () => {
    expect(parseCommand('explode').ok).toBe(true);
    const r = parseCommand('explode 0.5');
    expect(r.ok && r.command.args).toEqual([0.5]);
  });
  it('spatial 1.2', () => {
    const r = parseCommand('spatial 1.2');
    expect(r.ok && r.command.args).toEqual([1.2]);
  });
  it('macro speed 2', () => {
    const r = parseCommand('macro speed 2');
    expect(r.ok && r.command.args).toEqual(['speed', 2]);
  });
  it('store nu et nommé', () => {
    expect(parseCommand('store').ok).toBe(true);
    const r = parseCommand('store "ma cue"');
    expect(r.ok && r.command.args).toEqual(['ma cue']);
  });
  it('soundcheck stop', () => {
    const r = parseCommand('soundcheck stop');
    expect(r.ok && r.command.args).toEqual(['stop']);
  });
});

describe('parseCommand — erreurs', () => {
  it('vide', () => {
    expect(parseCommand('').ok).toBe(false);
    expect(parseCommand('   ').ok).toBe(false);
  });
  it('entité inconnue', () => {
    const r = parseCommand('foo bar');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/foo/);
  });
  it('trk sans cible', () => {
    expect(parseCommand('trk').ok).toBe(false);
  });
  it('range malformée', () => {
    expect(parseCommand('trk 1+').ok).toBe(false);
    expect(parseCommand('trk +1').ok).toBe(false);
  });
  it('guillemets non fermés', () => {
    expect(parseCommand('pose "mesh snap').ok).toBe(false);
  });
});

describe('parseCommand — homogénéité H : clear scopé, zone/mod, polarité', () => {
  it('clear nu — zéro arg', () => {
    const r = parseCommand('clear');
    expect(r).toMatchObject({ ok: true, command: { verb: 'clear', args: [] } });
  });
  it('clear clear — la portée maximale (idiome du verbe doublé)', () => {
    const r = parseCommand('clear clear');
    expect(r).toMatchObject({ ok: true, command: { verb: 'clear', args: ['clear'] } });
  });
  it('clear avec un autre argument est une erreur de grammaire', () => {
    const r = parseCommand('clear foo');
    expect(r.ok).toBe(false);
  });
  it('zone par nom — release', () => {
    const r = parseCommand('zone sphere release');
    expect(r).toMatchObject({ ok: true, command: { entity: 'zone', target: 'sphere', verb: 'release' } });
  });
  it('zone par index numérique', () => {
    const r = parseCommand('zone 2 delete');
    expect(r).toMatchObject({ ok: true, command: { entity: 'zone', target: [2], verb: 'delete' } });
  });
  it('zone nom quoté avec espaces', () => {
    const r = parseCommand('zone "zone sud" release');
    expect(r.ok && r.command.target).toBe('zone sud');
  });
  it('zone sans verbe — erreur (A1 : pas de sélection pure hors trk/cue)', () => {
    const r = parseCommand('zone sphere');
    expect(r.ok).toBe(false);
  });
  it('zone verbe inconnu — erreur', () => {
    const r = parseCommand('zone sphere explode');
    expect(r.ok).toBe(false);
  });
  it('mod release par nom', () => {
    const r = parseCommand('mod vibrato release');
    expect(r).toMatchObject({ ok: true, command: { entity: 'mod', target: 'vibrato', verb: 'release' } });
  });
  it('mod delete par index', () => {
    const r = parseCommand('mod 1 delete');
    expect(r).toMatchObject({ ok: true, command: { entity: 'mod', target: [1], verb: 'delete' } });
  });
  it('disarm — verbe global nu', () => {
    const r = parseCommand('disarm');
    expect(r).toMatchObject({ ok: true, command: { verb: 'disarm', args: [] } });
  });
  it('attention nu — global, pas trk : la forme off déterministe', () => {
    const r = parseCommand('attention');
    expect(r).toMatchObject({ ok: true, command: { verb: 'attention', args: [] } });
    expect(r.ok && r.command.entity).toBeFalsy();
  });
  it('trk 2 attention — la forme focus explicite survit', () => {
    const r = parseCommand('trk 2 attention');
    expect(r).toMatchObject({ ok: true, command: { entity: 'trk', verb: 'attention' } });
  });
  it('soundcheck nu parse toujours (le toggle est dispatch-time)', () => {
    const r = parseCommand('soundcheck');
    expect(r).toMatchObject({ ok: true, command: { verb: 'soundcheck', args: [] } });
  });
});
