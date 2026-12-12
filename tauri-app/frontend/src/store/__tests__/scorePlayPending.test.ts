/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach } from 'vitest';
import { useScoreStore } from '../useScoreStore';
import { getInvokeCalls, clearInvokeCalls } from '../../test/setup';

/// Régression UX-005 — le démarrage de la lecture est async (résolution
/// + 4 IPC) et n'avait aucun feedback ni garde : un second appui
/// impatient relançait tout ou annulait. `playPending` verrouille la
/// fenêtre : réentrance no-op, feedback visuel côté transport.

describe('UX-005 — playPending : garde anti double-appui', () => {
  beforeEach(() => {
    clearInvokeCalls();
    useScoreStore.getState().clearScore();
    useScoreStore.setState({ playing: false, playPending: false } as never);
    // Un clip résoluble sans référence externe — stopAll suffit.
    useScoreStore.getState().addClip({ type: 'stopAll' }, 1000);
  });

  it('double appel concurrent → un seul score_timeline_load', async () => {
    const p1 = useScoreStore.getState().playScore();
    const p2 = useScoreStore.getState().playScore();
    await Promise.all([p1, p2]);
    const loads = getInvokeCalls().filter((c) => c.cmd === 'score_timeline_load');
    expect(loads).toHaveLength(1);
  });

  it('playPending true pendant le vol, false après — playing true au bout', async () => {
    const p = useScoreStore.getState().playScore();
    // La partie synchrone a posé le flag avant le premier await.
    expect(useScoreStore.getState().playPending).toBe(true);
    await p;
    expect(useScoreStore.getState().playPending).toBe(false);
    expect(useScoreStore.getState().playing).toBe(true);
  });

  it('playPending retombe même si la lecture échoue', async () => {
    // Score vide → early return : le flag ne doit pas rester coincé.
    useScoreStore.getState().clearScore();
    await useScoreStore.getState().playScore();
    expect(useScoreStore.getState().playPending).toBe(false);
    expect(useScoreStore.getState().playing).toBe(false);
  });

  it('après un play réussi, stop puis re-play fonctionne (pas de blocage résiduel)', async () => {
    await useScoreStore.getState().playScore();
    expect(useScoreStore.getState().playing).toBe(true);
    useScoreStore.getState().stopScore();
    expect(useScoreStore.getState().playing).toBe(false);
    clearInvokeCalls();
    await useScoreStore.getState().playScore();
    expect(useScoreStore.getState().playing).toBe(true);
    expect(getInvokeCalls().filter((c) => c.cmd === 'score_timeline_load')).toHaveLength(1);
  });
});
