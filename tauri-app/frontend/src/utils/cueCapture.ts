/// Capture et update de cues — extraction du plumbing de CuelistPanel
/// (chantier COMMAND) : la construction de la requête de capture lit
/// les stores directement (getState — pas des hooks, ce module n'est
/// pas un composant). Le panneau et la console à commandes partagent
/// le même chemin — zéro duplication de la logique CO5.
import { safeInvoke } from './tauri';
import { useGraphStore } from '../store/useGraphStore';
import { useGlobalGraphStore } from '../store/useGlobalGraphStore';
import { useSignalGraphStore } from '../store/useSignalGraphStore';
import { useCuelistStore, type CueData } from '../store/useCuelistStore';
import { mergeCaptureIntoCue, scopeSummary, FULL_SCOPE } from './cueUpdate';
import type { Cue } from '../types/generated/Cue';
import type { CueScope } from '../types/generated/CueScope';

export interface CaptureRequestOpts {
  name: string;
  fade: number;
  captureScoped: boolean;
  heldOnly: boolean;
  scope: CueScope;
  release: boolean;
}

/// La requête store_cue complète, construite depuis l'état vivant —
/// graphe courant, macros, positions manuelles, graphes global/signal,
/// moves actifs. Le graphe signal sans SignalOut ne compile pas :
/// stocker null plutôt qu'une cue irrévocable.
export function buildCaptureRequest(opts: CaptureRequestOpts) {
  const gs = useGraphStore.getState();
  const global = useGlobalGraphStore.getState();
  const signal = useSignalGraphStore.getState();
  const slot = gs.moveSlots.find((s) => s.id === gs.editingSlotId);
  const hasSignalOut = signal.global.nodes.some(
    (n) => (n.data as { type?: string }).type === 'SignalOut',
  );
  const manualPosMap: Record<number, [number, number, number]> = {};
  Object.entries(gs.manualPositions).forEach(([k, v]) => {
    manualPosMap[Number(k)] = v as [number, number, number];
  });
  return {
    name: opts.name,
    description: '',
    graph: { nodes: gs.nodes, edges: gs.edges },
    macros: {
      speed: gs.macros.speed,
      scale: gs.macros.scale,
      shift_x: gs.macros.shiftX,
      shift_y: gs.macros.shiftY,
      shift_z: gs.macros.shiftZ,
      yaw: gs.macros.yaw,
      pitch: gs.macros.pitch,
      roll: gs.macros.roll,
    },
    spatial_macros: {
      radius_scale: gs.macros.radius_scale ?? 1.0,
      height_offset: gs.macros.height_offset ?? 0.0,
    },
    track_indices: slot?.trackIds ?? [],
    fade_duration: opts.fade,
    cue_number: null,
    global_graph: { nodes: global.nodes, edges: global.edges },
    signal_graph: hasSignalOut ? { nodes: signal.global.nodes, edges: signal.global.edges } : null,
    active_move_ids: gs.movements.map((m) => m.id),
    per_track_depths: [],
    manual_positions: manualPosMap,
    mode: 'Full' as const,
    scope: opts.scope,
    pre_wait: 0,
    follow: null,
    timecode: null,
    capture_scoped: opts.captureScoped,
    held_only: opts.heldOnly,
    release: opts.release,
  };
}

/// Store console — capture le programmer seul (held_only) puis le
/// relâche (release: true) : la protection devient l'affaire de la cue.
/// Retourne un message d'écho ou lève une erreur.
export async function storeProgrammerCapture(name: string, fade = 0.5): Promise<string> {
  const request = buildCaptureRequest({
    name,
    fade,
    captureScoped: false,
    heldOnly: true,
    scope: { ...FULL_SCOPE },
    release: true,
  });
  await useCuelistStore.getState().storeCue(request as never);
  return `stored '${name}' — programmer captured and released`;
}

/// Update console — capture l'état SANS relâcher le programmer
/// (maintenir une cue n'est pas ranger), merge les catégories scopées
/// dans la cue armée ou courante. Le panneau passe ses flags cochés,
/// la command line FULL_SCOPE. Retourne un message d'écho.
export async function updateArmedOrCurrentCue(scope: CueScope = { ...FULL_SCOPE }): Promise<string> {
  const s = useCuelistStore.getState();
  const target = s.cues.find((c) => c.id === s.armedCueId) ?? s.cues[s.currentCueIndex];
  if (!target) throw new Error('no cue to update — arm or select one first');
  const gs = useGraphStore.getState();
  const manualPosMap: Record<number, [number, number, number]> = {};
  Object.entries(gs.manualPositions).forEach(([k, v]) => {
    manualPosMap[Number(k)] = v as [number, number, number];
  });
  const slot = gs.moveSlots.find((sl) => sl.id === gs.editingSlotId);
  // store_cue est en réalité capture_state — il retourne le snapshot
  // sans le persister (la cuelist vit au frontend) : on récolte les
  // catégories, on jette l'enveloppe.
  const captured = await safeInvoke<Cue>('store_cue', {
    request: {
      name: target.name,
      description: '',
      graph: { nodes: gs.nodes, edges: gs.edges },
      macros: null,
      spatial_macros: null,
      track_indices: slot?.trackIds ?? [],
      fade_duration: target.fade_duration,
      cue_number: null,
      global_graph: null,
      signal_graph: null,
      active_move_ids: gs.movements.map((m) => m.id),
      per_track_depths: [],
      manual_positions: manualPosMap,
      mode: 'Full',
      scope: FULL_SCOPE,
      pre_wait: 0,
      follow: null,
      timecode: null,
      capture_scoped: false,
      held_only: false,
      release: false,
    },
  });
  const merged = mergeCaptureIntoCue(target as unknown as Cue, captured, scope);
  s.updateCue(merged as unknown as CueData);
  return `'${target.name}' updated — ${scopeSummary(scope)}`;
}
