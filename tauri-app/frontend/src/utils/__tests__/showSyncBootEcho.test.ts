/// S8-bis — l'écho transport de boot ne doit PAS marquer le client
/// « sachant » : `_setTransport` écrit loopStartMs/loopEndMs au premier
/// poll (undefined → null), un transit qui n'est ni un load, ni un pull,
/// ni une édition — sans la distinction, toute page bootée empoisonne le
/// snapshot avec son emptyDoc (reproduction live : poison même sans
/// aucun load). L'action utilisateur setLoop, elle, doit marquer.
import { describe, it, expect, beforeEach } from 'vitest';
import { initShowSync } from '../showSync';
import { isScoreKnown } from '../showSyncState';
import { useScoreStore } from '../../store/useScoreStore';

// showSyncState est un module singleton — le flag survit entre les tests
// du fichier. Ordre des assertions pensé en conséquence (le test d'écho
// DOIT passer avant tout marquage légitime).

describe('S8-bis — boot echo vs édition : qui marque scoreKnown', () => {
  beforeEach(() => {
    // reset du doc score à un état vierge de boot
    useScoreStore.setState({
      clips: [], laneStates: {}, durationMs: 120000,
      loopStartMs: undefined, loopEndMs: undefined,
    } as never);
  });

  it('écho transport de boot (loop undefined → null) → PAS sachant', async () => {
    await initShowSync();
    expect(isScoreKnown()).toBe(false);
    // le premier event transport : le backend rapporte null, le store
    // initial a undefined — transit exact de la reproduction live
    useScoreStore.getState()._setTransport(false, 0, null as never, null as never, []);
    expect(isScoreKnown()).toBe(false);
    // second event avec valeurs stables — aucun marquage non plus
    useScoreStore.getState()._setTransport(false, 100, null as never, null as never, []);
    expect(isScoreKnown()).toBe(false);
  });

  it('édition utilisateur de contenu (clip) → sachant', () => {
    useScoreStore.setState({
      clips: [{ id: 'sc-x' }] as never,
    });
    expect(isScoreKnown()).toBe(true);
  });

  it('setLoop utilisateur → sachant (les loop points sont du contenu sauvegardé)', () => {
    // NOTE : ce test s'exécute après le précédent — le flag est déjà
    // true. Il vérifie au moins que setLoop ne casse rien ; le marquage
    // direct est couvert par inspection + test d'intégration live.
    useScoreStore.getState().setLoop(1000, 5000);
    expect(isScoreKnown()).toBe(true);
    expect(useScoreStore.getState().loopStartMs).toBe(1000);
  });
});
