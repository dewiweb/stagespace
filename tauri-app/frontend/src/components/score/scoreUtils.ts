/// Helpers purs de la surface score — formatage, couleurs, labels.

/// La cible d'un keydown est-elle un champ de SAISIE de texte ?
/// Utilisé pour ne pas détourner Delete/Backspace (ni les raccourcis)
/// pendant que l'opérateur tape. Les INPUT non-textuels (range,
/// checkbox, boutons…) n'entrent pas dans cette catégorie — un slider
/// qui garde le focus ne doit pas bloquer la suppression d'un clip.
const NON_TEXT_INPUT_TYPES = new Set([
  'range', 'checkbox', 'radio', 'button', 'color', 'submit', 'reset',
]);
export function isTextEntryTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
  if (t.isContentEditable) return true;
  if (t.tagName === 'INPUT')
    return !NON_TEXT_INPUT_TYPES.has((t as HTMLInputElement).type);
  return false;
}

/// Largeur estimée du TEXTE NU d'un label de ponctuel (9px gras) —
/// la visibilité conditionnelle du texte en a besoin avant le rendu
/// réel. Approximation assumée : surestimer masque un texte un peu
/// trop tôt (direction sûre), jamais l'inverse.
export function estimateInstantTextWidth(label: string): number {
  return Math.round(label.length * 5.5 + 6);
}

/// Layout des événements ponctuels d'une lane — synthèse des patterns
/// de l'industrie (grandMA3, clustering cartographique, Ableton) :
/// glyphes de taille constante plutôt qu'étiquettes-texte structurelles,
/// agrégation des trop-proches en cluster, texte conditionnel.
///
/// Règles :
/// - deux événements dont les boîtes-glyphe (`glyphW` px) se
///   chevauchent s'agrègent en UN cluster positionné au premier —
///   la chaîne de voisinage absorbe les suivants (un groupe dense
///   reste un groupe) ; le cluster se résout au zoom, comme dans
///   grandMA (« disappears when zooming in »)
/// - un single n'affiche son texte que si l'espace jusqu'au repère
///   suivant (single ou cluster) est libre — zones clairsemées =
///   lecture complète, zones denses = propres
/// - l'exactitude temporelle ne dépend JAMAIS du texte : le trait
///   vertical par événement la porte à part
export type InstantLayoutEntry =
  | { kind: 'single'; id: string; x: number; row: number; maxW: number }
  | { kind: 'cluster'; ids: string[]; x: number; row: number; maxW: number };

/// Layout des événements ponctuels — cascade à deux rangées (pattern
/// Reaper, la hauteur de lane doublée le permet), repli ×N résiduel
/// quand la capacité déborde (grandMA). Balayage glouton : chaque chip
/// prend la première rangée libre ; si les deux sont occupées dans sa
/// largeur, l'événement fusionne dans l'entry chevauchée la plus
/// proche — le burst dense se replie honnêtement, le zoom le résout.
/// Les clips en cours de drag ne passent PAS dans cette fonction —
/// l'appelant les filtre en amont : le layout des événements
/// stationnaires reste figé pendant le geste (pas de reflow intempestif),
/// et la chip draggée suit le curseur en rangée fixe.
export function layoutInstants(
  items: { id: string; x: number; textW: number }[],
): InstantLayoutEntry[] {
  const PAD = 10;    // padding horizontal de la chip (barre + marges)
  const GAP = 2;     // espace minimal entre chips d'une même rangée
  const ROWS = 2;
  const sorted = [...items].sort((a, b) => a.x - b.x);
  type Placed = InstantLayoutEntry & { w: number };
  const entries: Placed[] = [];
  const rowEnd = new Array(ROWS).fill(-Infinity) as number[];
  const chipW = (textW: number) => textW + PAD;

  for (const it of sorted) {
    const w = chipW(it.textW);
    const row = rowEnd.findIndex((end) => it.x >= end);
    if (row >= 0) {
      entries.push({ kind: 'single', id: it.id, x: it.x, row, maxW: Infinity, w });
      rowEnd[row] = Math.max(rowEnd[row], it.x + w + GAP);
      continue;
    }
    // Débordement de capacité — fusion dans l'entry chevauchée la plus
    // récemment placée (la plus proche en pratique).
    const target = [...entries].reverse().find((e) => e.x + e.w > it.x);
    if (!target) {
      entries.push({ kind: 'single', id: it.id, x: it.x, row: 0, maxW: Infinity, w });
      continue;
    }
    if (target.kind === 'single') {
      const cl: Placed = { kind: 'cluster', ids: [target.id, it.id], x: target.x, row: target.row, maxW: Infinity, w: target.w };
      entries.splice(entries.indexOf(target), 1, cl);
    } else {
      target.ids.push(it.id);
    }
  }

  // Troncature — le texte d'une chip ne déborde jamais sur le prochain
  // item de la MÊME rangée (les autres rangées sont libres de passage).
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const nextSameRow = entries.slice(i + 1).find((n) => n.row === e.row);
    e.maxW = nextSameRow ? Math.max(0, nextSameRow.x - e.x - GAP) : Infinity;
  }
  return entries
    .sort((a, b) => a.x - b.x)
    .map(({ w: _w, ...e }) => e as InstantLayoutEntry);
}


import type { ScoreClipDoc } from '../../store/useScoreStore';
import type { MoveSlot } from '../../store/slices/moveSlotsTypes';
import type { Cue } from '../../types/generated/Cue';
import type { ClipFamily } from '../../utils/uiColors';

export const fmtMs = (ms: number) => {
  const s = ms / 1000;
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${(s - m * 60).toFixed(2).padStart(5, '0')}`;
};

/// Snap magnétique — `snap ≤ 0` = libre (arrondi à la ms près).
export const snapTo = (ms: number, snap: number) =>
  snap > 0 ? Math.round(ms / snap) * snap : Math.round(ms);

/// Affichage timecode HH:MM:SS:FF (le chase parle TC — défaut 25fps,
/// même référence que `/stagespace/timecode`).
export const fmtTc = (ms: number, fps = 25) => {
  const totalF = Math.floor((ms / 1000) * fps);
  const s = Math.floor(totalF / fps);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(totalF % fps)}`;
};

/// Graduation adaptative de la règle — la majeure (labellisée) vise
/// ~80–160 px selon le zoom ; la mineure la subdivise (×4 ou ×5).
/// Retourne `{ minorMs, majorMs }`.
export function rulerTicks(pxPerSec: number): { minorMs: number; majorMs: number } {
  // (major s, subdivisions) — divisions 4/5/6 gardent des mineurs ronds.
  const MAJORS: [number, number][] = [
    [100, 4], [250, 5], [500, 5], [1000, 4], [2000, 4], [5000, 5],
    [10000, 5], [15000, 5], [30000, 6], [60000, 4],
  ];
  const pick = MAJORS.find(([s]) => (s / 1000) * pxPerSec >= 80) ?? [60000, 4];
  return { minorMs: pick[0] / pick[1], majorMs: pick[0] };
}

/// Couleurs des types de clips — mapping par FAMILLES FONCTIONNELLES
/// (design : docs/color-harmonization.md). Famille = teinte de TOKEN,
/// intensité = sous-type portée par l'opacité du fond (« une même
/// fonction peut varier d'intensité — c'est la même couleur, pas une
/// autre »). Les 24 types ne peuvent pas avoir 24 hues lisibles :
///   conduite      — transitions de show : cue/cueArm/cueGo
///   danger        — stopAll/panic
///   placement     — placer dans l'espace : pose/positions/throw/gesture
///   objectControl — contrôle doux des objets : park/solo/attention…
///   graphs        — pipelines de traitement, zones incluses
///   system        — utilitaires : osc/soundcheck/view
///   slot          — le contenu (moves)
/// Les projections de lanes (blast/spans) reprennent la teinte de la
/// famille du clip parent — cf. ScoreTimeline.
///
/// CONTRAT DE FORMAT — chaque entrée est « bg-* border-* text-* » :
/// ScoreClipBlock/ScoreTimeline splittent sur l'espace et réutilisent
/// [0] (corps, tail de fade) et [1] (trait vertical des ponctuels).
/// Le ratchet anti-dérive vit dans __tests__/clipFamilyColors.test.ts.

/// Type → famille — la source explicite que ni les classes ni les hex
/// ne portent seuls (bibliothèque, légendes, futurs canvas).
export const CLIP_TYPE_FAMILY: Record<string, ClipFamily> = {
  slot: 'slot',
  cue: 'conduite', cueArm: 'conduite', cueGo: 'conduite',
  stopAll: 'danger', panic: 'danger',
  pose: 'placement', positions: 'placement', throw: 'placement', gesture: 'placement',
  park: 'objectControl', unpark: 'objectControl', solo: 'objectControl',
  unsolo: 'objectControl', attention: 'objectControl', manualClear: 'objectControl',
  modGraph: 'graphs', postGraph: 'graphs', chanMods: 'graphs', zones: 'graphs',
  osc: 'system', soundcheck: 'system', view: 'system',
};

/// Chip pleine par famille — bg/80 + border plein, classes LITTÉRALES
/// (le JIT tailwind ne voit que ça). Consommé par les diamants
/// d'événements du dopesheet — là où CLIP_COLORS décline l'intensité
/// par sous-type, la chip ne porte que la famille.
export const FAMILY_CHIP: Record<ClipFamily, string> = {
  conduite: 'bg-stagespace-conduite/80 border-stagespace-conduite',
  danger: 'bg-stagespace-danger/80 border-stagespace-danger',
  placement: 'bg-stagespace-target/80 border-stagespace-target',
  objectControl: 'bg-stagespace-objectControl/80 border-stagespace-objectControl',
  graphs: 'bg-stagespace-modulation/80 border-stagespace-modulation',
  system: 'bg-stagespace-osc/80 border-stagespace-osc',
  slot: 'bg-stagespace-slot/80 border-stagespace-slot',
};

export const CLIP_COLORS: Record<string, string> = {
  slot: 'bg-stagespace-slot/80 border-stagespace-slot text-white',
  cue: 'bg-stagespace-conduite/80 border-stagespace-conduite text-gray-950',
  cueArm: 'bg-stagespace-conduite/40 border-stagespace-conduite text-white',
  cueGo: 'bg-stagespace-conduite/55 border-stagespace-conduite text-white',
  stopAll: 'bg-stagespace-danger/65 border-stagespace-danger text-white',
  panic: 'bg-stagespace-danger/40 border-stagespace-danger text-white',
  pose: 'bg-stagespace-target/55 border-stagespace-target text-white',
  positions: 'bg-stagespace-target/55 border-stagespace-target text-white',
  throw: 'bg-stagespace-target/40 border-stagespace-target text-white',
  gesture: 'bg-stagespace-target/85 border-stagespace-target text-gray-950',
  park: 'bg-stagespace-objectControl/45 border-stagespace-objectControl text-white',
  unpark: 'bg-stagespace-objectControl/60 border-stagespace-objectControl text-white',
  solo: 'bg-stagespace-objectControl/65 border-stagespace-objectControl text-white',
  unsolo: 'bg-stagespace-objectControl/65 border-stagespace-objectControl text-white',
  attention: 'bg-stagespace-objectControl/50 border-stagespace-objectControl text-white',
  manualClear: 'bg-stagespace-objectControl/35 border-stagespace-objectControl text-white',
  modGraph: 'bg-stagespace-modulation/60 border-stagespace-modulation text-white',
  postGraph: 'bg-stagespace-modulation/50 border-stagespace-modulation text-white',
  chanMods: 'bg-stagespace-modulation/50 border-stagespace-modulation text-white',
  zones: 'bg-stagespace-modulation/50 border-stagespace-modulation text-white',
  osc: 'bg-stagespace-osc/60 border-stagespace-osc text-white',
  soundcheck: 'bg-stagespace-osc/85 border-stagespace-osc text-gray-950',
  view: 'bg-stagespace-osc/40 border-stagespace-osc text-white',
};


/// Survol du picker — teinte de la FAMILLE du clip, une opacité
/// uniforme par famille (la hiérarchie d'intensité ne se joue que
/// sur les clips posés). Consommé par ScoreClipPicker.
export const CLIP_HOVER: Record<string, string> = {
  slot: 'hover:bg-stagespace-slot/40',
  cue: 'hover:bg-stagespace-conduite/40',
  cueArm: 'hover:bg-stagespace-conduite/40',
  cueGo: 'hover:bg-stagespace-conduite/40',
  stopAll: 'hover:bg-stagespace-danger/40',
  panic: 'hover:bg-stagespace-danger/40',
  pose: 'hover:bg-stagespace-target/40',
  positions: 'hover:bg-stagespace-target/40',
  throw: 'hover:bg-stagespace-target/40',
  gesture: 'hover:bg-stagespace-target/40',
  park: 'hover:bg-stagespace-objectControl/40',
  unpark: 'hover:bg-stagespace-objectControl/40',
  solo: 'hover:bg-stagespace-objectControl/40',
  unsolo: 'hover:bg-stagespace-objectControl/40',
  attention: 'hover:bg-stagespace-objectControl/40',
  manualClear: 'hover:bg-stagespace-objectControl/40',
  modGraph: 'hover:bg-stagespace-modulation/40',
  postGraph: 'hover:bg-stagespace-modulation/40',
  chanMods: 'hover:bg-stagespace-modulation/40',
  zones: 'hover:bg-stagespace-modulation/40',
  osc: 'hover:bg-stagespace-osc/40',
  soundcheck: 'hover:bg-stagespace-osc/40',
  view: 'hover:bg-stagespace-osc/40',
};

/// Label affiché d'un clip — nom du slot/cue ou marqueur.
/// `⚠` = référence cassée (orphelin).
export function clipLabel(
  clip: ScoreClipDoc,
  moveSlots: MoveSlot[],
  cues: Cue[],
): string {
  switch (clip.ref.type) {
    case 'slot': {
      const sl = moveSlots.find((x) => x.id === (clip.ref as { slotId: string }).slotId);
      return sl ? sl.name : '⚠ missing slot';
    }
    case 'cue': {
      const cue = cues.find((x) => String(x.id) === String((clip.ref as { cueId: string }).cueId));
      return cue ? `CUE ${cue.cue_number != null ? `${cue.cue_number} ` : ''}${cue.name}` : '⚠ missing cue';
    }
    case 'stopAll': return 'STOP ALL';
    case 'panic': return 'PANIC';
    case 'positions': {
      const n = Object.keys(clip.ref.positions).length;
      return `POS ×${n}`;
    }
    case 'modGraph': return 'MOD graph';
    case 'postGraph': return 'POST graph';
    case 'chanMods': return `MODS ×${clip.ref.modulations.length}`;
    case 'zones': return `ZONES ×${clip.ref.zones.length}`;
    case 'gesture': return `◈ ${clip.ref.name.toUpperCase()}`;
    case 'throw': return 'THROW';
    case 'park': return 'PARK';
    case 'unpark': return 'UNPARK';
    case 'manualClear': return 'MANUAL OFF';
    case 'attention': return 'ATTENTION';
    case 'osc': return `→OSC ${clip.ref.addr}`;
    case 'soundcheck': return `♪ SOUNDCHECK ${clip.ref.action.toUpperCase()}`;
    case 'solo': return `◈ SOLO ${clip.ref.n}`;
    case 'unsolo': return '◈ UNSOLO';
    case 'view': return `▣ VIEW ${clip.ref.surface.toUpperCase()}`;
    case 'cueArm': {
      const cue = cues.find((x) => String(x.id) === String((clip.ref as { cueId: string }).cueId));
      return cue ? `⇥ ARM ${cue.cue_number != null ? `${cue.cue_number} ` : ''}${cue.name}` : '⇥ ARM ⚠ dead cue';
    }
    case 'cueGo': return '▶ CUE GO';
    case 'pose': {
      const r = clip.ref;
      if (r.mode === 'snap') return `◆ SNAP ${r.name}`;
      if (r.mode === 'morph') return `◆ MORPH ${r.fromPose ?? '?'}→${r.name}`;
      return `◆ GOTO ${r.name}`;
    }
  }
}

/// Repères de navigation du transport — les « edit points » des NLE :
/// starts de tous les clips + fins des clips à durée définie (un clip
/// ouvert n'a pas de fin — il court jusqu'au stop). Triés, dédupliqués.
export function eventBoundaries(clips: { startMs: number; durationMs?: number }[]): number[] {
  const set = new Set<number>();
  for (const c of clips) {
    set.add(c.startMs);
    if (c.durationMs != null) set.add(c.startMs + c.durationMs);
  }
  return [...set].sort((a, b) => a - b);
}

/// Saut à l'événement précédent/suivant — la borne STRICTEMENT avant/
/// après le curseur : après un saut le curseur est exactement sur une
/// borne, et un re-appui doit avancer au repère suivant, pas rester
/// cloué. `null` = aucune borne dans cette direction (no-op — les
/// extrêmes début/fin de partition restent aux boutons ⏮/⏭).
export function prevEventMs(boundaries: number[], ms: number): number | null {
  let best: number | null = null;
  for (const b of boundaries) {
    if (b >= ms) break;
    best = b;
  }
  return best;
}

export function nextEventMs(boundaries: number[], ms: number): number | null {
  for (const b of boundaries) {
    if (b > ms) return b;
  }
  return null;
}

/// Décision de follow du playhead — extraction pure de l'effet
/// ScoreTimeline (friction acte 14 : « la vue ne suit pas les seeks à
/// l'arrêt »). Deux régimes DISTINCTS :
///
/// - **en lecture** : le page-flip ne s'applique que si le toggle follow
///   est armé — la préférence est explicitement scopée « suivi du
///   playhead en lecture » (ScoreView) ;
/// - **à l'arrêt** : tout changement de curseur est une navigation
///   EXPLICITE (seek ruler, saut d'événement, stop→zéro, chase TC) —
///   un curseur sauté hors du champ sans réaction de la fenêtre se vit
///   comme « j'ai appuyé et rien ne s'est passé » : la vue re-ancre
///   toujours, indépendamment du toggle. La navigation manuelle de la
///   fenêtre (scroll) n'est jamais combattue — l'effet ne se déclenche
///   que sur changement de curseur, pas sur scroll.
///
/// Retourne le scrollLeft cible (curseur à ~20% du bord gauche, même
/// logique que le page-flip historique) ou null si le curseur est dans
/// le champ.
export function followScrollTarget(opts: {
  x: number;
  scrollLeft: number;
  clientWidth: number;
  playing: boolean;
  follow: boolean;
  margin?: number;
}): number | null {
  const { x, scrollLeft, clientWidth, playing, follow } = opts;
  if (playing && !follow) return null;
  const m = opts.margin ?? 60;
  if (x < scrollLeft + m || x > scrollLeft + clientWidth - m) {
    return Math.max(0, x - clientWidth * 0.2);
  }
  return null;
}
