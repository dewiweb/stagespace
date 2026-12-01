/// <reference types="vitest/globals" />
/// Extraction CO2 — merge cue→cue (chirurgie immutable) et conversion
/// MoveSnapshot → MoveSlot (moves figés → entités autonomes).
import { describe, expect, it } from 'vitest';
import { mergeCueComponents, moveSnapshotToSlot } from '../cueExtraction';
import type { Cue } from '../../types/generated/Cue';

function makeCue(over: Partial<Cue> = {}): Cue {
  return {
    id: 'c1', name: 'Source', description: '', graph: { nodes: [], edges: [] } as never,
    timestamp: 0, fade_duration: 1, track_indices: [], active_move_ids: [],
    per_track_depths: [], manual_positions: {}, moves: [], mode: 'Full',
    scope: {} as never, pre_wait: 0, ...over,
  } as Cue;
}

describe('mergeCueComponents', () => {
  it('zone extraite : upsert par id dans la cible, immutabilité préservée', () => {
    const zone = { id: 'z1', name: 'Z', shape: { shape: 'sphere', center: [0, 0, 0], radius: 1 }, falloff: 0.5, channels: {}, enabled: true, held: false } as never;
    const source = makeCue({ zones: [zone] });
    const existing = { ...zone, id: 'z0', name: 'old' } as never;
    const target = makeCue({ id: 'c2', zones: [existing] });

    const out = mergeCueComponents(source, target, new Set(['zone:z1']));
    expect(out.zones).toHaveLength(2);
    expect(out.zones!.map((z) => z.id).sort()).toEqual(['z0', 'z1']);
    // Immutabilité — la cible d'origine n'est pas mutée
    expect(target.zones).toHaveLength(1);
  });

  it('zone du même id : remplace la version cible (identité stable)', () => {
    const zSrc = { id: 'z1', name: 'new-version' } as never;
    const zTgt = { id: 'z1', name: 'old-version' } as never;
    const source = makeCue({ zones: [zSrc] });
    const target = makeCue({ id: 'c2', zones: [zTgt] });
    const out = mergeCueComponents(source, target, new Set(['zone:z1']));
    expect(out.zones).toHaveLength(1);
    expect(out.zones![0].name).toBe('new-version');
  });

  it('positions : merge par objet, les positions cible hors sélection survivent', () => {
    const source = makeCue({ manual_positions: { 0: [1, 0, 0], 1: [2, 0, 0] } });
    const target = makeCue({ id: 'c2', manual_positions: { 5: [9, 9, 9], 0: [7, 7, 7] } });
    const out = mergeCueComponents(source, target, new Set(['pos:0']));
    expect(out.manual_positions[0]).toEqual([1, 0, 0]);
    expect(out.manual_positions[5]).toEqual([9, 9, 9]);
    expect(out.manual_positions[1]).toBeUndefined();
  });

  it('clés non sélectionnées : rien ne traverse', () => {
    const source = makeCue({ zones: [{ id: 'z1' } as never] });
    const target = makeCue({ id: 'c2' });
    const out = mergeCueComponents(source, target, new Set());
    expect(out.zones).toBeUndefined();
    expect(out).not.toBe(target); // copie défensive quand même
  });
});

describe('moveSnapshotToSlot', () => {
  const snap = {
    id: 'mv-1', name: 'Orbit', graph_json: { nodes: [{ id: 'n1' }], edges: [] },
    osc_ids: [1, 2], track_indices: [0, 1], is_preview: false,
    duration: 6, loop_mode: 'oneshot', direction: 'ping_pong',
    fade_in: 1.5, fade_out: 2,
    macros: { speed: 2, scale: 1, shift_x: 0, shift_y: 0, shift_z: 0, yaw: 45, pitch: 0, roll: 0 },
  } as never;

  it('le snapshot redevient un slot autonome — graphe, tracks, macros', () => {
    const slot = moveSnapshotToSlot(snap, []);
    expect(slot.name).toBe('Orbit');
    expect(slot.graphJson?.nodes).toHaveLength(1);
    expect(slot.trackIds).toEqual([1, 2]);
    expect(slot.movementId).toBeNull(); // jamais lié à du runtime
    expect(slot.loopMode).toBe('oneshot');
    expect(slot.direction).toBe('ping_pong');
    expect(slot.macros.speed).toBe(2);
    expect(slot.macros.yaw).toBe(45);
  });

  it('nom dupliqué → suffixe unique (deux extractions ne se confondent pas)', () => {
    const slot = moveSnapshotToSlot(snap, ['Orbit']);
    expect(slot.name).toBe('Orbit.2');
  });
});
