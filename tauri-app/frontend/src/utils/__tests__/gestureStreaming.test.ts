/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach } from 'vitest';
import { doRehearsal } from '../liveActions';
import { doPositionStream, doMacroStream } from '../liveActions';
import { rehearsalState } from '../liveActionsShared';
import { writeThroughAbort } from '../writeThroughTake';
import { useScoreStore } from '../../store/useScoreStore';
import { useGraphStore, getInvokeCalls, clearInvokeCalls, resetStore } from '../../store/__tests__/testHelpers';

// Streaming de gestes continus — les drags 3D et sliders macros passent
// par la couche action SANS spammer le show log : le geste continu est
// capté comme un flux de keyframes, pas loggé comme N actions discrètes.
// (Trou de la famille GO-souris : même geste, deux vérités — le drag 3D
// appelait set_manual_position directement, les panneaux macros setMacros.)
const slot = (id: string, oscIndex = 1) =>
  ({
    id, name: id, oscIndex, templateId: 'circle',
    graphJson: null, signalGraph: null, trackIds: [1],
    movementId: null, isPreview: false,
  }) as never;

describe('streaming de gestes — capture sans spam', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    writeThroughAbort();
    rehearsalState.recording = false;
    rehearsalState.entries = [];
    rehearsalState.anchorMs = null;
    useScoreStore.getState().clearScore();
    useScoreStore.setState({ durationMs: 90000 });
    useGraphStore.setState({
      moveSlots: [slot('s1', 1)], manualOscIds: [1, 2], showLog: [],
    } as never);
  });

  it('doPositionStream écrit les keyframes objet dans la prise (obj → track)', () => {
    useScoreStore.getState()._setTransport(true, 3000, undefined, undefined, [
      { id: 'master', cursorMs: 3000, clockRate: 1 },
    ]);
    doRehearsal('record');
    doPositionStream(0, 1.5, 2.5, 3.5); // obj_index 0 → track 1
    const lane = useScoreStore.getState().objectCurves?.['obj-1'];
    expect(lane?.['pos.x']?.length).toBeGreaterThan(0);
    expect(lane?.['pos.x']?.[0].v).toBeCloseTo(1.5, 3);
    doRehearsal('stop-live');
  });

  it('doPositionStream pousse bien la position au backend', () => {
    doPositionStream(0, 1, 2, 3);
    const c = getInvokeCalls().find((x) => x.cmd === 'set_manual_position');
    expect(c).toBeDefined();
    expect((c?.args as { objectIndex: number }).objectIndex).toBe(0);
  });

  it('doPositionStream ne spamme pas le show log — un drag = zéro entrée de log', () => {
    doPositionStream(0, 1, 2, 3);
    doPositionStream(0, 1.1, 2.1, 3.1);
    doPositionStream(0, 1.2, 2.2, 3.2);
    const log = (useGraphStore.getState() as { showLog?: unknown[] }).showLog ?? [];
    expect(log).toHaveLength(0);
  });

  it('doMacroStream applique la macro au store ET écrit la courbe globalFx', async () => {
    useScoreStore.getState()._setTransport(true, 4000, undefined, undefined, [
      { id: 'master', cursorMs: 4000, clockRate: 1 },
    ]);
    doRehearsal('record');
    doMacroStream('speed', 1.5);
    expect((useGraphStore.getState().macros as { speed: number }).speed).toBeCloseTo(1.5, 3);
    const gfx = useScoreStore.getState().globalFxCurves;
    expect(gfx?.speed?.length).toBeGreaterThan(0);
    expect(gfx?.speed?.[0].v).toBeCloseTo(1.5, 3);
    doRehearsal('stop-live');
  });

  it('doMacroStream accepte les alias OSC (shiftx → shiftX) comme doMacro', () => {
    doMacroStream('shiftx', 2);
    expect((useGraphStore.getState().macros as { shiftX: number }).shiftX).toBeCloseTo(2, 3);
  });

  it('ancre de tenue — deux gestes séparés par un trou ne créent pas de dérive fantôme', () => {
    // Sans ancre, l'interpolation linéaire entre la fin du geste 1 et le
    // début du geste 2 dériverait pendant tout le silence — alors que la
    // position tenait en réalité (latch naturel des positions manuelles).
    useScoreStore.getState()._setTransport(true, 5000, undefined, undefined, [
      { id: 'master', cursorMs: 5000, clockRate: 1 },
    ]);
    doRehearsal('record');
    doPositionStream(0, 1, 0, 0); // geste 1 à 5s
    // Le curseur saute à 8s — nouveau geste après 3s de tenue.
    useScoreStore.getState()._setTransport(true, 8000, undefined, undefined, [
      { id: 'master', cursorMs: 8000, clockRate: 1 },
    ]);
    doPositionStream(0, 2, 0, 0); // geste 2 à 8s
    const kfs = useScoreStore.getState().objectCurves?.['obj-1']?.['pos.x'] ?? [];
    // 3 keyframes : le point à 5s, l'ancre de tenue (≈8s, valeur 1), le point à 8s.
    expect(kfs.length).toBe(3);
    const anchor = kfs[1];
    expect(anchor.v).toBeCloseTo(1, 3);
    expect(anchor.t).toBeGreaterThan(5000);
    expect(anchor.t).toBeLessThanOrEqual(8000);
    doRehearsal('stop-live');
  });

  it('pas d\'ancre en flux continu — les points rapprochés ne doublent pas', () => {
    useScoreStore.getState()._setTransport(true, 5000, undefined, undefined, [
      { id: 'master', cursorMs: 5000, clockRate: 1 },
    ]);
    doRehearsal('record');
    doPositionStream(0, 1, 0, 0);
    // 100ms plus tard — même geste continu, coalescence micro-burst.
    useScoreStore.getState()._setTransport(true, 5100, undefined, undefined, [
      { id: 'master', cursorMs: 5100, clockRate: 1 },
    ]);
    doPositionStream(0, 1.5, 0, 0);
    const kfs = useScoreStore.getState().objectCurves?.['obj-1']?.['pos.x'] ?? [];
    expect(kfs.length).toBeLessThanOrEqual(2); // pas d'ancre parasite
    expect(kfs.every((k) => k.v !== 1 || kfs.indexOf(k) === 0)).toBe(true);
    doRehearsal('stop-live');
  });
});
