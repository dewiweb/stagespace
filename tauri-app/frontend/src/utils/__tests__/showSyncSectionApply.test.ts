/// <reference types="vitest/globals" />
///
/// Tranche B — le pull devient section-aware (docs/design/sync-section-aware.md).
/// En cours de jeu, les sections live-safe convergent immédiatement
/// (cues capturées, prises write-through, slots retravaillés) ; les
/// sections idle-only sont différées au silence — et omises des pushes
/// tant qu'elles le sont (stales par construction).
import { describe, it, expect, beforeEach } from 'vitest';
import {
  useGraphStore,
  clearInvokeCalls,
  getInvokeCalls,
  resetStore,
  setInvokeResponse,
} from '../../store/__tests__/testHelpers';
import { useCuelistStore } from '../../store/useCuelistStore';
import { useScoreStore } from '../../store/useScoreStore';

const CUES_REMOTE = [
  { id: 'q1', cue_number: 1, name: 'Ouverture', fade_time: 2, snapshot: [], created_at: 0 },
  { id: 'q2', cue_number: 2, name: 'capture live', fade_time: 2, snapshot: [], created_at: 0 },
];

function snapWith(overrides: Record<string, unknown> = {}) {
  return {
    format: 'stagespace-show',
    version: 2,
    nodes: [],
    edges: [],
    cues: CUES_REMOTE,
    score: { clips: [], laneStates: {}, durationMs: 90000 },
    slots: [],
    osc: { oscAddress: '10.0.0.99', oscPort: 9001, oscProfile: 'holophonix', oscInPort: 8009 },
    ...overrides,
  };
}

const PLAYING = [{ id: 'mv-live', is_playing: true }];

beforeEach(() => {
  resetStore();
  useCuelistStore.setState({ cues: [], currentCueIndex: -1 });
  useScoreStore.getState().clearScore();
  clearInvokeCalls();
});

describe('pull section-aware — en cours de jeu', () => {
  it('les cues du pair convergent immédiatement, sans arrêter la musique', async () => {
    setInvokeResponse('list_active_moves', PLAYING);
    setInvokeResponse('get_show_snapshot', snapWith());

    const ok = await useGraphStore.getState().pullShowFromHost({ quiet: true });

    expect(ok).toBe(true);
    // La capture live du pair est là — convergence en plein jeu.
    expect(useCuelistStore.getState().cues.map((c) => c.name)).toContain('capture live');
    // Jamais de stop transport : la musique ne s'interrompt pas pour converger.
    expect(getInvokeCalls().some((c) => c.cmd === 'score_timeline_stop')).toBe(false);
    expect(getInvokeCalls().some((c) => c.cmd === 'deactivate_all_moves')).toBe(false);
  });

  it('la config OSC est différée — pas de rebind de socket en jeu', async () => {
    setInvokeResponse('list_active_moves', PLAYING);
    setInvokeResponse('get_show_snapshot', snapWith());

    await useGraphStore.getState().pullShowFromHost({ quiet: true });

    expect(getInvokeCalls().some((c) => c.cmd === 'set_osc_output')).toBe(false);
    expect(useGraphStore.getState().oscAddress).not.toBe('10.0.0.99');
  });

  it('la section score converge en vue sans score_timeline_stop', async () => {
    setInvokeResponse('list_active_moves', PLAYING);
    setInvokeResponse('get_show_snapshot', snapWith({
      score: {
        clips: [{ id: 'sc-1', startMs: 0, durationMs: 5000, ref: { type: 'slot', slotId: 'sl1' } }],
        laneStates: {},
        durationMs: 90000,
      },
    }));

    await useGraphStore.getState().pullShowFromHost({ quiet: true });

    expect(useScoreStore.getState().clips).toHaveLength(1);
    expect(getInvokeCalls().some((c) => c.cmd === 'score_timeline_stop')).toBe(false);
  });

  it('les positions manuelles ne sont JAMAIS écrites par un pull en jeu', async () => {
    useGraphStore.setState({ manualPositions: { 0: [1, 2, 3] } });
    setInvokeResponse('list_active_moves', PLAYING);
    setInvokeResponse('get_show_snapshot', snapWith({
      tracks: { holProject: null, manualOscIds: [1, 2], manualPositions: { 0: [9, 9, 9] } },
    }));

    await useGraphStore.getState().pullShowFromHost({ quiet: true });

    expect(useGraphStore.getState().manualPositions).toEqual({ 0: [1, 2, 3] });
  });

  it('une section différée est omise du push tant que la déferral est en cours', async () => {
    setInvokeResponse('list_active_moves', PLAYING);
    setInvokeResponse('get_show_snapshot', snapWith());
    await useGraphStore.getState().pullShowFromHost({ quiet: true });

    // La déferral marquée par le vrai pull pilote l'omission — l'enveloppe
    // sortante ne porte plus la section stale (le câblage pushNow →
    // envelopeForSyncPush est couvert par showSyncStaleGuard).
    const { envelopeForSyncPush } = await import('../showSyncState');
    const outgoing = envelopeForSyncPush(
      { osc: { oscAddress: 'x' }, cues: [{ id: 'q' }], score: { clips: [] } },
      true,
    ) as Record<string, unknown>;
    expect('osc' in outgoing).toBe(false);
    expect('cues' in outgoing).toBe(true);
    expect('score' in outgoing).toBe(true);
  });

  it('au retour au silence, les sections différées convergent', async () => {
    setInvokeResponse('list_active_moves', PLAYING);
    setInvokeResponse('get_show_snapshot', snapWith());
    await useGraphStore.getState().pullShowFromHost({ quiet: true });
    expect(useGraphStore.getState().oscAddress).not.toBe('10.0.0.99');

    // La musique s'arrête — le prochain pull applique tout.
    // (clearInvokeCalls efface AUSSI les réponses mockées — re-armement.)
    clearInvokeCalls();
    setInvokeResponse('list_active_moves', []);
    setInvokeResponse('get_show_snapshot', snapWith());
    await useGraphStore.getState().pullShowFromHost({ quiet: true });

    expect(getInvokeCalls().some((c) => c.cmd === 'set_osc_output')).toBe(true);
    expect(useGraphStore.getState().oscAddress).toBe('10.0.0.99');
  });

  it('les sections inchangées ne sont pas ré-appliquées (pas de recompile inutile)', async () => {
    setInvokeResponse('list_active_moves', PLAYING);
    // Le snapshot ne diffère que sur les cues — le graphe global est
    // identique au nôtre : aucun push de graphe ne doit partir.
    setInvokeResponse('get_show_snapshot', snapWith({
      globalGraph: { nodes: [], edges: [] },
      signalGraph: { nodes: [], edges: [] },
    }));

    await useGraphStore.getState().pullShowFromHost({ quiet: true });

    expect(getInvokeCalls().some((c) => c.cmd === 'set_global_graph')).toBe(false);
    expect(getInvokeCalls().some((c) => c.cmd === 'set_signal_graph')).toBe(false);
  });
});
