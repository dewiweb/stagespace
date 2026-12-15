/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach } from 'vitest';
import { doRehearsal, doSlot } from '../liveActions';
import { rehearsalState } from '../liveActionsShared';
import { writeThroughAbort } from '../writeThroughTake';
import { useScoreStore } from '../../store/useScoreStore';
import { useGraphStore, clearInvokeCalls, resetStore } from '../../store/__tests__/testHelpers';

// Write-through recording — la timeline se peuple PENDANT la prise,
// pas au punch-out (orientation arbitrée 15 déc, design score-sequencer.md).
// Chaque action captée écrit immédiatement dans le document au curseur
// score-time LIVE — plus de reconstruction wall-clock après coup :
// wrap/seek/varispeed dissous par construction.
const slot = (id: string, oscIndex = 1) =>
  ({
    id, name: id, oscIndex, templateId: 'circle',
    graphJson: null, signalGraph: null, trackIds: [1],
    movementId: null, isPreview: false,
  }) as never;

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('write-through — la prise écrit directement dans la partition', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    // Les tests sans punch-out laissent la prise ouverte — abort referme
    // la transaction undo pour ne pas la fuiter au test suivant (la même
    // fuite en production casserait l'undo de toute la session).
    writeThroughAbort();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useScoreStore.getState().clearScore();
    useScoreStore.setState({ durationMs: 90000 });
    useGraphStore.setState({ moveSlots: [slot('s1', 1), slot('s2', 2)], manualOscIds: [1, 2] } as never);
  });

  it('doSlot écrit le clip IMMÉDIATEMENT — pas au punch-out', async () => {
    doRehearsal('record');
    expect(useScoreStore.getState().clips).toHaveLength(0);
    doSlot(1);
    // Pendant la prise, le clip est déjà là — visible dans la timeline.
    const clips = useScoreStore.getState().clips;
    expect(clips).toHaveLength(1);
    expect(clips[0].ref).toEqual({ type: 'slot', slotId: 's1' });
  });

  it('la position du clip = curseur score-time LIVE au moment de l\'action', () => {
    // Transport en lecture au curseur 20s — l'ancre live est interpolée.
    useScoreStore.getState()._setTransport(true, 20000, undefined, undefined, [
      { id: 'master', cursorMs: 20000, clockRate: 1 },
    ]);
    doRehearsal('record');
    doSlot(1);
    const clips = useScoreStore.getState().clips;
    expect(clips).toHaveLength(1);
    // ≈ 20s + les quelques ms murales écoulées — PAS 0, PAS l'ancre du punch-in.
    expect(clips[0].startMs).toBeGreaterThanOrEqual(20000);
    expect(clips[0].startMs).toBeLessThan(21000);
  });

  it('deux actions à des instants différents écrivent deux positions distinctes', async () => {
    useScoreStore.getState()._setTransport(true, 5000, undefined, undefined, [
      { id: 'master', cursorMs: 5000, clockRate: 1 },
    ]);
    doRehearsal('record');
    doSlot(1);
    await settle(60);
    // Le curseur a avancé — la seconde action s'écrit plus loin.
    useScoreStore.getState()._setTransport(true, 8000, undefined, undefined, [
      { id: 'master', cursorMs: 8000, clockRate: 1 },
    ]);
    doSlot(2);
    const clips = useScoreStore.getState().clips;
    expect(clips).toHaveLength(2);
    expect(clips[0].startMs).toBeLessThan(6000);
    expect(clips[1].startMs).toBeGreaterThanOrEqual(8000);
    expect(clips[1].startMs).toBeLessThan(9000);
  });

  it('doSlotStop referme le clip ouvert avec une durée', async () => {
    doRehearsal('record');
    doSlot(1);
    const before = useScoreStore.getState().clips[0];
    expect(before.durationMs).toBeUndefined(); // ouvert — joue jusqu'à fermeture
    const { doSlotStopById } = await import('../liveActions');
    useScoreStore.getState()._setTransport(true, 5000, undefined, undefined, [
      { id: 'master', cursorMs: 5000, clockRate: 1 },
    ]);
    void doSlotStopById('s1');
    await settle(20);
    const after = useScoreStore.getState().clips[0];
    expect(after.durationMs).toBeGreaterThan(0);
  });

  it('le punch-out referme les clips encore ouverts — plus de matérialisation différée', async () => {
    doRehearsal('record');
    doSlot(1);
    doRehearsal('stop-live');
    await settle(50);
    const clips = useScoreStore.getState().clips;
    expect(clips).toHaveLength(1);
    expect(clips[0].durationMs).toBeGreaterThan(0);
  });

  it('dedup unisson — re-frapper le même slot à moins de 200ms d\'un clip existant n\'écrit pas', () => {
    // Partition avec un clip s1 à 10s — la boucle le joue, l'opérateur
    // frappe en unisson : renforcement, pas duplication.
    useScoreStore.getState().addClip({ type: 'slot', slotId: 's1' }, 10000);
    useScoreStore.getState()._setTransport(true, 10050, undefined, undefined, [
      { id: 'master', cursorMs: 10050, clockRate: 1 },
    ]);
    doRehearsal('record');
    doSlot(1); // frappe à ≈ 10.05s — à 50ms du clip existant
    const clips = useScoreStore.getState().clips;
    expect(clips).toHaveLength(1); // rien n'a été ajouté
  });

  it('pas de dedup au-delà de la tolérance — un re-jeu décalé EST une nouvelle intention', () => {
    useScoreStore.getState().addClip({ type: 'slot', slotId: 's1' }, 10000);
    useScoreStore.getState()._setTransport(true, 12000, undefined, undefined, [
      { id: 'master', cursorMs: 12000, clockRate: 1 },
    ]);
    doRehearsal('record');
    doSlot(1); // à 12s — 2s après le clip de 10s
    const clips = useScoreStore.getState().clips;
    expect(clips).toHaveLength(2);
  });

  it('les positions manuelles streament en keyframes pendant le geste', async () => {
    const { doSetPosition } = await import('../liveActions');
    useScoreStore.getState()._setTransport(true, 3000, undefined, undefined, [
      { id: 'master', cursorMs: 3000, clockRate: 1 },
    ]);
    doRehearsal('record');
    void doSetPosition(0, 1.5, 2.5, 3.5); // obj_index 0 → track 1
    await settle(20);
    const oc = useScoreStore.getState().objectCurves!;
    const lane = oc['obj-1'];
    expect(lane).toBeDefined();
    expect(lane['pos.x'].length).toBeGreaterThan(0);
    expect(lane['pos.x'][0].v).toBeCloseTo(1.5, 3);
    expect(lane['pos.y'][0].v).toBeCloseTo(2.5, 3);
    expect(lane['pos.x'][0].t).toBeGreaterThanOrEqual(3000);
  });

  it('les macros streament en keyframes globalFx pendant la prise', async () => {
    const { doMacro } = await import('../liveActions');
    useScoreStore.getState()._setTransport(true, 4000, undefined, undefined, [
      { id: 'master', cursorMs: 4000, clockRate: 1 },
    ]);
    doRehearsal('record');
    await doMacro('speed', 1.5);
    await settle(20);
    const gfx = useScoreStore.getState().globalFxCurves!;
    expect(gfx.speed?.length).toBeGreaterThan(0);
    expect(gfx.speed[0].v).toBeCloseTo(1.5, 3);
  });

  it('undo — UNE seule annulation retire la prise entière', async () => {
    doRehearsal('record');
    doSlot(1);
    await settle(20);
    doSlot(2);
    doRehearsal('stop-live');
    await settle(50);
    expect(useScoreStore.getState().clips).toHaveLength(2);
    useScoreStore.getState().undoScore();
    expect(useScoreStore.getState().clips).toHaveLength(0);
  });
});
