import { describe, it, expect } from 'vitest';
import { GestureSpine, TAP_SLOP_PX, TAP_MAX_MS } from '../gestureSpine';

const OBJ = { kind: 'object', index: 3 } as const;
const ZONE = { kind: 'zone', id: 'z1' } as const;
const HANDLE = { kind: 'handle' } as const;
const VOID = { kind: 'void' } as const;
const NONE = { ctrl: false, shift: false, alt: false };

function types(effects: { type: string }[]) {
  return effects.map((e) => e.type);
}

describe('GestureSpine — taps (relâchement sous le seuil)', () => {
  it('tap objet plain → sélection exclusive', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, NONE, 0);
    expect(types(s.release(102, 101, 200))).toEqual(['select-object-exclusive']);
  });

  it('tap objet shift → toggle accumulation', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, { ctrl: false, shift: true, alt: false }, 0);
    expect(types(s.release(100, 100, 200))).toEqual(['toggle-object-selection']);
  });

  it('tap objet ctrl → release de la position manuelle', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, { ctrl: true, shift: false, alt: false }, 0);
    expect(types(s.release(100, 100, 200))).toEqual(['release-object-position']);
  });

  it('tap vide → désélection — invariant quel que soit le modificateur', () => {
    for (const mods of [NONE, { ctrl: true, shift: false, alt: false }, { ctrl: false, shift: true, alt: false }, { ctrl: true, shift: true, alt: false }]) {
      const s = new GestureSpine();
      s.press(100, 100, VOID, mods, 0);
      expect(types(s.release(100, 100, 200))).toEqual(['deselect-all']);
    }
  });

  it('tap zone → sélection de la zone', () => {
    const s = new GestureSpine();
    s.press(100, 100, ZONE, NONE, 0);
    expect(types(s.release(100, 100, 200))).toEqual(['select-zone']);
  });

  it('mouvement sous le seuil reste un tap', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, NONE, 0);
    s.move(100 + TAP_SLOP_PX - 1, 100);
    expect(types(s.release(100 + TAP_SLOP_PX - 1, 100, 200))).toEqual(['select-object-exclusive']);
  });

  it('pression longue relâchée n est pas un tap (durée max)', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, NONE, 0);
    expect(types(s.release(100, 100, TAP_MAX_MS + 1))).toEqual([]);
  });
});

describe('GestureSpine — drags (franchissement du seuil)', () => {
  it('drag objet plain → begin-object-drag, deltas, end-drag — zéro effet sélection', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, NONE, 0);
    const begin = s.move(100 + TAP_SLOP_PX, 100);
    expect(begin).toEqual([{ type: 'begin-object-drag', index: 3 }]);
    expect(types(s.move(120, 100))).toEqual(['drag-delta']);
    expect(types(s.release(120, 100, 300))).toEqual(['end-drag']);
  });

  it('drag-delta porte les deltas écran incrémentaux', () => {
    const s = new GestureSpine();
    s.press(100, 100, VOID, NONE, 0);
    s.move(110, 100); // begin orbit (10 > slop)
    expect(s.move(125, 108)).toEqual([{ type: 'drag-delta', dx: 15, dy: 8 }]);
    expect(s.move(120, 108)).toEqual([{ type: 'drag-delta', dx: -5, dy: 0 }]);
  });

  it('drag vide plain → orbite', () => {
    const s = new GestureSpine();
    s.press(100, 100, VOID, NONE, 0);
    expect(s.move(120, 100)).toEqual([{ type: 'begin-orbit' }]);
  });

  it('drag vide ctrl → pan', () => {
    const s = new GestureSpine();
    s.press(100, 100, VOID, { ctrl: true, shift: false, alt: false }, 0);
    expect(s.move(120, 100)).toEqual([{ type: 'begin-pan' }]);
  });

  it('ctrl lâché en cours de drag ne re-arbitre pas — le pan reste pan', () => {
    const s = new GestureSpine();
    s.press(100, 100, VOID, { ctrl: true, shift: false, alt: false }, 0);
    s.move(120, 100); // pan commence
    // (ctrl lâché ici — la machine ne lit pas les modificateurs en vol)
    expect(types(s.move(130, 100))).toEqual(['drag-delta']);
    expect(types(s.release(130, 100, 300))).toEqual(['end-drag']);
  });
});

describe('GestureSpine — handle de formation (tranche 4b)', () => {
  it('drag handle plain → begin-handle-drag, deltas, end-drag', () => {
    const s = new GestureSpine();
    s.press(100, 100, HANDLE, NONE, 0);
    expect(s.move(100 + TAP_SLOP_PX, 100)).toEqual([{ type: 'begin-handle-drag' }]);
    expect(s.move(120, 108)).toEqual([{ type: 'drag-delta', dx: 14, dy: 8 }]);
    expect(types(s.release(120, 108, 300))).toEqual(['end-drag']);
  });

  it('tap handle → aucun effet (instrument, pas noun — surtout pas de désélection)', () => {
    const s = new GestureSpine();
    s.press(100, 100, HANDLE, NONE, 0);
    expect(s.release(100, 100, 200)).toEqual([]);
  });

  it('shift+drag handle → mort (seul modificateur sans verbe sur le handle)', () => {
    const s = new GestureSpine();
    s.press(100, 100, HANDLE, { ctrl: false, shift: true, alt: false }, 0);
    expect(s.move(150, 100)).toEqual([]);
    expect(s.release(150, 100, 300)).toEqual([]);
  });

  it('alt+drag objet HORS multi-sélection → mort (pas de pivot pour un point seul)', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, { ctrl: false, shift: false, alt: true }, 0);
    expect(s.move(150, 100)).toEqual([]);
    expect(s.release(150, 100, 300)).toEqual([]);
  });
});

describe('GestureSpine — proxy trajectoire (tranche 4d)', () => {
  const TRAJ_SLOT = { kind: 'trajectory', owner: 'slot:s1' } as const;
  const TRAJ_MV = { kind: 'trajectory', owner: 'movement:mv-1' } as const;

  it('tap trajectoire offline → designate-formation avec owner slot', () => {
    const s = new GestureSpine();
    s.press(100, 100, TRAJ_SLOT, NONE, 0);
    expect(s.release(100, 100, 200)).toEqual([{ type: 'designate-formation', owner: 'slot:s1' }]);
  });

  it('tap trajectoire live → owner movement transmis brut (le hook résout)', () => {
    const s = new GestureSpine();
    s.press(100, 100, TRAJ_MV, NONE, 0);
    expect(s.release(100, 100, 200)).toEqual([{ type: 'designate-formation', owner: 'movement:mv-1' }]);
  });

  it('tap trajectoire modifié → désignation invariante (comme le tap-zone)', () => {
    for (const mods of [
      { ctrl: true, shift: false, alt: false },
      { ctrl: false, shift: true, alt: false },
    ]) {
      const s = new GestureSpine();
      s.press(100, 100, TRAJ_SLOT, mods, 0);
      expect(types(s.release(100, 100, 200))).toEqual(['designate-formation']);
    }
  });

  it('drag trajectoire → mort (la manipulation passe par le handle)', () => {
    const s = new GestureSpine();
    s.press(100, 100, TRAJ_SLOT, NONE, 0);
    expect(s.move(150, 100)).toEqual([]);
    expect(s.release(150, 100, 300)).toEqual([]);
  });
});

describe('GestureSpine — cases vides assumées (gestes morts)', () => {
  it('ctrl+drag sur objet → mort : un ctrl+tap-release qui dérape ne fait rien', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, { ctrl: true, shift: false, alt: false }, 0);
    expect(s.move(150, 100)).toEqual([]);
    expect(s.move(180, 100)).toEqual([]);
    expect(s.release(180, 100, 300)).toEqual([]);
  });

  it('shift+drag sur objet → mort', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, { ctrl: false, shift: true, alt: false }, 0);
    expect(s.move(150, 100)).toEqual([]);
    expect(s.release(150, 100, 300)).toEqual([]);
  });

  it('ctrl+drag zone → mort (rotation/resize souris gelés — arrêté owner)', () => {
    const s = new GestureSpine();
    s.press(100, 100, ZONE, { ctrl: true, shift: false, alt: false }, 0);
    expect(s.move(150, 100)).toEqual([]);
    expect(s.release(150, 100, 300)).toEqual([]);
  });
});

describe('GestureSpine — marquee shift+drag (tranche 3)', () => {
  const SHIFT = { ctrl: false, shift: true, alt: false };

  it('shift+drag à vide → begin-marquee avec origine du press, puis deltas, puis end', () => {
    const s = new GestureSpine();
    s.press(100, 100, VOID, SHIFT, 0);
    expect(s.move(130, 100)).toEqual([{ type: 'begin-marquee', x: 100, y: 100 }]);
    expect(s.move(150, 100)).toEqual([{ type: 'drag-delta', dx: 20, dy: 0 }]);
    expect(types(s.release(150, 100, 400))).toEqual(['end-drag']);
  });

  it('shift+tap à vide (sans drag) → désélection invariante, PAS de marquee', () => {
    const s = new GestureSpine();
    s.press(100, 100, VOID, SHIFT, 0);
    expect(types(s.release(102, 101, 200))).toEqual(['deselect-all']);
  });

  it('ctrl+shift+drag à vide → mort (combinaison sans verbe)', () => {
    const s = new GestureSpine();
    s.press(100, 100, VOID, { ctrl: true, shift: true, alt: false }, 0);
    expect(s.move(150, 100)).toEqual([]);
    expect(s.release(150, 100, 400)).toEqual([]);
  });

  it('shift+drag sur objet → mort (le drag ne sélectionne jamais — arrêté)', () => {
    const s = new GestureSpine();
    s.press(100, 100, { kind: 'object', index: 3 }, SHIFT, 0);
    expect(s.move(150, 100)).toEqual([]);
  });

  it('cancel en cours de marquee → end-drag, jamais de capture', () => {
    const s = new GestureSpine();
    s.press(100, 100, VOID, SHIFT, 0);
    s.move(150, 100);
    expect(types(s.cancel())).toEqual(['end-drag']);
  });
});

describe('GestureSpine — refus-dit des provenances verrouillées (tranche 2)', () => {
  const LOCKED = { kind: 'object', index: 7, locked: true } as const;

  it('drag sur objet verrouillé → refus dit une fois, puis geste mort', () => {
    const s = new GestureSpine();
    s.press(100, 100, LOCKED, NONE, 0);
    expect(s.move(150, 100)).toEqual([{ type: 'refused-object-drag', index: 7 }]);
    // Plus rien ensuite — mort, pas de deltas, pas de end-drag
    expect(s.move(180, 100)).toEqual([]);
    expect(s.release(180, 100, 300)).toEqual([]);
  });

  it('tap sur objet verrouillé → sélection normale (désigner n est pas manipuler)', () => {
    const s = new GestureSpine();
    s.press(100, 100, LOCKED, NONE, 0);
    expect(types(s.release(100, 100, 200))).toEqual(['select-object-exclusive']);
  });

  it('ctrl+tap sur objet verrouillé → release normal (chemin délibéré de libération)', () => {
    const s = new GestureSpine();
    s.press(100, 100, LOCKED, { ctrl: true, shift: false, alt: false }, 0);
    expect(types(s.release(100, 100, 200))).toEqual(['release-object-position']);
  });

  it('objet non verrouillé → drag normal, aucun refus', () => {
    const s = new GestureSpine();
    s.press(100, 100, { kind: 'object', index: 7, locked: false }, NONE, 0);
    expect(s.move(150, 100)).toEqual([{ type: 'begin-object-drag', index: 7 }]);
  });
});

describe('GestureSpine — robustesse', () => {
  it('cancel pendant un pending → aucun effet, jamais de tap', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, NONE, 0);
    expect(s.cancel()).toEqual([]);
    // Le geste est consommé — un release tardif ne produit rien
    expect(s.release(100, 100, 100)).toEqual([]);
  });

  it('cancel pendant un drag → end-drag seul', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, NONE, 0);
    s.move(150, 100);
    expect(types(s.cancel())).toEqual(['end-drag']);
  });

  it('press ignoré pendant un geste en cours', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, NONE, 0);
    expect(s.press(200, 200, VOID, NONE, 10)).toEqual([]);
    // Le premier geste est toujours le vivant
    expect(types(s.release(100, 100, 200))).toEqual(['select-object-exclusive']);
  });

  it('séquence complète : deux gestes successifs indépendants', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, NONE, 0);
    s.release(100, 100, 100);
    s.press(300, 300, VOID, NONE, 200);
    expect(s.move(320, 300)).toEqual([{ type: 'begin-orbit' }]);
    expect(types(s.release(320, 300, 400))).toEqual(['end-drag']);
    expect(s.phase).toBe('idle');
  });
});

describe('GestureSpine — verbes à étendue (tranche 4c)', () => {
  const OBJ_MULTI = { kind: 'object', index: 3, inMultiSelection: true } as const;

  it('ctrl+drag handle → begin-rotate formation (objectIndex null)', () => {
    const s = new GestureSpine();
    s.press(100, 100, HANDLE, { ctrl: true, shift: false, alt: false }, 0);
    expect(s.move(100 + TAP_SLOP_PX, 100)).toEqual([{ type: 'begin-rotate', objectIndex: null }]);
    expect(s.move(120, 100)).toEqual([{ type: 'drag-delta', dx: 14, dy: 0 }]);
    expect(types(s.release(120, 100, 300))).toEqual(['end-drag']);
  });

  it('alt+drag handle → begin-scale formation', () => {
    const s = new GestureSpine();
    s.press(100, 100, HANDLE, { ctrl: false, shift: false, alt: true }, 0);
    expect(s.move(100 + TAP_SLOP_PX, 100)).toEqual([{ type: 'begin-scale', objectIndex: null }]);
  });

  it('ctrl+drag objet membre de la multi-sélection → begin-rotate constellation', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ_MULTI, { ctrl: true, shift: false, alt: false }, 0);
    expect(s.move(100 + TAP_SLOP_PX, 100)).toEqual([{ type: 'begin-rotate', objectIndex: 3 }]);
  });

  it('alt+drag objet membre de la multi-sélection → begin-scale constellation', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ_MULTI, { ctrl: false, shift: false, alt: true }, 0);
    expect(s.move(100 + TAP_SLOP_PX, 100)).toEqual([{ type: 'begin-scale', objectIndex: 3 }]);
  });

  it('ctrl+drag objet HORS multi-sélection → mort (pas de pivot pour un point seul)', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, { ctrl: true, shift: false, alt: false }, 0);
    expect(s.move(150, 100)).toEqual([]);
    expect(s.release(150, 100, 300)).toEqual([]);
  });

  it('combinaison ctrl+alt+drag handle → mort (un seul modificateur à la fois)', () => {
    const s = new GestureSpine();
    s.press(100, 100, HANDLE, { ctrl: true, shift: false, alt: true }, 0);
    expect(s.move(150, 100)).toEqual([]);
    expect(s.release(150, 100, 300)).toEqual([]);
  });

  it('ctrl lâché en cours de rotation ne re-arbitre pas — la rotation reste rotation', () => {
    const s = new GestureSpine();
    s.press(100, 100, HANDLE, { ctrl: true, shift: false, alt: false }, 0);
    expect(s.move(100 + TAP_SLOP_PX, 100)).toEqual([{ type: 'begin-rotate', objectIndex: null }]);
    // ctrl relâché — le geste continue en rotation (identité figée au seuil)
    expect(s.move(130, 100)).toEqual([{ type: 'drag-delta', dx: 24, dy: 0 }]);
  });

  it('drag zone plain → begin-zone-drag avec id, deltas, end-drag', () => {
    const s = new GestureSpine();
    s.press(100, 100, ZONE, NONE, 0);
    expect(s.move(100 + TAP_SLOP_PX, 100)).toEqual([{ type: 'begin-zone-drag', id: 'z1' }]);
    expect(s.move(115, 110)).toEqual([{ type: 'drag-delta', dx: 9, dy: 10 }]);
    expect(types(s.release(115, 110, 300))).toEqual(['end-drag']);
  });

  it('tap zone reste une sélection — le drag ne vole pas le tap', () => {
    const s = new GestureSpine();
    s.press(100, 100, ZONE, NONE, 0);
    expect(types(s.release(100, 100, 200))).toEqual(['select-zone']);
  });
});

describe('GestureSpine — press-and-hold en Jeu (tranche 6)', () => {
  const HOLD = { ctrl: false, shift: false, alt: false, holdMs: 300 };

  it('drag objet avant 300ms → absorbé, aucun effet', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, HOLD, 0);
    expect(s.move(140, 100, 100)).toEqual([]); // franchit le seuil à t+100 — absorbé
    expect(s.move(160, 100, 200)).toEqual([]);
  });

  it('drag maintenu au-delà de 300ms → armement, baseline courante (pas de rattrapage)', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, HOLD, 0);
    s.move(140, 100, 100); // absorbé — 40px parcourus pendant la fenêtre
    // à t+350 le drag s'arme — begin émis SANS delta rétroactif :
    // lastX=160, le delta ne comptera que le mouvement suivant.
    expect(s.move(160, 100, 350)).toEqual([{ type: 'begin-object-drag', index: 3 }]);
    expect(s.move(170, 100, 400)).toEqual([{ type: 'drag-delta', dx: 10, dy: 0 }]);
  });

  it('presser longtemps PUIS bouger un peu → armement immédiat même sous le seuil', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, HOLD, 0);
    // immobile pendant 400ms puis micro-mouvement de 2px — armé d'emblée
    expect(s.move(102, 100, 400)).toEqual([{ type: 'begin-object-drag', index: 3 }]);
  });

  it('capture accidentelle relâchée pendant la fenêtre → évaporée, jamais un tap', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, HOLD, 0);
    s.move(140, 100, 100); // franchit le seuil — absorbé
    // relâché avant armement : ni drag ni tap — la protection du slip
    expect(s.release(140, 100, 200)).toEqual([]);
  });

  it('tap rapide en Jeu reste une sélection (la grammaire est inchangée)', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, HOLD, 0);
    expect(types(s.release(101, 100, 200))).toEqual(['select-object-exclusive']);
  });

  it('drag objet verrouillé en Jeu → refus immédiat, pas de fenêtre', () => {
    const s = new GestureSpine();
    s.press(100, 100, { kind: 'object', index: 3, locked: true }, HOLD, 0);
    expect(s.move(140, 100, 50)).toEqual([{ type: 'refused-object-drag', index: 3 }]);
  });

  it('drag vide en Jeu → orbite immédiate (la caméra n est jamais protégée)', () => {
    const s = new GestureSpine();
    s.press(100, 100, VOID, HOLD, 0);
    expect(s.move(100 + TAP_SLOP_PX, 100, 50)).toEqual([{ type: 'begin-orbit' }]);
  });

  it('hors Jeu (holdMs=0) → comportement inchangé, armement au seuil', () => {
    const s = new GestureSpine();
    s.press(100, 100, OBJ, NONE, 0);
    expect(s.move(100 + TAP_SLOP_PX, 100, 50)).toEqual([{ type: 'begin-object-drag', index: 3 }]);
  });

  describe('centroïde constellation (arrêté 5 déc.)', () => {
    it('drag sur centroïde → begin-centroid-drag', () => {
      const spine = new GestureSpine();
      spine.press(100, 100, { kind: 'centroid' }, { ctrl: false, shift: false, alt: false }, 0);
      const effs = spine.move(120, 100, 50);
      expect(effs.some((e) => e.type === 'begin-centroid-drag')).toBe(true);
    });

    it('drag sur centroïde avec modificateur → geste mort (case vide)', () => {
      const spine = new GestureSpine();
      spine.press(100, 100, { kind: 'centroid' }, { ctrl: true, shift: false, alt: false }, 0);
      const effs = spine.move(120, 100, 50);
      expect(effs.some((e) => e.type === 'begin-centroid-drag')).toBe(false);
    });

    it('tap sur centroïde → aucune sélection (le noun existe déjà)', () => {
      const spine = new GestureSpine();
      spine.press(100, 100, { kind: 'centroid' }, { ctrl: false, shift: false, alt: false }, 0);
      const effs = spine.release(100, 100, 100);
      expect(effs.filter((e) => e.type.startsWith('select') || e.type === 'deselect-all')).toHaveLength(0);
    });
  });

  describe('facettes verbales (arrêté 5 déc. — option A)', () => {
    it('anneau du handle → begin-rotate formation (objectIndex null)', () => {
      const spine = new GestureSpine();
      spine.press(100, 100, { kind: 'handle', facet: 'rotate' }, { ctrl: false, shift: false, alt: false }, 0);
      const effs = spine.move(120, 100, 50);
      expect(effs).toContainEqual({ type: 'begin-rotate', objectIndex: null });
    });

    it('boutons du handle → begin-scale formation', () => {
      const spine = new GestureSpine();
      spine.press(100, 100, { kind: 'handle', facet: 'scale' }, { ctrl: false, shift: false, alt: false }, 0);
      const effs = spine.move(120, 100, 50);
      expect(effs).toContainEqual({ type: 'begin-scale', objectIndex: null });
    });

    it('anneau du centroïde → begin-rotate constellation (marqueur -1)', () => {
      const spine = new GestureSpine();
      spine.press(100, 100, { kind: 'centroid', facet: 'rotate' }, { ctrl: false, shift: false, alt: false }, 0);
      const effs = spine.move(120, 100, 50);
      expect(effs).toContainEqual({ type: 'begin-rotate', objectIndex: -1 });
    });

    it('corps du centroïde sans facette → translation (pas de verbe à étendue)', () => {
      const spine = new GestureSpine();
      spine.press(100, 100, { kind: 'centroid' }, { ctrl: false, shift: false, alt: false }, 0);
      const effs = spine.move(120, 100, 50);
      expect(effs.some((e) => e.type === 'begin-centroid-drag')).toBe(true);
      expect(effs.some((e) => e.type === 'begin-rotate' || e.type === 'begin-scale')).toBe(false);
    });
  });
});
