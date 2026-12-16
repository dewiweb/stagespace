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
/// `excludeIds` (clip en cours de drag) ne sont jamais absorbés dans
/// un cluster ni cibles de fusion — la chip qui détient la capture du
/// pointeur ne doit pas être démontée en cours de geste.
export function layoutInstants(
  items: { id: string; x: number; textW: number }[],
  opts: { excludeIds?: string[] } = {},
): InstantLayoutEntry[] {
  const PAD = 10;    // padding horizontal de la chip (barre + marges)
  const GAP = 2;     // espace minimal entre chips d'une même rangée
  const ROWS = 2;
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const excluded = new Set(opts.excludeIds ?? []);
  type Placed = InstantLayoutEntry & { w: number; excluded: boolean };
  const entries: Placed[] = [];
  const rowEnd = new Array(ROWS).fill(-Infinity) as number[];
  const chipW = (textW: number) => textW + PAD;

  for (const it of sorted) {
    const w = chipW(it.textW);
    const row = rowEnd.findIndex((end) => it.x >= end);
    if (row >= 0 || excluded.has(it.id)) {
      // Rangée libre — ou clip draggé, placé quoiqu'il arrive (rangée 0
      // en dernier recours : le chevauchement transitoire d'un drag est
      // préférable à la perte de capture du pointeur).
      const r = row >= 0 ? row : 0;
      entries.push({ kind: 'single', id: it.id, x: it.x, row: r, maxW: Infinity, w, excluded: excluded.has(it.id) });
      rowEnd[r] = Math.max(rowEnd[r], it.x + w + GAP);
      continue;
    }
    // Débordement de capacité — fusion dans l'entry chevauchée la plus
    // récemment placée (la plus proche en pratique), jamais une exclue.
    const target = [...entries].reverse().find((e) => !e.excluded && e.x + e.w > it.x);
    if (!target) {
      entries.push({ kind: 'single', id: it.id, x: it.x, row: 0, maxW: Infinity, w, excluded: false });
      continue;
    }
    if (target.kind === 'single') {
      const cl: Placed = { kind: 'cluster', ids: [target.id, it.id], x: target.x, row: target.row, maxW: Infinity, w: target.w, excluded: false };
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
    .map(({ w: _w, excluded: _ex, ...e }) => e as InstantLayoutEntry);
}


import type { ScoreClipDoc } from '../../store/useScoreStore';
import type { MoveSlot } from '../../store/slices/moveSlotsTypes';
import type { Cue } from '../../types/generated/Cue';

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
/// (design : docs/color-harmonization.md). Famille = teinte, intensité
/// = sous-type. Les 24 types ne peuvent pas avoir 24 hues lisibles :
///   conduite  (amber)   — transitions de show : cue/cueArm/cueGo
///   danger    (red)     — stopAll/panic
///   placement (teal)    — placer dans l'espace : pose/positions/throw/gesture
///   objectCtl (fuchsia) — contrôle doux des objets : park/solo/attention…
///   graphs    (indigo)  — pipelines de traitement, zones incluses
///   system    (cyan)    — utilitaires : osc/soundcheck/view
///   slot      (purple)  — le contenu (moves)
/// Les projections de lanes (blast/spans) reprennent la teinte de la
/// famille du clip parent — cf. ScoreTimeline.
export const CLIP_COLORS: Record<string, string> = {
  slot: 'bg-purple-600/80 border-purple-400 text-white',
  cue: 'bg-amber-600/80 border-amber-400 text-gray-950',
  cueArm: 'bg-amber-800/80 border-amber-500 text-white',
  cueGo: 'bg-amber-700/80 border-amber-400 text-white',
  stopAll: 'bg-red-700/80 border-red-500 text-white',
  panic: 'bg-red-900/80 border-red-400 text-white',
  pose: 'bg-teal-700/80 border-teal-400 text-white',
  positions: 'bg-teal-700/80 border-teal-400 text-white',
  throw: 'bg-teal-800/80 border-teal-500 text-white',
  gesture: 'bg-teal-500/80 border-teal-300 text-gray-950',
  park: 'bg-pink-800/80 border-pink-500 text-white',
  unpark: 'bg-fuchsia-700/80 border-fuchsia-400 text-white',
  solo: 'bg-fuchsia-600/80 border-fuchsia-400 text-white',
  unsolo: 'bg-fuchsia-600/80 border-fuchsia-400 text-white',
  attention: 'bg-pink-700/80 border-pink-400 text-white',
  manualClear: 'bg-pink-900/80 border-pink-500 text-white',
  modGraph: 'bg-indigo-700/80 border-indigo-400 text-white',
  postGraph: 'bg-indigo-600/80 border-indigo-300 text-white',
  chanMods: 'bg-indigo-600/80 border-indigo-300 text-white',
  zones: 'bg-indigo-600/80 border-indigo-300 text-white',
  osc: 'bg-cyan-700/80 border-cyan-400 text-white',
  soundcheck: 'bg-cyan-500/80 border-cyan-300 text-gray-950',
  view: 'bg-cyan-900/80 border-cyan-500 text-white',
};


/// Survol du picker — teinte de la FAMILLE du clip (miroir de
/// CLIP_COLORS : re-teinter une famille = éditer les deux maps
/// côte à côte). Consommé par ScoreClipPicker.
export const CLIP_HOVER: Record<string, string> = {
  slot: 'hover:bg-purple-700/40',
  cue: 'hover:bg-amber-700/40',
  cueArm: 'hover:bg-amber-700/40',
  cueGo: 'hover:bg-amber-700/40',
  stopAll: 'hover:bg-red-800/40',
  panic: 'hover:bg-red-900/40',
  pose: 'hover:bg-teal-700/40',
  positions: 'hover:bg-teal-700/40',
  throw: 'hover:bg-teal-800/40',
  gesture: 'hover:bg-teal-700/40',
  park: 'hover:bg-pink-700/40',
  unpark: 'hover:bg-pink-700/40',
  solo: 'hover:bg-fuchsia-700/40',
  unsolo: 'hover:bg-fuchsia-700/40',
  attention: 'hover:bg-pink-600/40',
  manualClear: 'hover:bg-pink-700/40',
  modGraph: 'hover:bg-indigo-700/40',
  postGraph: 'hover:bg-indigo-700/40',
  chanMods: 'hover:bg-indigo-700/40',
  zones: 'hover:bg-indigo-700/40',
  osc: 'hover:bg-cyan-700/40',
  soundcheck: 'hover:bg-cyan-700/40',
  view: 'hover:bg-cyan-700/40',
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
