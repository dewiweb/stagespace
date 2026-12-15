/// <reference types="vitest/globals" />
///
/// Read-before-write (concurrence optimiste — bug « stop all écrase le
/// score », roadtrip 15 déc) : un client STALE — la section score du
/// snapshot a bougé depuis sa dernière synchro — ne doit JAMAIS pousser
/// sa section score (il écraserait le travail plus récent d'un pair,
/// typiquement une prise matérialisée). Il omet la section et converge
/// par un pull. Le trigger passif (C) ne doit pas armer de push.
import { describe, it, expect, vi } from 'vitest';
import { getInvokeCalls, clearInvokeCalls, setInvokeResponse } from '../../test/setup';

const SCORE_X = { clips: [{ id: 'c1', startMs: 1000, ref: { type: 'slot', slotId: 's1' } }], laneStates: {}, durationMs: 90000 };
const SCORE_X_PLUS = { clips: [...SCORE_X.clips, { id: 'c2', startMs: 5000, ref: { type: 'slot', slotId: 's2' } }], laneStates: {}, durationMs: 90000 };

function snapWith(score: unknown) {
  return { format: 'stagespace-show', version: 1, slots: {}, cues: [], score };
}

async function bootSync() {
  vi.resetModules();
  localStorage.clear();
  clearInvokeCalls();
  const { initShowSync } = await import('../showSync');
  await initShowSync();
  // Bootstrap initial (snapshot null) → initialPullDone — les pushes
  // partent ensuite sans attendre.
  await vi.waitFor(() => {
    expect(getInvokeCalls().some((c) => c.cmd === 'get_show_snapshot')).toBe(true);
  });
  await new Promise((r) => setTimeout(r, 60));
  clearInvokeCalls();
}

async function pushEnvelope(): Promise<Record<string, unknown> | null> {
  await vi.waitFor(
    () => {
      expect(getInvokeCalls().some((c) => c.cmd === 'set_show_snapshot')).toBe(true);
    },
    { timeout: 2000 },
  );
  const call = getInvokeCalls().find((c) => c.cmd === 'set_show_snapshot');
  return (call?.args?.envelope ?? null) as Record<string, unknown> | null;
}

describe('read-before-write — un client stale ne pousse jamais sa section score', () => {
  it('client convergé → la section score est poussée normalement', async () => {
    setInvokeResponse('get_show_snapshot', null);
    await bootSync();
    const st = await import('../showSyncState');
    st.markScoreKnown();
    // Convergé : la dernière synchro = la vérité remote actuelle.
    st.markScoreSynced(st.canonScore(SCORE_X));
    setInvokeResponse('get_show_snapshot', snapWith(SCORE_X));

    const { useGraphStore } = await import('../../store/useGraphStore');
    useGraphStore.setState({ oscPort: 9811 });
    const env = await pushEnvelope();
    expect(env).not.toBeNull();
    expect('score' in env!).toBe(true);
  });

  it('client STALE (le score remote a bougé depuis sa synchro) → section omise + pull armé', async () => {
    setInvokeResponse('get_show_snapshot', null);
    await bootSync();
    const st = await import('../showSyncState');
    st.markScoreKnown();
    // Le client a synchronisé X — mais le remote porte X+1 (un pair a
    // matérialisé une prise pendant que nos pulls étaient bloqués).
    st.markScoreSynced(st.canonScore(SCORE_X));
    setInvokeResponse('get_show_snapshot', snapWith(SCORE_X_PLUS));

    const { useGraphStore } = await import('../../store/useGraphStore');
    useGraphStore.setState({ oscPort: 9812 });
    const env = await pushEnvelope();
    expect(env).not.toBeNull();
    // Le poison ne part JAMAIS : la section score est omise — le merge
    // backend conserve la section autoritaire (X+1 survit).
    expect('score' in env!).toBe(false);
    // …et le client converge : un pull est armé pour résorber la staleness.
    await vi.waitFor(() => {
      expect(getInvokeCalls().filter((c) => c.cmd === 'get_show_snapshot').length).toBeGreaterThan(0);
    });
  });

  it('jamais synchronisé + remote porteur → omission conservative', async () => {
    setInvokeResponse('get_show_snapshot', null);
    await bootSync();
    const st = await import('../showSyncState');
    st.markScoreKnown();
    // Pas de markScoreSynced — le client n'a jamais rien tiré (pull de
    // boot en échec) mais le remote porte une partition : conservatisme.
    setInvokeResponse('get_show_snapshot', snapWith(SCORE_X));

    const { useGraphStore } = await import('../../store/useGraphStore');
    useGraphStore.setState({ oscPort: 9813 });
    const env = await pushEnvelope();
    expect(env).not.toBeNull();
    expect('score' in env!).toBe(false);
  });

  it('remote SANS score → pas de staleness possible — push libre', async () => {
    setInvokeResponse('get_show_snapshot', null);
    await bootSync();
    const st = await import('../showSyncState');
    st.markScoreKnown();
    // Remote sans section score (personne n'en a jamais poussé) — le
    // client peut pousser la sienne sans risque d'écraser quoi que ce soit.
    const noScore = snapWith(null);
    delete (noScore as Record<string, unknown>).score;
    setInvokeResponse('get_show_snapshot', noScore);

    const { useGraphStore } = await import('../../store/useGraphStore');
    useGraphStore.setState({ oscPort: 9814 });
    const env = await pushEnvelope();
    expect(env).not.toBeNull();
    expect('score' in env!).toBe(true);
  });
});

describe('trigger hygiène (C) — les écritures passives ne sont pas des édits', () => {
  it('setState sous bracket passif → aucun push ; édit franc → push', async () => {
    setInvokeResponse('get_show_snapshot', null);
    await bootSync();
    const st = await import('../showSyncState');
    const { useGraphStore } = await import('../../store/useGraphStore');

    clearInvokeCalls();
    // Écriture passive (miroir broadcast/poll) — ne doit pas armer le push.
    st.runPassiveWrite(() => useGraphStore.setState({ oscPort: 9821 }));
    await new Promise((r) => setTimeout(r, 1300));
    expect(getInvokeCalls().some((c) => c.cmd === 'set_show_snapshot')).toBe(false);

    // Édit franc — même champ — doit pousser.
    useGraphStore.setState({ oscPort: 9822 });
    await vi.waitFor(
      () => {
        expect(getInvokeCalls().some((c) => c.cmd === 'set_show_snapshot')).toBe(true);
      },
      { timeout: 2000 },
    );
  });
});
