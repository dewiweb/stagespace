/// Extraction de composants de cue (chantier CONSOLE — CO2) : copier des
/// parties d'une cue vers une autre cue ou comme entités autonomes.
/// Fonctions pures — la cuelist vit côté frontend, le merge cue→cue est
/// de la chirurgie de données sans aucun appel backend.
///
/// Les clés de sélection sont celles de la workbench (CueContents rowKey) :
/// `move:<id>` `zone:<id>` `mod:<id>` `pos:<obj>` `chan:<obj>` `macros`
/// `global_graph` `signal_graph`.
import type { Cue } from '../types/generated/Cue';
import type { MoveSnapshot } from '../types/generated/MoveSnapshot';
import type { MoveSlot } from '../store/slices/moveSlotsTypes';

/// Upsert par id dans une liste d'entités — l'extrait remplace la version
/// présente dans la cible (l'identité stable est la clé), s'ajoute sinon.
function upsertById<T extends { id: string }>(list: T[], item: T): T[] {
  const idx = list.findIndex((e) => e.id === item.id);
  if (idx < 0) return [...list, item];
  const next = [...list];
  next[idx] = item;
  return next;
}

/// Merge les composants sélectionnés de `source` dans `target` — retourne
/// une NOUVELLE cue cible (immutabilité store). Chirurgie de données :
/// la cible gagne les composants copiés, rien d'autre ne change. Les
/// champs catégoriels (macros/graphes) sont remplacés en bloc — une
/// extraction est une copie, pas un blend.
export function mergeCueComponents(
  source: Cue,
  target: Cue,
  keys: ReadonlySet<string>,
): Cue {
  const out: Cue = { ...target };
  for (const key of keys) {
    if (key.startsWith('move:')) {
      const id = key.slice(5);
      const snap = source.moves.find((m) => m.id === id);
      if (snap) out.moves = upsertById(out.moves, { ...snap });
    } else if (key.startsWith('zone:')) {
      const id = key.slice(5);
      const zone = (source.zones ?? []).find((z) => z.id === id);
      if (zone) out.zones = upsertById([...(out.zones ?? [])], { ...zone });
    } else if (key.startsWith('mod:')) {
      const id = key.slice(4);
      const mod = (source.channel_modulations ?? []).find((m) => m.id === id);
      if (mod) out.channel_modulations = upsertById([...(out.channel_modulations ?? [])], { ...mod });
    } else if (key.startsWith('pos:')) {
      const obj = Number(key.slice(4));
      const pos = source.manual_positions[obj];
      if (pos) out.manual_positions = { ...out.manual_positions, [obj]: [...pos] as [number, number, number] };
    } else if (key.startsWith('chan:')) {
      const obj = Number(key.slice(5));
      const chan = source.object_channels?.[obj];
      if (chan) {
        // None signifie « ne pas toucher » — la cible qui reçoit un canal
        // extrait gère désormais explicitement les canaux.
        out.object_channels = { ...(out.object_channels ?? {}), [obj]: { ...chan } };
      }
    } else if (key === 'macros') {
      if (source.macros) out.macros = { ...source.macros };
      if (source.spatial_macros) out.spatial_macros = { ...source.spatial_macros };
    } else if (key === 'global_graph') {
      if (source.global_graph) out.global_graph = source.global_graph;
    } else if (key === 'signal_graph') {
      if (source.signal_graph) out.signal_graph = source.signal_graph;
    }
  }
  return out;
}

/// MoveSnapshot → MoveSlot — l'extraction comme entité autonome : un move
/// figé dans une cue redevient un move de la library, éditable et jouable
/// hors de toute cue. Le graphe complet est copié tel quel ; les tracks
/// sont résolues en track_ids opérateur par l'appelant (le snapshot parle
/// osc_ids — l'espace stocké).
export function moveSnapshotToSlot(
  snap: MoveSnapshot,
  existingNames: string[],
): Omit<MoveSlot, 'oscIndex'> {
  // Nom unique — deux extractions du même move ne doivent pas se
  // confondre dans la library (suffixe console « /copy »).
  let name = snap.name || 'extracted';
  if (existingNames.includes(name)) {
    let i = 2;
    while (existingNames.includes(`${name}.${i}`)) i += 1;
    name = `${name}.${i}`;
  }
  const graph = snap.graph_json as { nodes?: unknown[]; edges?: unknown[] };
  const sigGraph = snap.signal_graph as { nodes?: unknown[]; edges?: unknown[] } | null;
  return {
    id: `ext-${snap.id || snap.name}-${Date.now().toString(36)}`,
    name,
    graphJson: Array.isArray(graph?.nodes) ? (graph as never) : null,
    signalGraph: sigGraph && Array.isArray(sigGraph.nodes) ? (sigGraph as never) : null,
    templateId: 'custom',
    trackIds: [...snap.osc_ids],
    movementId: null,
    isPreview: false,
    macros: {
      speed: snap.macros?.speed ?? 1,
      scale: snap.macros?.scale ?? 1,
      shift_x: snap.macros?.shift_x ?? 0,
      shift_y: snap.macros?.shift_y ?? 0,
      shift_z: snap.macros?.shift_z ?? 0,
      yaw: snap.macros?.yaw ?? 0,
      pitch: snap.macros?.pitch ?? 0,
      roll: snap.macros?.roll ?? 0,
    },
    fadeDuration: snap.fade_in > 0 ? snap.fade_in : 0.5,
    loopMode: snap.loop_mode === 'oneshot' ? 'oneshot' : 'loop',
    direction: snap.direction === 'backward' ? 'backward' : snap.direction === 'ping_pong' ? 'ping_pong' : 'forward',
    endMode: (snap.end_mode as never) ?? 'revert',
    anchorMode: (snap.anchor_mode as never) ?? 'origin',
    anchorTarget: snap.anchor_target ?? undefined,
    anchorPose: snap.anchor_pose ?? undefined,
    // Les champs omis (assignments, audioMods, fades de cycle…) sont
    // comblés par normalizeSlot à l'insertion — le cast est sain par
    // construction, pas un contournement.
  } as unknown as Omit<MoveSlot, 'oscIndex'>;
}
