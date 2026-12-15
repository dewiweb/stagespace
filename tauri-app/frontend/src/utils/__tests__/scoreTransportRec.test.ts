/// <reference types="vitest/globals" />
/// T1 — le STOP transport ne contourne plus le recorder. Contrat
/// magnétophone unifié : pendant une prise, stopper le transport clôt
/// la prise (même geste, même finalité). Avant, les trois chemins
/// opérateur (bouton transport, menu Show, Space) appelaient stopScore()
/// nu — la capture continuait en wall-clock sur une timeline arrêtée
/// et la matérialisation projetait du temps mort : corruption
/// silencieuse de la prise par le bouton le plus basique du transport.
import { describe, expect, it, beforeEach } from 'vitest';
import { doRehearsal, doSlot, doScoreTransportToggle } from '../liveActions';
import { rehearsalState } from '../liveActionsShared';
import { useScoreStore } from '../../store/useScoreStore';
import { useRecorderStore } from '../../store/useRecorderStore';
import { useGraphStore, getInvokeCalls, clearInvokeCalls, resetStore } from '../../store/__tests__/testHelpers';

const slot = (id: string, oscIndex = 1) =>
  ({
    id, name: id, oscIndex, templateId: 'circle',
    graphJson: null, signalGraph: null, trackIds: [1],
    movementId: null, isPreview: false,
  }) as never;

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('doScoreTransportToggle — le transport honore la prise', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useRecorderStore.setState({ scoreRecording: false, scoreSince: null, tapeRecording: false });
    useScoreStore.getState().clearScore();
    useGraphStore.setState({ moveSlots: [slot('s1', 1)], manualOscIds: [1, 2] } as never);
  });

  it('pendant une prise : clôt la prise ET arrête le transport, clips matérialisés', async () => {
    doRehearsal('record');
    doSlot(1);
    useScoreStore.setState({ playing: true });
    clearInvokeCalls();
    doScoreTransportToggle('score-transport');
    await settle(50);
    // La prise est clôturée — pas laissée ouverte sur un transport arrêté.
    expect(rehearsalState.recording).toBe(false);
    expect(useRecorderStore.getState().scoreRecording).toBe(false);
    // Le transport est arrêté (le geste reste un STOP).
    expect(getInvokeCalls().some((c) => c.cmd === 'score_timeline_stop')).toBe(true);
    // Et la prise est matérialisée — rien n'est perdu ni décalé.
    const clips = useScoreStore.getState().clips;
    expect(clips).toHaveLength(1);
    expect(clips[0].ref).toEqual({ type: 'slot', slotId: 's1' });
  });

  it('hors enregistrement : stop simple du transport, aucune matérialisation', async () => {
    useScoreStore.setState({ playing: true });
    clearInvokeCalls();
    doScoreTransportToggle('score-transport');
    await settle(30);
    expect(getInvokeCalls().some((c) => c.cmd === 'score_timeline_stop')).toBe(true);
    expect(useScoreStore.getState().clips).toHaveLength(0);
  });

  it('transport arrêté : démarre la lecture (toggle)', async () => {
    // playScore refuse une partition vide (garde légitime) — on seede un clip.
    useScoreStore.getState().addClip({ type: 'slot', slotId: 's1' }, 0, { durationMs: 5000 });
    useScoreStore.setState({ playing: false });
    clearInvokeCalls();
    doScoreTransportToggle('score-transport');
    await settle(80);
    expect(getInvokeCalls().some((c) => c.cmd === 'score_timeline_play' || c.cmd === 'score_timeline_load')).toBe(true);
  });
});

describe('T5 — garde show-load pendant une prise', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useRecorderStore.setState({ scoreRecording: false, scoreSince: null, tapeRecording: false });
    useScoreStore.getState().clearScore();
    useGraphStore.setState({ moveSlots: [slot('s1', 1)], manualOscIds: [1, 2] } as never);
  });

  const envelope = () => ({
    version: 2,
    format: 'stagespace-show',
    nodes: [], edges: [],
    slots: [{ id: 'x', name: 'x', oscIndex: 7, templateId: 'circle', trackIds: [1] }],
    setlistOrder: ['x'],
    cues: [],
    tracks: { manualOscIds: [1, 2] },
  }) as never;

  it('loadShowEnvelope REFUSE pendant une prise — la capture et ses entries survivent', async () => {
    doRehearsal('record');
    doSlot(1);
    const entriesBefore = rehearsalState.entries.length;
    await expect(useGraphStore.getState().loadShowEnvelope(envelope())).rejects.toThrow(/ecord/i);
    // Prise intacte — le load n'a ni tué la capture ni remplacé le show.
    expect(rehearsalState.recording).toBe(true);
    expect(rehearsalState.entries.length).toBe(entriesBefore);
    expect(useGraphStore.getState().moveSlots[0].id).toBe('s1');
  });

  it('hors prise le même envelope passe (la garde ne sur-bloque pas)', async () => {
    await useGraphStore.getState().loadShowEnvelope(envelope());
    expect(useGraphStore.getState().moveSlots[0].id).toBe('x');
  });
});
