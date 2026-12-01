import { describe, it, expect } from 'vitest';
import { mergeCaptureIntoCue, scopeSummary, FULL_SCOPE } from '../cueUpdate';
import type { Cue } from '../../types/generated/Cue';

const base: Cue = {
  id: 'c1', name: 'Cue 1', description: '', timestamp: 1,
  graph: { nodes: [], edges: [] },
  macros: null, spatial_macros: null, track_indices: [], fade_duration: 1,
  active_move_ids: [], per_track_depths: [], manual_positions: {},
  moves: [], mode: 'Full', scope: FULL_SCOPE, pre_wait: 0,
} as unknown as Cue;

const captured: Cue = {
  ...base,
  id: 'capture', name: 'capture',
  moves: [{ id: 'm1' } as never],
  active_move_ids: ['m1'],
  manual_positions: { 0: [1, 2, 3] },
  per_track_depths: [0.5],
  zones: [{ id: 'z1' } as never],
  macros: { speed: 2 } as never,
} as unknown as Cue;

const scopedOnly = (keys: (keyof typeof FULL_SCOPE)[]) => {
  const s = { ...FULL_SCOPE };
  for (const k of Object.keys(s) as (keyof typeof FULL_SCOPE)[]) s[k] = false;
  for (const k of keys) s[k] = true;
  return s;
};

describe('mergeCaptureIntoCue — update par scope (D4)', () => {
  it('remplace les catégories scopées, préserve les autres', () => {
    const target = { ...base, zones: [{ id: 'old-z' } as never] };
    const out = mergeCaptureIntoCue(target, captured, scopedOnly(['positions', 'zones']));
    expect(out.manual_positions).toEqual({ 0: [1, 2, 3] });
    expect(out.per_track_depths).toEqual([0.5]);
    expect(out.zones).toEqual([{ id: 'z1' }]);
    expect(out.moves).toEqual([]);
    expect(out.macros).toBeNull();
  });

  it('update complète remplace toutes les catégories', () => {
    const out = mergeCaptureIntoCue(base, captured, FULL_SCOPE);
    expect(out.moves).toHaveLength(1);
    expect(out.zones).toHaveLength(1);
    expect(out.manual_positions).toEqual({ 0: [1, 2, 3] });
    expect(out.macros).toEqual({ speed: 2 });
  });

  it("l'identité de la cue cible est intégralement préservée", () => {
    const out = mergeCaptureIntoCue(base, captured, FULL_SCOPE);
    expect(out.id).toBe('c1');
    expect(out.name).toBe('Cue 1');
    expect(out.fade_duration).toBe(1);
    expect(out.mode).toBe('Full');
  });

  it('ne mute ni la cible ni la capture', () => {
    const target = { ...base };
    mergeCaptureIntoCue(target, captured, FULL_SCOPE);
    expect(target.moves).toEqual([]);
  });
});

describe('scopeSummary', () => {
  it('liste les catégories rafraîchies', () => {
    expect(scopeSummary(scopedOnly(['positions', 'zones']))).toBe('positions, zones');
    expect(scopeSummary(FULL_SCOPE).split(', ')).toHaveLength(8);
  });
});
