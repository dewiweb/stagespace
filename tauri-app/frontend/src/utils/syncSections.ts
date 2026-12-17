/// Sync section-aware (tranche B — docs/design/sync-section-aware.md) —
/// module pur de classification et de diff par section.
///
/// L'enveloppe show est monolithique mais la disruption à l'apply ne
/// l'est pas : certaines sections s'appliquent sans danger en cours de
/// jeu (donnée passive, ou même chemin que l'édition live opérateur),
/// d'autres non (rebind de sockets, arrangement poly-temporel). Ce
/// module décide — l'orchestration vit dans persistenceSlice/pull.
///
/// Une section LOGIQUE groupe parfois plusieurs clés d'enveloppe (les
/// slots voyagent avec leur setlist) — le diff raisonne en sections,
/// la sérialisation en clés.

import { canonValue } from './showSyncState';

/// Les sections logiques de l'enveloppe, mappées sur leurs clés.
/// Ajouter une clé d'enveloppe sans la ranger ici = elle ne convergera
/// jamais en cours de jeu — le test de cohérence force la décision.
export const SECTION_KEYS: Record<string, readonly string[]> = {
  cues: ['cues'],
  slots: ['slots', 'setlistOrder', 'currentSetlistIndex', 'editingSlotId'],
  editor: ['nodes', 'edges'],
  score: ['score'],
  poses: ['poses'],
  macros: ['macros'],
  referenceVenue: ['referenceVenue'],
  oscMappings: ['oscMappings'],
  globalGraph: ['globalGraph'],
  signalGraph: ['signalGraph'],
  spatialFx: ['spatialFx'],
  osc: ['osc'],
  tracks: ['tracks'],
} as const;

export type SectionId = keyof typeof SECTION_KEYS;

export const ALL_SECTIONS: readonly SectionId[] = Object.keys(SECTION_KEYS) as SectionId[];

/// Sections applicables en cours de jeu — le cœur de l'arrêté :
/// - cues/poses : donnée passive tant qu'on ne les tire pas ;
/// - slots : les moves en cours portent leur copie de graphe — seuls
///   les tirages futurs voient la nouvelle définition (comme une
///   édition live) ; l'index setlist est un état d'affichage ;
/// - editor : état d'éditeur purement frontend, zéro impact playback ;
/// - score : le backend est déjà convergent (le client éditeur a
///   hot-swappé à l'édition) — l'apply n'est qu'un setScoreDoc de vue.
/// Tout le reste est différé au silence : macros/graphes/spatialFx ne
/// sont pas dangereux en soi (chemins live) mais leur apply wholesale
/// n'est pas encore éprouvé en jeu — tranche 2 ; osc rebind des
/// sockets ; tracks rebinde le mapping (auto-gaté backend, mais la
/// promotion demande une validation dédiée).
export const LIVE_SAFE_SECTIONS: ReadonlySet<SectionId> = new Set<SectionId>([
  'cues',
  'slots',
  'editor',
  'score',
  'poses',
]);

/// Sérialisation canonique d'une valeur de section — même pipeline que
/// l'enveloppe complète (clés triées, volatils exclus, ids de
/// matérialisation renumérotés). `undefined` est normalisé : une clé
/// absente d'un côté doit différer proprement de l'autre, jamais casser
/// la comparaison.
function canonSection(value: unknown): string {
  return canonValue(value) ?? '<absent>';
}

/// Sections dont le contenu diffère entre deux enveloppes — la
/// comparaison est canonique : deux contenus sémantiquement identiques
/// (ids de matérialisation régénérés, ordre de clés) ne diffèrent pas.
export function diffSections(
  local: Record<string, unknown>,
  remote: Record<string, unknown>,
): Set<SectionId> {
  const out = new Set<SectionId>();
  for (const section of ALL_SECTIONS) {
    for (const key of SECTION_KEYS[section]) {
      if (canonSection(local[key]) !== canonSection(remote[key])) {
        out.add(section);
        break;
      }
    }
  }
  return out;
}

/// Partitionne les sections changées selon l'état du transport :
/// en jeu, les live-safe s'appliquent et le reste est différé ; à
/// l'idle tout s'applique (le différé converge au retour du silence).
export function partitionSections(
  changed: ReadonlySet<SectionId>,
  playing: boolean,
): { applyNow: Set<SectionId>; defer: Set<SectionId> } {
  const applyNow = new Set<SectionId>();
  const defer = new Set<SectionId>();
  for (const s of changed) {
    if (!playing || LIVE_SAFE_SECTIONS.has(s)) applyNow.add(s);
    else defer.add(s);
  }
  return { applyNow, defer };
}

/// Clés d'enveloppe couvertes par un ensemble de sections — sert à
/// l'omission de push : une section différée est stale par construction,
/// elle ne doit pas repartir dans nos enveloppes sortantes.
export function keysOfSections(sections: ReadonlySet<SectionId>): string[] {
  const out: string[] = [];
  for (const s of sections) out.push(...SECTION_KEYS[s]);
  return out;
}
