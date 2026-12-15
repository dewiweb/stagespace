/// <reference types="vitest/globals" />
/// T2/T3 — ownership de la prise. Doctrine des actions show appliquée au
/// recorder : la fenêtre principale est propriétaire unique de la prise
/// (l'exécution des actions y transite déjà — la capture doit vivre au
/// même endroit), les fenêtres détachées forwardent le punch-in/out et
/// affichent l'état synchronisé. Avant : doRehearsal était la SEULE
/// action live sans routeDetached — un punch depuis la détachée armait
/// la prise dans la mauvaise fenêtre, la capture restait vide et
/// l'indicateur pulsait quand même (mensonge live).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { emitMockEvent, clearListeners, getEmitCalls, clearEmitCalls } from '../../test/setup';
import { clearInvokeCalls, resetStore, getInvokeCalls, useGraphStore } from '../../store/__tests__/testHelpers';
import { dispatchConduiteCommand, useConduiteBroadcast } from '../useConduiteBroadcast';
import { useRecorderSync } from '../useRecorderSync';
import { doRehearsal } from '../../utils/liveActions';
import { rehearsalState } from '../../utils/liveActionsShared';
import { useRecorderStore } from '../../store/useRecorderStore';
import { useScoreStore } from '../../store/useScoreStore';

describe('T2 — la fenêtre détachée forwarde le punch-in/out', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    clearListeners();
    clearEmitCalls();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useRecorderStore.setState({ scoreRecording: false, scoreSince: null, tapeRecording: false });
    useScoreStore.getState().clearScore();
    window.history.replaceState({}, '', '/');
  });

  it('doRehearsal dans une fenêtre détachée — forward conduite:cmd, pas de prise locale', () => {
    window.history.replaceState({}, '', '/?view=run');
    doRehearsal('record');
    // Rien ne s'arme localement — la prise appartient à la principale.
    expect(rehearsalState.recording).toBe(false);
    // La commande part sur le fil conduite vers la propriétaire.
    const fwd = getEmitCalls().find((c) => c.event === 'conduite:cmd');
    expect(fwd?.payload).toBe('rehearsal:record');
  });

  it('doRehearsal dans la fenêtre principale — exécution locale normale', () => {
    doRehearsal('record');
    expect(rehearsalState.recording).toBe(true);
  });

  it('dispatchConduiteCommand rehearsal:record — la principale exécute', () => {
    dispatchConduiteCommand('rehearsal:record');
    expect(rehearsalState.recording).toBe(true);
    expect(useRecorderStore.getState().scoreRecording).toBe(true);
  });

  it('dispatchConduiteCommand rehearsal:stop — clôt la prise de la propriétaire', () => {
    dispatchConduiteCommand('rehearsal:record');
    expect(rehearsalState.recording).toBe(true);
    dispatchConduiteCommand('rehearsal:stop');
    expect(rehearsalState.recording).toBe(false);
  });
});

describe('T3 — sync d’affichage recorder:state', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    clearListeners();
    clearEmitCalls();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useRecorderStore.setState({ scoreRecording: false, scoreSince: null, tapeRecording: false });
    useScoreStore.getState().clearScore();
    window.history.replaceState({}, '', '/');
  });

  it('le listener applique l’état reçu en fenêtre détachée — scoreSince exact, pas reset à now', () => {
    window.history.replaceState({}, '', '/?view=run');
    renderHook(() => useRecorderSync());
    const t0 = Date.now() - 42_000; // prise commencée il y a 42s ailleurs
    emitMockEvent('recorder:state', { score: true, since: t0, events: 12 });
    const s = useRecorderStore.getState();
    expect(s.scoreRecording).toBe(true);
    expect(s.scoreSince).toBe(t0); // l'elapsed de la détachée doit être vrai
    expect(s.takeEvents).toBe(12); // le compteur voyage avec la sync
    window.history.replaceState({}, '', '/');
  });

  it('la fenêtre propriétaire n’applique PAS la sync — la vérité ne se ré-écoute pas', () => {
    // Pas de ?view — fenêtre principale. Sa prise locale ne doit pas
    // être écrasée par l'echo de ses propres broadcasts.
    useRecorderStore.setState({ scoreRecording: true, scoreSince: 999, takeEvents: 5 });
    renderHook(() => useRecorderSync());
    emitMockEvent('recorder:state', { score: false, since: null, events: 0 });
    expect(useRecorderStore.getState().scoreRecording).toBe(true);
    expect(useRecorderStore.getState().takeEvents).toBe(5);
  });

  it('la transition record émet recorder:state vers les autres fenêtres', () => {
    doRehearsal('record');
    const st = getEmitCalls().find((c) => c.event === 'recorder:state');
    expect(st?.payload).toMatchObject({ score: true });
  });

  it('la transition stop émet recorder:state score:false', () => {
    doRehearsal('record');
    clearEmitCalls();
    doRehearsal('stop');
    const st = getEmitCalls().find((c) => c.event === 'recorder:state');
    expect(st?.payload).toMatchObject({ score: false, since: null });
  });

  it('le broadcast 500ms ré-émet recorder:state — les fenêtres ouvertes en cours de prise se synchronisent', async () => {
    renderHook(() => useConduiteBroadcast());
    useRecorderStore.setState({ scoreRecording: true, scoreSince: 123456 });
    await vi.waitFor(() => {
      expect(getEmitCalls().some((c) => c.event === 'recorder:state')).toBe(true);
    }, { timeout: 1500 });
  });
});

describe('wire — stop-live survivant au forwarding', () => {
  it('dispatchConduiteCommand rehearsal:stop-live — punch-out découplé dans la propriétaire', async () => {
    resetStore();
    clearInvokeCalls();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useRecorderStore.setState({ scoreRecording: false, scoreSince: null, tapeRecording: false, takeEvents: 0 });
    useScoreStore.getState().clearScore();
    useGraphStore.setState({ moveSlots: [{ id: 's1', name: 's1', oscIndex: 1, templateId: 'circle', graphJson: null, signalGraph: null, trackIds: [1], movementId: null, isPreview: false }], manualOscIds: [1, 2] } as never);
    dispatchConduiteCommand('rehearsal:record');
    dispatchConduiteCommand('rehearsal:stop-live');
    await new Promise((r) => setTimeout(r, 50));
    expect(rehearsalState.recording).toBe(false);
    // Le transport n'est PAS arrêté — la sémantique live survit au fil.
    expect(getInvokeCalls().some((c) => c.cmd === 'score_timeline_stop')).toBe(false);
  });
});
