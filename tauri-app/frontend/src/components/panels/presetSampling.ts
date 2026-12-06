import { safeInvoke as invoke } from '../../utils/tauri';
import { prepareGraphForSave } from '../nodeParamSchema';
import type { ShapePreset } from '../../utils/shapePresets';

/// Sampling offline partagé des presets (A-TRAJ/A-PERC) — le backend
/// compile+sample+jette, rien ne joue. Cache module-level : le graphe
/// d'un preset ne change jamais. Consommé par le sparkline ET les meters
/// — une seule passe backend par preset.
export type PresetPaths = Array<{ track_index: number; points: Array<[number, number, number, number]> }>;

const cache = new Map<string, Promise<PresetPaths>>();

export function samplePreset(preset: ShapePreset): Promise<PresetPaths> {
  let p = cache.get(preset.id);
  if (!p) {
    const { nodes, edges } = preset.build(2);
    const graphData = prepareGraphForSave(nodes, edges);
    const durationNode = nodes.find((n) => (n as { data?: { type?: string } }).data?.type === 'Duration');
    const duration = Number((durationNode as { data?: { params?: { duration?: number } } } | undefined)?.data?.params?.duration ?? 4.0);
    p = invoke<PresetPaths>('sample_compiled_trajectories', {
      graphJson: graphData,
      trackIndices: [0, 1],
      nSamples: 48,
      duration,
    }).catch((e) => {
      // Un échec ne doit pas empoisonner le cache — retry à la prochaine
      // ouverture (backend pas prêt, bridge en compile…).
      cache.delete(preset.id);
      throw e;
    });
    cache.set(preset.id, p);
  }
  return p;
}
