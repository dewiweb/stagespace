/// <reference types="vitest/globals" />
/// UX-016 — réordonnement des cues par insertion (drag conduite) :
/// moveCueToIndex déplace par position, préserve currentCueIndex par id
/// (l'index suit la cue courante, pas l'inverse), persiste.
import { describe, it, expect, beforeEach } from 'vitest';
import { useCuelistStore } from '../useCuelistStore';

const cue = (id: string) => ({
  id,
  schema_version: null,
  name: id.toUpperCase(),
  description: '',
  graph: null,
  timestamp: 0,
  macros: null,
  track_indices: [],
  fade_duration: 2,
  cue_number: null,
  global_graph: null,
  signal_graph: null,
  active_move_ids: [],
  per_track_depths: [],
  manual_positions: {},
  spatial_macros: null,
  object_channels: null,
  channel_modulations: null,
  osc_mappings: null,
  zones: null,
  mode: 'Full' as const,
  scope: { moves: true, channels: true, positions: true, zones: true, global_graph: true, signal_graph: true, macros: true, osc_mappings: true },
  pre_wait: null,
  follow: null,
  timecode: null,
  moves: [],
});

const setup = () => {
  useCuelistStore.setState({
    cues: [cue('a'), cue('b'), cue('c'), cue('d')],
    currentCueIndex: -1,
  });
};
const ids = () => useCuelistStore.getState().cues.map((c) => c.id);

beforeEach(() => {
  localStorage.clear();
  setup();
});

describe('moveCueToIndex — UX-016', () => {
  it('déplace vers un index plus grand (insertion, pas swap)', () => {
    useCuelistStore.getState().moveCueToIndex('a', 2);
    expect(ids()).toEqual(['b', 'c', 'a', 'd']);
  });

  it('déplace vers un index plus petit', () => {
    useCuelistStore.getState().moveCueToIndex('d', 0);
    expect(ids()).toEqual(['d', 'a', 'b', 'c']);
  });

  it('même index = no-op', () => {
    useCuelistStore.getState().moveCueToIndex('b', 1);
    expect(ids()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('id inconnu = no-op', () => {
    useCuelistStore.getState().moveCueToIndex('zzz', 0);
    expect(ids()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('index hors bornes clampé', () => {
    useCuelistStore.getState().moveCueToIndex('a', 99);
    expect(ids()).toEqual(['b', 'c', 'd', 'a']);
  });

  it('currentCueIndex suit la cue courante par id (déplacement de la courante)', () => {
    useCuelistStore.setState({ currentCueIndex: 0 }); // 'a' courante
    useCuelistStore.getState().moveCueToIndex('a', 2);
    expect(useCuelistStore.getState().currentCueIndex).toBe(2);
  });

  it('currentCueIndex suit la cue courante par id (déplacement d\'une autre)', () => {
    useCuelistStore.setState({ currentCueIndex: 2 }); // 'c' courante
    useCuelistStore.getState().moveCueToIndex('a', 3);
    expect(useCuelistStore.getState().currentCueIndex).toBe(1);
  });

  it('persiste le nouvel ordre', () => {
    useCuelistStore.getState().moveCueToIndex('d', 0);
    const stored = JSON.parse(localStorage.getItem('stagespace-cuelist')!);
    expect(stored.map((c: { id: string }) => c.id)).toEqual(['d', 'a', 'b', 'c']);
  });
});
