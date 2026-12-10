/// <reference types="vitest/globals" />
/// U1 — estampillage du slot d'origine dans les snapshots au moment du
/// store : seul le frontend détient le lien slot↔move (slot.movementId),
/// et au store l'id du snapshot EST l'id runtime du move. C'est cette
/// identité qui rendra le rebind exact au recall (passe 0).
import { describe, it, expect, beforeEach } from 'vitest';
import { useCuelistStore } from '../useCuelistStore';
import { useGraphStore, resetStore, makeSlot, setInvokeResponse } from './testHelpers';

const backendCue = (moves: Array<Record<string, unknown>>) => ({
  id: 'cue-new',
  schema_version: null,
  name: 'Cue',
  description: '',
  graph: null,
  timestamp: 0,
  macros: null,
  track_indices: [],
  fade_duration: 0,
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
  mode: 'Full',
  scope: null,
  pre_wait: null,
  follow: null,
  moves,
});

beforeEach(() => {
  resetStore();
  useCuelistStore.setState({ cues: [], currentCueIndex: -1 } as any);
});

describe('storeCue — estampillage slot_id (U1)', () => {
  it('stamps each snapshotted move with the slot driving it at store time', async () => {
    useGraphStore.setState({
      moveSlots: [
        makeSlot({ id: 'slot-a', name: 'Orbit — prose name', movementId: 'mv-live-1' }),
        makeSlot({ id: 'slot-b', name: 'Loom — autre prose', movementId: 'mv-live-2' }),
      ],
    } as any);
    setInvokeResponse('store_cue', backendCue([
      { id: 'mv-live-1', name: 'Orbit' },
      { id: 'mv-live-2', name: 'Loom' },
    ]));

    const cue = await useCuelistStore.getState().storeCue({ name: 'Cue' } as never);

    expect(cue.moves[0].slot_id).toBe('slot-a');
    expect(cue.moves[1].slot_id).toBe('slot-b');
    // Le stamping survit à la persistance — la cuelist en mémoire le porte.
    const stored = useCuelistStore.getState().cues.find((c) => c.id === 'cue-new');
    expect(stored?.moves[0].slot_id).toBe('slot-a');
  });

  it('leaves busked moves (no driving slot) unstamped', async () => {
    useGraphStore.setState({ moveSlots: [] } as any);
    setInvokeResponse('store_cue', backendCue([{ id: 'mv-busked', name: 'Busked' }]));

    const cue = await useCuelistStore.getState().storeCue({ name: 'Cue' } as never);

    expect(cue.moves[0].slot_id ?? null).toBeNull();
  });
});
