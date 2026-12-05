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
 * - drag handle        → translation de la formation désignée — tranche 4b
 * - ctrl+drag          → rotation yaw du noun à étendue — tranche 4c
 * - alt+drag           → échelle du noun à étendue — tranche 4c
 * - drag zone          → translation du centre — tranche 4c (les zones
 *                        partagent la grammaire des objets, arrêté owner)
 * - ctrl/alt+drag sur objet SEUL → mort (case vide assumée — pas de pivot
 *                        naturel pour un point ; la rotation/échelle sont
 *                        gouvernées par l'étendue du noun)
 * - shift+drag sur contenu → mort (case vide — sécurité gratuite :
 *                        un shift+tap qui dérape ne fait rien)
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
  // inMultiSelection — résolu par le hook au press : l'objet est membre
  // d'une multi-sélection. Seule cette étendue donne un pivot aux verbes
  // rotation/échelle (arrêté owner — un point seul n'a pas de pivot).
  | { kind: 'object'; index: number; locked?: boolean; inMultiSelection?: boolean }
  // Isobarycentre de la multi-sélection (arrêté owner 5 déc.) — la
  // constellation expose son centroïde comme la formation le sien :
  // même grammaire, drag = translation rigide de toute la sélection.
  | { kind: 'centroid'; facet?: 'rotate' | 'scale' }
  | { kind: 'zone'; id: string }
  // Instrument du noun formation désigné — aucun verbe ne le vise lui-même
  // (pas de tap-sélection), mais son drag manipule la formation.
  | { kind: 'handle'; facet?: 'rotate' | 'scale' }
  // Corps visible d'une formation — PAS un noun (taxonomie arrêtée) :
  // proxy de désignation seulement. owner = `slot:<id>` (offline) ou
  // `movement:<id>` (live), résolu en slot par le hook. Tap = désigner ;
  // drag = case vide (la manipulation passe par le handle une fois désigné).
  | { kind: 'trajectory'; owner: string }
  | { kind: 'void' };

export type SpineEffect =
  | { type: 'begin-object-drag'; index: number }
  | { type: 'begin-handle-drag' }
  | { type: 'begin-centroid-drag' }
  | { type: 'begin-orbit' }
  | { type: 'begin-pan' }
  // Marquee (shift+drag à vide — tranche 3) : porte l'origine du press
  // car les drag-delta sont relatifs — le hook trace le rectangle de
  // x0,y0 vers la position courante du pointeur.
  | { type: 'begin-marquee'; x: number; y: number }
  // Verbes à étendue (tranche 4c — arrêté owner option A) : ctrl+drag =
  // rotation yaw, alt+drag = échelle. objectIndex null = la formation
  // (via le handle — écriture macros) ; objectIndex présent = la
  // constellation de la multi-sélection (écriture positions manuelles).
  | { type: 'begin-rotate'; objectIndex: number | null }
  | { type: 'begin-scale'; objectIndex: number | null }
  | { type: 'begin-zone-drag'; id: string }
  | { type: 'drag-delta'; dx: number; dy: number }
  | { type: 'end-drag' }
  | { type: 'select-object-exclusive'; index: number }
  | { type: 'toggle-object-selection'; index: number }
  | { type: 'select-zone'; id: string }
  // Tap trajectoire (tranche 4d) — désigner la formation dont la ligne
  // est le corps visible. owner brut (`slot:`/`movement:`) — la machine
  // ne connaît pas le store, le hook résout l'identité.
  | { type: 'designate-formation'; owner: string }
  | { type: 'deselect-all' }
  | { type: 'release-object-position'; index: number }
  // Drag refusé sur provenance verrouillée — émis UNE fois au
  // franchissement du seuil, puis le geste devient mort. Le hook dit
  // pourquoi (doctrine : ce qui est impossible est dit, jamais
  // silencieusement inerte).
  | { type: 'refused-object-drag'; index: number };

type DragKind = 'object' | 'handle' | 'centroid' | 'orbit' | 'pan' | 'marquee' | 'rotate' | 'scale' | 'zone';

interface PendingGesture {
  x0: number;
  y0: number;
  t0: number;
  target: SpineTarget;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  /// Armement temporisé du drag objet en surface Jeu (tranche 6 —
  /// protection par le temps, arrêté owner) : le drag ne s'arme qu'après
  /// holdMs de pression. 0 partout ailleurs — la grammaire est strictement
  /// inchangée, seule la latence d'armement diffère (paramètre continu,
  /// pas un mode).
  holdMs: number;
  /// Le seuil a été franchi pendant la fenêtre d'armement — le geste
  /// n'est plus jamais un tap, mais le drag n'est pas encore armé :
  /// les mouvements sont absorbés sans effet jusqu'à échéance.
  swallowed: boolean;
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
  press(x: number, y: number, target: SpineTarget, mods: { ctrl: boolean; shift: boolean; alt: boolean; holdMs?: number }, time: number): SpineEffect[] {
    if (this.state.phase !== 'idle') return [];
    this.state = {
      phase: 'pending',
      g: { x0: x, y0: y, t0: time, target, ctrl: mods.ctrl, shift: mods.shift, alt: mods.alt, holdMs: mods.holdMs ?? 0, swallowed: false },
    };
    return [];
  }

  move(x: number, y: number, time = 0): SpineEffect[] {
    const st = this.state;
    if (st.phase === 'pending') {
      const g = st.g;
      const crossed = Math.hypot(x - g.x0, y - g.y0) >= TAP_SLOP_PX;
      // Fenêtre d'armement (tranche 6 — Jeu) : le drag objet n'existe
      // qu'après holdMs de pression. Les mouvements avant échéance sont
      // absorbés — à l'armement la baseline se pose sur la position
      // COURANTE (lastX/lastY frais + re-échantillonnage côté hook) :
      // jamais de rattrapage brutal du chemin parcouru pendant la fenêtre.
      if (g.holdMs > 0 && g.target.kind === 'object' && !g.target.locked) {
        const elapsed = time - g.t0;
        if (elapsed < g.holdMs) {
          if (crossed) g.swallowed = true;
          return [];
        }
        // Échéance passée — armement même sans franchissement du seuil :
        // presser-tenir-puis-bouger de 2px doit suivre immédiatement.
        const beginHeld = this.resolveDragKind(g);
        if (beginHeld === null) { this.state = { phase: 'dead' }; return []; }
        this.state = {
          phase: 'dragging',
          d: { kind: beginHeld.kind, objectIndex: beginHeld.objectIndex, lastX: x, lastY: y },
        };
        return [beginHeld.effect];
      }
      if (!crossed) return [];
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
      // Tap — mouvement resté sous le seuil par construction. Un geste
      // absorbé pendant la fenêtre d'armement n'est JAMAIS un tap : il a
      // bougé, il n'a rien fait — la protection est précisément que cette
      // capture accidentelle s'évapore sans conséquence.
      if (g.swallowed) return [];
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
    // Facettes du handle/centroïde (arrêté owner 5 déc. — option A) :
    // la géométrie saisie porte le verbe. objectIndex -1 = constellation
    // (marqueur — le hook lit manipSelection live, jamais l'index).
    if (g.target.kind === 'handle' && g.target.facet === 'rotate') {
      return { kind: 'rotate', objectIndex: null, effect: { type: 'begin-rotate', objectIndex: null } };
    }
    if (g.target.kind === 'handle' && g.target.facet === 'scale') {
      return { kind: 'scale', objectIndex: null, effect: { type: 'begin-scale', objectIndex: null } };
    }
    if (g.target.kind === 'centroid' && g.target.facet === 'rotate') {
      return { kind: 'rotate', objectIndex: -1, effect: { type: 'begin-rotate', objectIndex: -1 } };
    }
    if (g.target.kind === 'centroid' && g.target.facet === 'scale') {
      return { kind: 'scale', objectIndex: -1, effect: { type: 'begin-scale', objectIndex: -1 } };
    }
    // Verbes à étendue (tranche 4c) — ctrl = rotation yaw, alt = échelle,
    // un seul modificateur à la fois (les combinaisons restent des cases
    // vides). Polymorphes : même geste sur handle (formation) ou objet
    // membre d'une multi-sélection (constellation). Un objet SEUL n'a
    // pas de pivot naturel — case vide assumée (arrêté owner).
    if (g.ctrl && !g.shift && !g.alt) {
      if (g.target.kind === 'handle') {
        return { kind: 'rotate', objectIndex: null, effect: { type: 'begin-rotate', objectIndex: null } };
      }
      if (g.target.kind === 'object' && g.target.inMultiSelection) {
        return { kind: 'rotate', objectIndex: g.target.index, effect: { type: 'begin-rotate', objectIndex: g.target.index } };
      }
    }
    if (g.alt && !g.ctrl && !g.shift) {
      if (g.target.kind === 'handle') {
        return { kind: 'scale', objectIndex: null, effect: { type: 'begin-scale', objectIndex: null } };
      }
      if (g.target.kind === 'object' && g.target.inMultiSelection) {
        return { kind: 'scale', objectIndex: g.target.index, effect: { type: 'begin-scale', objectIndex: g.target.index } };
      }
    }
    if (g.target.kind === 'centroid' && !g.ctrl && !g.shift && !g.alt) {
      // Translation rigide de la constellation — le centroïde est le
      // corps manipulable du noun multi-sélection (même division du
      // travail que le handle de formation).
      return { kind: 'centroid', objectIndex: null, effect: { type: 'begin-centroid-drag' } };
    }
    if (g.target.kind === 'handle' && !g.ctrl && !g.shift && !g.alt) {
      // Drag handle = translation de la formation entière (division du
      // travail arrêtée : extraction individuelle sur objet, formation
      // entière sur handle).
      return { kind: 'handle', objectIndex: null, effect: { type: 'begin-handle-drag' } };
    }
    if (g.target.kind === 'zone' && !g.ctrl && !g.shift && !g.alt) {
      // Les zones partagent la grammaire des objets (arrêté owner) :
      // press+drag = déplacer. Resize/rotation à la souris = question
      // gelée (l'Inspector numérique couvre le besoin).
      return { kind: 'zone', objectIndex: null, effect: { type: 'begin-zone-drag', id: g.target.id } };
    }
    if (g.target.kind === 'object' && !g.ctrl && !g.shift && !g.alt) {
      if (g.target.locked) {
        // Refus dit — le geste devient mort mais l'utilisateur sait
        // pourquoi. Jamais de fallback caméra : presser un objet en
        // croyant orbiter serait pire (arbitrage par cible violé).
        this.refusedEffect = { type: 'refused-object-drag', index: g.target.index };
        return null;
      }
      return { kind: 'object', objectIndex: g.target.index, effect: { type: 'begin-object-drag', index: g.target.index } };
    }
    if (g.target.kind === 'void' && g.ctrl && !g.shift && !g.alt) {
      return { kind: 'pan', objectIndex: null, effect: { type: 'begin-pan' } };
    }
    if (g.target.kind === 'void' && g.shift && !g.ctrl && !g.alt) {
      // Marquee — famille accumulation : né sous shift, il UNIONE à la
      // sélection (arrêté owner — la circularité est résolue par la
      // famille, pas par un mode). Identité figée au seuil : shift
      // lâché en vol ne termine pas le marquee.
      return { kind: 'marquee', objectIndex: null, effect: { type: 'begin-marquee', x: g.x0, y: g.y0 } };
    }
    if (g.target.kind === 'void' && !g.ctrl && !g.shift && !g.alt) {
      return { kind: 'orbit', objectIndex: null, effect: { type: 'begin-orbit' } };
    }
    // Cases vides assumées : ctrl/alt+drag sur objet HORS multi-sélection
    // (pas de pivot pour un point seul), shift+drag sur contenu,
    // combinaisons de modificateurs, ctrl/alt+drag sur zone (resize/rotation
    // souris gelés — arrêté owner partie 3).
    return null;
  }

  private resolveTap(g: PendingGesture): SpineEffect[] {
    if (g.target.kind === 'object') {
      if (g.ctrl) return [{ type: 'release-object-position', index: g.target.index }];
      if (g.shift) return [{ type: 'toggle-object-selection', index: g.target.index }];
      return [{ type: 'select-object-exclusive', index: g.target.index }];
    }
    if (g.target.kind === 'handle' || g.target.kind === 'centroid') {
      // Le handle et le centroïde sont des instruments, pas des nouns :
      // aucun verbe ne les vise eux-mêmes. Un tap dessus ne doit surtout
      // pas désélectionner l'étendue dont ils sont le corps de manipulation.
      return [];
    }
    if (g.target.kind === 'zone') {
      return [{ type: 'select-zone', id: g.target.id }];
    }
    if (g.target.kind === 'trajectory') {
      // Proxy de désignation (arrêté owner — acté dans le dossier 4d) :
      // toucher le corps visible d'une formation la désigne, quel que
      // soit le modificateur (comme le tap-zone). Le drag reste une
      // case vide — la manipulation passe par le handle une fois désigné.
      return [{ type: 'designate-formation', owner: g.target.owner }];
    }
    // Vide — invariant absolu : désélection, quel que soit le modificateur.
    return [{ type: 'deselect-all' }];
  }
}
