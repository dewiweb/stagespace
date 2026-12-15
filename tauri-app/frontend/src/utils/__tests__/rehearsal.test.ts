/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach } from 'vitest';
import { doRehearsal, doSlot } from '../liveActions';
import { recordingToScore } from '../recordingToScore';
import { rehearsalState } from '../liveActionsShared';
import { useScoreStore } from '../../store/useScoreStore';
import { useGraphStore, getInvokeCalls, clearInvokeCalls, resetStore } from '../../store/__tests__/testHelpers';

// Recorder → Score : la capture busking est matérialisée en clips/courbes
// de la timeline (refs vivantes — pas de tape parallèle). Le transport
// reste `score_timeline_*` (backend-owned, déterministe).
const slot = (id: string, oscIndex = 1) =>
  ({
    id, name: id, oscIndex, templateId: 'circle',
    graphJson: null, signalGraph: null, trackIds: [1],
    movementId: null, isPreview: false,
  }) as never;

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('rehearsal — recorder → clips Score', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useScoreStore.getState().clearScore();
    useGraphStore.setState({ moveSlots: [slot('s1', 1), slot('s2', 2)], manualOscIds: [1, 2] } as never);
  });

  it('stop matérialise la prise : un doSlot devient un clip slot', async () => {
    doRehearsal('record');
    doSlot(1);
    doRehearsal('stop');
    await settle(50);
    const clips = useScoreStore.getState().clips;
    expect(clips).toHaveLength(1);
    expect(clips[0].ref).toEqual({ type: 'slot', slotId: 's1' });
    // Pas de stop enregistré → clip refermé à la fin de la prise (1ms min).
    expect(clips[0].durationMs).toBeGreaterThan(0);
  });

  it('play délègue au transport timeline (playScore)', async () => {
    doRehearsal('record');
    doSlot(1);
    doRehearsal('stop');
    await settle(50);
    clearInvokeCalls();
    doRehearsal('play');
    await settle(80);
    const calls = getInvokeCalls().map((c) => c.cmd);
    expect(calls).toContain('score_timeline_load');
    expect(calls).toContain('score_timeline_play');
    expect(calls).not.toContain('score_play');
  });

  it('overdub — partition en lecture : la prise se matérialise à l\'ancre curseur', async () => {
    // Partition existante de 60s en lecture au curseur 20s. Un transport
    // qui roule a TOUJOURS une ancre live établie par les events — c'est
    // elle que le punch-in doit lire, pas le cursorMs stale du store.
    useScoreStore.setState({ durationMs: 60000 });
    useScoreStore.getState()._setTransport(true, 20000, undefined, undefined, [
      { id: 'master', cursorMs: 20000, clockRate: 1 },
    ]);
    rehearsalState.anchorMs = null;
    doRehearsal('record');
    // Ancre live ≈ 20s + les quelques ms murales écoulées depuis l'ancrage.
    expect(rehearsalState.anchorMs).toBeGreaterThanOrEqual(20000);
    expect(rehearsalState.anchorMs).toBeLessThan(20500);
    doSlot(1);
    doRehearsal('stop');
    await settle(50);
    const clips = useScoreStore.getState().clips;
    expect(clips).toHaveLength(1);
    // Le clip atterrit à l'ancre + epsilon wall-clock (qq ms entre
    // record et doSlot), PAS en fin de partition (60.5s).
    expect(clips[0].startMs).toBeGreaterThanOrEqual(20000);
    expect(clips[0].startMs).toBeLessThan(20500);
    // La durée n'est pas raccourcie — la partition reste à 60s.
    expect(useScoreStore.getState().durationMs).toBe(60000);
  });

  it('overdub — matériel au-delà de la fin : la partition s\'étend quand même', async () => {
    useScoreStore.setState({ durationMs: 500 });
    useScoreStore.getState()._setTransport(true, 100, undefined, undefined, [
      { id: 'master', cursorMs: 100, clockRate: 1 },
    ]);
    doRehearsal('record');
    doSlot(1);
    await settle(1200); // prise d'1,2s — fin de matériel ≈ 1300+1000 > 500
    doRehearsal('stop');
    await settle(50);
    expect(useScoreStore.getState().durationMs).toBeGreaterThan(500);
  });

  it('punch-in unifié — la prise se matérialise au curseur, transport arrêté ou non', async () => {
    // Le modèle magnétophone : pas de mode append — le curseur au moment
    // du rec EST le point de matérialisation. « Append en fin » = curseur
    // parqué en fin, un geste opérateur, pas une logique cachée.
    useScoreStore.setState({ durationMs: 60000, playing: false, cursorMs: 15000 });
    doRehearsal('record');
    expect(rehearsalState.anchorMs).toBe(15000);
    doSlot(1);
    doRehearsal('stop');
    await settle(50);
    const clips = useScoreStore.getState().clips;
    expect(clips[0].startMs).toBeGreaterThanOrEqual(15000);
    expect(clips[0].startMs).toBeLessThan(15500);
  });

  it('record transport arrêté — rolling posé puis lecture lancée (le curseur roule)', async () => {
    useScoreStore.setState({ playing: false, cursorMs: 5000 });
    clearInvokeCalls();
    doRehearsal('record');
    await settle(80); // playScore est async (résolution des clips puis IPC)
    const rolling = getInvokeCalls().filter((c) => c.cmd === 'score_timeline_set_rolling');
    expect(rolling.length).toBeGreaterThanOrEqual(1);
    expect((rolling[0].args as { rolling: boolean }).rolling).toBe(true);
    // Le transport est lancé pour faire rouler le curseur — la prise
    // n'est plus une capture détachée.
    const playish = getInvokeCalls().filter((c) => c.cmd === 'score_timeline_play' || c.cmd === 'score_timeline_load');
    expect(playish.length).toBeGreaterThanOrEqual(1);
  });

  it('stop magnétophone — rolling retombé ET transport arrêté', () => {
    doRehearsal('record');
    doSlot(1);
    clearInvokeCalls();
    doRehearsal('stop');
    const rollingOff = getInvokeCalls().filter(
      (c) => c.cmd === 'score_timeline_set_rolling' && (c.args as { rolling: boolean }).rolling === false,
    );
    expect(rollingOff).toHaveLength(1);
    const stops = getInvokeCalls().filter((c) => c.cmd === 'score_timeline_stop');
    expect(stops.length).toBeGreaterThanOrEqual(1);
  });

  it('canvas extensible — la timeline grandit devant le curseur pendant la prise', () => {
    useScoreStore.setState({ durationMs: 10000, playing: true, cursorMs: 8000 });
    doRehearsal('record');
    // Simule un event transport : curseur à 9.5 s, à moins de 2 s de la fin.
    useScoreStore.getState()._setTransport(true, 9500);
    expect(useScoreStore.getState().durationMs).toBeGreaterThanOrEqual(14500);
    // Hors enregistrement, jamais d'extension — la duration est le doc de l'opérateur.
    doRehearsal('stop');
    useScoreStore.setState({ durationMs: 10000 });
    useScoreStore.getState()._setTransport(true, 9500);
    expect(useScoreStore.getState().durationMs).toBe(10000);
  });

  it('clear vide la partition score', () => {
    doRehearsal('record');
    doSlot(1);
    doRehearsal('stop');
    expect(useScoreStore.getState().clips.length).toBe(1);
    doRehearsal('clear');
    expect(useScoreStore.getState().clips.length).toBe(0);
  });
});

describe('recordingToScore — appariement et conversion', () => {
  beforeEach(() => {
    rehearsalState.recording = false;
  });

  it('slot joué puis stoppé → clip borné ; panic ferme les clips ouverts', () => {
    const take = recordingToScore([
      { t: 100, name: 'doSlot', args: [1], ref: { slotId: 's1' } },
      { t: 4000, name: 'doSlotStop', args: [1], ref: { slotId: 's1' } },
      { t: 5000, name: 'doSlot', args: [2], ref: { slotId: 's2' } },
      { t: 8000, name: 'doPanic', args: [] },
    ]);
    expect(take.clips).toHaveLength(3);
    expect(take.clips[0].durationMs).toBe(3900);
    expect(take.clips[1].durationMs).toBe(3000); // fermé par le panic
    expect(take.clips[2].ref.type).toBe('panic');
  });

  it('cue et gestes deviennent des clips typés ; positions → courbes pos.*', () => {
    const take = recordingToScore([
      { t: 0, name: 'doCueRecallById', args: [], ref: { cueId: 'c1' } },
      { t: 1000, name: 'doPark', args: [0], ref: { trackId: 3 } },
      { t: 1500, name: 'doSetPosition', args: [0, 1, 2, 3], ref: { positions: { 3: [1, 2, 3] } } },
      { t: 1600, name: 'doSetPosition', args: [0, 2, 2, 3], ref: { positions: { 3: [2, 2, 3] } } },
      { t: 2000, name: 'doGesture', args: [2.5], ref: { macro: 'explode', strength: 2.5 } },
    ]);
    expect(take.clips.map((c) => c.ref.type)).toEqual(['cue', 'park', 'gesture']);
    expect(take.clips[1].trackIds).toEqual([3]);
    // Le drag → trajectoire keyframée sur la lane obj-3.
    expect(take.objectCurves['obj-3']['pos.x']).toEqual([
      { t: 1500, v: 1, interp: 'linear' },
      { t: 1600, v: 2, interp: 'linear' },
    ]);
    expect(take.objectCurves['obj-3']['pos.z']).toEqual([
      { t: 1500, v: 3, interp: 'linear' },
      { t: 1600, v: 3, interp: 'linear' },
    ]);
  });

  it('macros → courbes globalfx ; spatial → courbe spatialfx ; inconnus → skipped', () => {
    const take = recordingToScore([
      { t: 0, name: 'doMacro', args: [1.5], ref: { macro: 'scale' } },
      { t: 500, name: 'doSpatial', args: [0.8], ref: { macro: 'spatial' } },
      { t: 600, name: 'doSetTrackPosition', args: [1, 0, 0, 0] },
    ]);
    expect(take.globalFx.scale).toEqual([{ t: 0, v: 1.5, interp: 'linear' }]);
    expect(take.spatialFx.spatial).toEqual([{ t: 500, v: 0.8, interp: 'linear' }]);
    expect(take.skipped).toEqual(['doSetTrackPosition']);
  });
});
