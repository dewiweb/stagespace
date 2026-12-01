/// CO5 — update de cue : la maintenance des cues existantes, distincte
/// du store qui crée. Pour chaque catégorie scopée, le contenu de la cue
/// est REMPLACÉ par l'état courant capturé — rafraîchissement et ajout
/// confondus (les entités nouvelles entrent, les absentes sortent — la
/// cue reflète l'état, point ; sémantique D4, pas de diff interactif).
/// Ce qui n'est pas scopé n'est pas touché.
///
/// Purement frontend — la cuelist vit ici, la capture arrive complète
/// du backend (release=false : maintenir une cue ne relâche pas le
/// programmer). Fonctions pures, testées sans IPC.
import type { Cue } from '../types/generated/Cue';
import type { CueScope } from '../types/generated/CueScope';

export const FULL_SCOPE: CueScope = {
  moves: true, channels: true, positions: true, zones: true,
  global_graph: true, signal_graph: true, macros: true, osc_mappings: true,
};

/// Merge une capture dans une cue existante, catégorie par catégorie.
/// Immuable — retourne une nouvelle cue. Seules les catégories scopées
/// sont remplacées ; l'identité de la cue cible (id, nom, n°, fade,
/// mode, timing) est intégralement préservée — l'update rafraîchit du
/// CONTENU, jamais de la métadonnée opérateur.
export function mergeCaptureIntoCue(target: Cue, captured: Cue, scope: CueScope): Cue {
  const next: Cue = { ...target };
  if (scope.moves) {
    next.moves = captured.moves;
    next.active_move_ids = captured.active_move_ids;
  }
  if (scope.channels) {
    next.object_channels = captured.object_channels;
    next.channel_modulations = captured.channel_modulations;
  }
  if (scope.positions) {
    next.manual_positions = captured.manual_positions;
    next.per_track_depths = captured.per_track_depths;
  }
  if (scope.zones) next.zones = captured.zones;
  if (scope.global_graph) next.global_graph = captured.global_graph;
  if (scope.signal_graph) next.signal_graph = captured.signal_graph;
  if (scope.macros) {
    next.macros = captured.macros;
    next.spatial_macros = captured.spatial_macros;
  }
  if (scope.osc_mappings) next.osc_mappings = captured.osc_mappings;
  return next;
}

/// Les catégories effectivement rafraîchies — pour le toast de retour
/// (« Cue 5 updated — positions, zones »). Lisible opérateur, pas de
/// surprise silencieuse.
export function scopeSummary(scope: CueScope): string {
  return (Object.keys(FULL_SCOPE) as (keyof CueScope)[])
    .filter((k) => scope[k])
    .join(', ');
}
