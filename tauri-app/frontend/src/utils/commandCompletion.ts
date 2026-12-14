/// Moteur de complétion de la console à commandes (design note COMMAND
/// §6) — pur, tokenisé, contextuel : à chaque position du buffer il
/// propose entités, cibles vivantes (tracks patchées, cues, poses,
/// slots), verbes applicables ou arguments nommés. C'est l'anti-muscle-
/// memory : la command line devient découvrable sans manuel.

import { TRK_VERBS, GLOBAL_VERBS } from './commandParser';

export interface CompletionInput {
  patchedTracks: number[];
  cues: { position: number; name: string }[];
  poses: string[];
  slots: number[];
  zones: { position: number; name: string }[];
  mods: { position: number; name: string }[];
}

export interface CompletionItem {
  /// Texte inséré en remplacement du token partiel courant.
  insert: string;
  kind: 'entity' | 'verb' | 'target' | 'connector' | 'arg';
  /// Annotation d'affichage — nom de la cue pour une position, hint
  /// d'arité pour un verbe.
  detail?: string;
}

const ENTITIES = ['trk', 'cue', 'pose', 'slot', 'zone', 'mod'];
const MACRO_NAMES = ['speed', 'scale', 'shift_x', 'shift_y', 'shift_z', 'yaw', 'pitch', 'roll', 'radius_scale', 'height_offset'];
const SOUNDCHECK_SUBS = ['start', 'stop', 'next', 'prev'];

/// Un nom à espaces ou caractères spéciaux s'insère entre guillemets —
/// la grammaire les exige (tokenize).
const quoted = (name: string): string => (/[\s"+-]/.test(name) ? `"${name}"` : name);

const item = (insert: string, kind: CompletionItem['kind'], detail?: string): CompletionItem => ({ insert, kind, detail });

/// Tokenize laxiste — la complétion travaille sur un buffer en cours
/// de frappe : guillemets non fermés tolérés, pas d'erreur.
function looseTokens(input: string): string[] {
  return input.split(/\s+/).filter((t) => t.length > 0);
}

const NUMSOUP = /^[+-\dthru]+$/i;
const NUMERIC = /^\d+$/;

export function completeCommand(input: string, ctx: CompletionInput): CompletionItem[] {
  const endsWithSpace = /\s$/.test(input) || input.length === 0;
  const toks = looseTokens(input);
  const completed = endsWithSpace ? toks : toks.slice(0, -1);
  const partial = endsWithSpace ? '' : (toks[toks.length - 1] ?? '');
  const head = (completed[0] ?? '').toLowerCase();

  /// Filtre final — préfixe insensible à la casse sur le texte inséré.
  /// Un token partiel vide accepte tout.
  const finish = (candidates: CompletionItem[]): CompletionItem[] => {
    if (!partial) return candidates;
    const p = partial.toLowerCase().replace(/^"/, '');
    return candidates.filter((c) => c.insert.toLowerCase().replace(/^"/, '').startsWith(p));
  };

  // ── Position initiale — entités, verbes trk nus, verbes globaux ──
  if (completed.length === 0) {
    const out: CompletionItem[] = [
      ...ENTITIES.map((e) => item(e, 'entity')),
      ...Object.keys(TRK_VERBS).map((v) => item(v, 'verb', 'on selection')),
      ...Object.keys(GLOBAL_VERBS).map((v) => item(v, 'verb')),
    ];
    return finish(out);
  }

  // ── trk ─────────────────────────────────────────────────
  if (head === 'trk') {
    const rest = completed.slice(1);
    const rangeDone = rest.length > 0 && NUMSOUP.test(rest[rest.length - 1]) && rest.every((t) => NUMSOUP.test(t));
    const inArgs = rest.some((t) => !NUMSOUP.test(t) && t.toLowerCase() in TRK_VERBS);
    if (inArgs) return []; // zone arguments — pas de complétion v1
    if (rest.length === 0) {
      // Pas de range entamée — les tracks patchées, connecteurs ouverts
      return finish([
        ...ctx.patchedTracks.map((t) => item(String(t), 'target', 'track')),
        ...Object.keys(TRK_VERBS).map((v) => item(v, 'verb')),
      ]);
    }
    if (rangeDone) {
      return finish([
        ...Object.keys(TRK_VERBS).map((v) => item(v, 'verb')),
        item('+', 'connector', 'extend selection'),
      ]);
    }
    return finish(Object.keys(TRK_VERBS).map((v) => item(v, 'verb')));
  }

  // ── cue ─────────────────────────────────────────────────
  if (head === 'cue') {
    const rest = completed.slice(1);
    if (rest.length === 0) {
      return finish([
        ...ctx.cues.map((c) => item(String(c.position), 'target', c.name)),
        ...ctx.cues.map((c) => item(quoted(c.name), 'target', `cue ${c.position}`)),
        item('go', 'verb', 'fire armed/next'),
        item('next', 'verb'),
        item('prev', 'verb'),
      ]);
    }
    const t = rest[0];
    if (['go', 'next', 'prev'].includes(t.toLowerCase())) return [];
    // Cible consommée (numéro ou nom) — les verbes à cible
    return finish([
      item('arm', 'verb', 'arm without firing'),
      item('recall', 'verb', 'fire — kill + respawn'),
    ]);
  }

  // ── pose ────────────────────────────────────────────────
  if (head === 'pose') {
    const rest = completed.slice(1);
    if (rest.length === 0) {
      return finish([
        ...ctx.poses.map((p) => item(quoted(p), 'target', 'pose')),
        item('capture', 'verb', 'capture live positions'),
      ]);
    }
    if (rest[0].toLowerCase() === 'capture') return [];
    return finish(['snap', 'goto', 'morph', 'update', 'duplicate', 'delete'].map((v) => item(v, 'verb')));
  }

  // ── slot ────────────────────────────────────────────────
  if (head === 'slot') {
    const rest = completed.slice(1);
    if (rest.length === 0) {
      return finish(ctx.slots.map((s) => item(String(s), 'target', 'slot')));
    }
    if (NUMERIC.test(rest[0])) {
      return finish(['play', 'stop', 'solo'].map((v) => item(v, 'verb')));
    }
    return [];
  }


  // ── zone / mod — entités tenues (H2) ────────────────────
  if (head === 'zone' || head === 'mod') {
    const rest = completed.slice(1);
    const list = head === 'zone' ? ctx.zones : ctx.mods;
    if (rest.length === 0) {
      return finish([
        ...list.filter((z) => z.name).map((z) => item(quoted(z.name), 'target', `${head} ${z.position}`)),
        ...list.map((z) => item(String(z.position), 'target', z.name || 'unnamed')),
      ]);
    }
    return finish(['release', 'delete'].map((v) => item(v, 'verb')));
  }

  // ── clear — le doublon est la seule suite sensée ────────
  if (head === 'clear') {
    const rest = completed.slice(1);
    if (rest.length === 0) return finish([item('clear', 'arg', 'whole programmer — doubled verb')]);
    return [];
  }

  // ── Verbes à arguments nommés ───────────────────────────
  if (head === 'macro') {
    const rest = completed.slice(1);
    if (rest.length === 0) return finish(MACRO_NAMES.map((m) => item(m, 'arg', 'macro')));
    return [];
  }
  if (head === 'soundcheck') {
    const rest = completed.slice(1);
    if (rest.length === 0) return finish(SOUNDCHECK_SUBS.map((s) => item(s, 'arg')));
    return [];
  }

  return [];
}

/// Insertion d'une complétion — le token partiel avant le curseur est
/// remplacé par insert + espace (les connecteurs espacés parsent —
/// `trk 1 + 3` est valide, l'espace final ne nuit jamais). Le début
/// du token est le dernier espace ou guillemet avant le curseur.
export function applyCompletion(buffer: string, cursor: number, insert: string): { text: string; cursor: number } {
  const before = buffer.slice(0, cursor);
  const after = buffer.slice(cursor);
  let start = before.length;
  while (start > 0 && !/[\s"]/.test(before[start - 1])) start--;
  const replaced = `${insert} `;
  const text = before.slice(0, start) + replaced + after.replace(/^\s+/, '');
  return { text, cursor: start + replaced.length };
}
