/// <reference types="vitest/globals" />
/// Le GO setlist souris bypassait la couche action — goToNextMove() direct
/// dans PerformView ET MovesTable. Le clavier (Enter → doGo) écrivait dans
/// la prise, la souris non : le même geste, deux vérités de capture — le
/// trou exact que l'unification de la couche action devait fermer. Le fix
/// route les deux boutons par doGo, qui doit donc RETOURNER le résultat
/// pour le feedback visuel des composants.
import { describe, expect, it, beforeEach } from 'vitest';
import { doGo } from '../liveActions';
import { rehearsalState } from '../liveActionsShared';
import { useRecorderStore } from '../../store/useRecorderStore';
import { useScoreStore } from '../../store/useScoreStore';
import { useGraphStore, clearInvokeCalls, resetStore } from '../../store/__tests__/testHelpers';
import { doRehearsal } from '../liveActions';

const slot = (id: string, oscIndex = 1) =>
  ({
    id, name: id, oscIndex, templateId: 'circle',
    graphJson: null, signalGraph: null, trackIds: [1],
    movementId: null, isPreview: false,
  }) as never;

describe('doGo — retourne le résultat pour le feedback des composants', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useRecorderStore.setState({ scoreRecording: false, scoreSince: null, tapeRecording: false, takeEvents: 0 });
    useScoreStore.getState().clearScore();
    useGraphStore.setState({
      moveSlots: [slot('s1', 1), slot('s2', 2)],
      manualOscIds: [1, 2],
      setlistOrder: ['s1', 's2'],
      currentSetlistIndex: -1,
    } as never);
  });

  it('doGo retourne une Promise<{ok, message}> exploitable par le feedback visuel', async () => {
    const res = await doGo('test');
    expect(res).toHaveProperty('ok');
    expect(res).toHaveProperty('message');
  });

  it('le GO capturé incrémente le compteur de la prise (la souris comme le clavier)', async () => {
    doRehearsal('record');
    await doGo('mouse');
    expect(useRecorderStore.getState().takeEvents).toBe(1);
    expect(rehearsalState.entries.some((e) => e.name === 'doGo')).toBe(true);
  });
});
