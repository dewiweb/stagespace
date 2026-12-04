/**
 * gestureSpine — machine d'arbitrage par cible du viewer 3D (reboot,
 * docs/design/viewer-interaction-reboot.md partie 2+3).
 *
 * Pure : aucune dépendance three.js / React / store — entièrement testable.
 * Elle décide QUOI (classification du geste, effets à appliquer) ; le hook
 * useInputSpine décide COMMENT (maths 3D, écritures store, invocations).
 *
 * Grammaire implémentée (tranche 1 — noyau irréductible) :
 * - tap objet          → sélection exclusive        (plain)
 * - tap objet          → toggle accumulation        (shift)
 * - tap objet          → release position manuelle  (ctrl)
 * - tap vide           → désélection totale — invariant, aucun modificateur
 *                        ne l'inhibe (arrêté owner)
 * - drag objet         → déplace (membre = groupe géré par le hook)
 * - drag vide          → orbite caméra              (plain)
 * - drag vide          → pan caméra                 (ctrl)
 * - drag vide          → marquee UNION              (shift) — tranche 3
 * - drag zone          → mort (transitoire — tranche 4 migrera le drag zone)
 * - ctrl/shift + drag objet → mort (case vide assumée — sécurité gratuite :
 *                        un ctrl+tap-release qui dérape ne fait rien)
 *
 * Règles de classification :
 * - tap = relâchement sans avoir franchi le seuil mort (TAP_SLOP_PX),
 *   dans la durée max (TAP_MAX_MS — reprise de l'existant useSceneGestures)
 * - l'identité du geste est figée au franchissement du seuil — un
 *   modificateur lâché ou pressé en vol ne re-arbitre jamais
 * - le drag ne touche JAMAIS la sélection (arrêté owner — un geste =
 *   un verbe) : les effets de sélection ne naissent que du tap
 */

export const TAP_SLOP_PX = 6;
export const TAP_MAX_MS = 500;

export type SpineTarget =
  // locked = provenance non-manipulable (park/freeze/psn — arrêté owner) :
  // le drag est refusé en le disant, les taps (sélection/release) restent
  // — désigner n'est pas manipuler.
  | { kind: 'object'; index: number; locked?: boolean }
  | { kind: 'zone'; id: string }
  | { kind: 'void' };

export type SpineEffect =
  | { type: 'begin-object-drag'; index: number }
  | { type: 'begin-orbit' }
  | { type: 'begin-pan' }
  // Marquee (shift+drag à vide — tranche 3) : porte l'origine du press
  // car les drag-delta sont relatifs — le hook trace le rectangle de
  // x0,y0 vers la position courante du pointeur.
  | { type: 'begin-marquee'; x: number; y: number }
  | { type: 'drag-delta'; dx: number; dy: number }
  | { type: 'end-drag' }
  | { type: 'select-object-exclusive'; index: number }
  | { type: 'toggle-object-selection'; index: number }
  | { type: 'select-zone'; id: string }
  | { type: 'deselect-all' }
  | { type: 'release-object-position'; index: number }
  // Drag refusé sur provenance verrouillée — émis UNE fois au
  // franchissement du seuil, puis le geste devient mort. Le hook dit
  // pourquoi (doctrine : ce qui est impossible est dit, jamais
  // silencieusement inerte).
  | { type: 'refused-object-drag'; index: number };

type DragKind = 'object' | 'orbit' | 'pan' | 'marquee';

interface PendingGesture {
  x0: number;
  y0: number;
  t0: number;
  target: SpineTarget;
  ctrl: boolean;
  shift: boolean;
}

interface ActiveDrag {
  kind: DragKind;
  objectIndex: number | null;
  lastX: number;
  lastY: number;
}

type SpineState =
  | { phase: 'idle' }
  | { phase: 'pending'; g: PendingGesture }
  | { phase: 'dragging'; d: ActiveDrag }
  // Mort — le geste est consommé jusqu'au relâchement sans aucun effet
  // (case vide assumée). Distinct de idle : le relâchement ne résout
  // pas de tap.
  | { phase: 'dead' };

export class GestureSpine {
  private state: SpineState = { phase: 'idle' };
  private refusedEffect: SpineEffect | null = null;

  /// Press du bouton principal — la cible a été résolue par l'appelant
  /// (picking). Aucun effet immédiat : la sélection ne se résout qu'au
  /// tap (sinon presser pour draguer détruirait la multi-sélection —
  /// arrêté « le drag ne touche jamais la sélection »).
  press(x: number, y: number, target: SpineTarget, mods: { ctrl: boolean; shift: boolean }, time: number): SpineEffect[] {
    if (this.state.phase !== 'idle') return [];
    this.state = {
      phase: 'pending',
      g: { x0: x, y0: y, t0: time, target, ctrl: mods.ctrl, shift: mods.shift },
    };
    return [];
  }

  move(x: number, y: number): SpineEffect[] {
    const st = this.state;
    if (st.phase === 'pending') {
      const g = st.g;
      if (Math.hypot(x - g.x0, y - g.y0) < TAP_SLOP_PX) return [];
      // Franchissement du seuil — l'identité du geste se fige ici, à
      // partir des modificateurs AU PRESS (pas en vol).
      const begin = this.resolveDragKind(g);
      if (begin === null) {
        this.state = { phase: 'dead' };
        const refused = this.refusedEffect;
        this.refusedEffect = null;
        return refused ? [refused] : [];
      }
      this.state = {
        phase: 'dragging',
        d: { kind: begin.kind, objectIndex: begin.objectIndex, lastX: x, lastY: y },
      };
      return [begin.effect];
    }
    if (st.phase === 'dragging') {
      const dx = x - st.d.lastX;
      const dy = y - st.d.lastY;
      st.d.lastX = x;
      st.d.lastY = y;
      if (dx === 0 && dy === 0) return [];
      return [{ type: 'drag-delta', dx, dy }];
    }
    return [];
  }

  release(_x: number, _y: number, time: number): SpineEffect[] {
    const st = this.state;
    if (st.phase === 'dragging') {
      this.state = { phase: 'idle' };
      return [{ type: 'end-drag' }];
    }
    if (st.phase === 'pending') {
      const g = st.g;
      this.state = { phase: 'idle' };
      // Tap — mouvement resté sous le seuil par construction (jamais
      // franchi, sinon on serait en dragging/dead). La durée max reprend
      // la règle existante : une pression longue relâchée n'est pas un tap.
      if (time - g.t0 > TAP_MAX_MS) return [];
      return this.resolveTap(g);
    }
    this.state = { phase: 'idle' };
    return [];
  }

  /// Annulation externe (pointercancel, perte de focus) — JAMAIS de tap :
  /// un geste interrompu ne produit pas de sélection.
  cancel(): SpineEffect[] {
    const wasDragging = this.state.phase === 'dragging';
    this.state = { phase: 'idle' };
    return wasDragging ? [{ type: 'end-drag' }] : [];
  }

  get phase(): 'idle' | 'pending' | 'dragging' | 'dead' {
    return this.state.phase;
  }

  private resolveDragKind(g: PendingGesture): { kind: DragKind; objectIndex: number | null; effect: SpineEffect } | null {
    if (g.target.kind === 'object' && !g.ctrl && !g.shift) {
      if (g.target.locked) {
        // Refus dit — le geste devient mort mais l'utilisateur sait
        // pourquoi. Jamais de fallback caméra : presser un objet en
        // croyant orbiter serait pire (arbitrage par cible violé).
        this.refusedEffect = { type: 'refused-object-drag', index: g.target.index };
        return null;
      }
      return { kind: 'object', objectIndex: g.target.index, effect: { type: 'begin-object-drag', index: g.target.index } };
    }
    if (g.target.kind === 'void' && g.ctrl && !g.shift) {
      return { kind: 'pan', objectIndex: null, effect: { type: 'begin-pan' } };
    }
    if (g.target.kind === 'void' && g.shift && !g.ctrl) {
      // Marquee — famille accumulation : né sous shift, il UNIONE à la
      // sélection (arrêté owner — la circularité est résolue par la
      // famille, pas par un mode). Identité figée au seuil : shift
      // lâché en vol ne termine pas le marquee.
      return { kind: 'marquee', objectIndex: null, effect: { type: 'begin-marquee', x: g.x0, y: g.y0 } };
    }
    if (g.target.kind === 'void' && !g.ctrl && !g.shift) {
      return { kind: 'orbit', objectIndex: null, effect: { type: 'begin-orbit' } };
    }
    // Cases vides assumées : ctrl/shift+drag sur objet, ctrl+shift+drag
    // vide (combinaison sans verbe), drag zone (tranche 4).
    return null;
  }

  private resolveTap(g: PendingGesture): SpineEffect[] {
    if (g.target.kind === 'object') {
      if (g.ctrl) return [{ type: 'release-object-position', index: g.target.index }];
      if (g.shift) return [{ type: 'toggle-object-selection', index: g.target.index }];
      return [{ type: 'select-object-exclusive', index: g.target.index }];
    }
    if (g.target.kind === 'zone') {
      return [{ type: 'select-zone', id: g.target.id }];
    }
    // Vide — invariant absolu : désélection, quel que soit le modificateur.
    return [{ type: 'deselect-all' }];
  }
}
