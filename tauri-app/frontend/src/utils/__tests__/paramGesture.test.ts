/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach } from 'vitest';
import { doRehearsal } from '../liveActions';
import { doParamGesture } from '../liveActionsSlots';
import { rehearsalState } from '../liveActionsShared';
import { writeThroughAbort, writeThroughEntry } from '../writeThroughTake';
import { useScoreStore } from '../../store/useScoreStore';
import { useGraphStore, clearInvokeCalls, resetStore } from '../../store/__tests__/testHelpers';

// Params-gestes — le balayage d'un param de node dans la surface Jeu
// est un geste de performance (l'app a dessiné sa surface de performance,
// l'onglet Params du drawer live). Pendant une prise, le geste s'écrit
// en courbe `param:<node_id>:<key>` DANS le clip ouvert du slot — temps
// relatifs au début du clip, valeurs absolues. Le latch est le
// comportement updateNodeData existant : la base garde la valeur finale.
//
// Frontière v1 (documentée au design) : le clip doit être OUVERT dans
// la prise en cours — l'overdub sur un clip préexistant (passage
// suivant de la boucle) est l'incrément d'après.
const slot = (id: string, oscIndex = 1) =>
  ({
    id, name: id, oscIndex, templateId: 'circle',
    graphJson: null, signalGraph: null, trackIds: [1],
    movementId: null, isPreview: false,
  }) as never;

describe('params-gestes — capture en courbes de clip', () => {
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
      editingSlotId: 's1',
    } as never);
  });

  const armAt = (ms: number) => {
    useScoreStore.getState()._setTransport(true, ms, undefined, undefined, [
      { id: 'master', cursorMs: ms, clockRate: 1 },
    ]);
  };

  const openClipForSlot = (atMs: number): string => {
    armAt(atMs);
    doRehearsal('record');
    // Le trigger écrit le clip ouvert — chemin write-through normal.
    writeThroughEntry('doSlot', [], { slotId: 's1' });
    const clip = useScoreStore.getState().clips.find((c) => c.ref.type === 'slot' && c.ref.slotId === 's1');
    return clip!.id;
  };

  it('le balayage écrit des keyframes param:<node>:<key> dans le clip ouvert du slot', () => {
    const clipId = openClipForSlot(2000);
    armAt(3500);
    doParamGesture('nodeA', 'radius', 5.0, { radius: 4.0 });
    const clip = useScoreStore.getState().clips.find((c) => c.id === clipId);
    const curve = clip?.curves?.['param:nodeA:radius'];
    expect(curve?.length).toBeGreaterThan(0);
    expect(curve?.[0].v).toBeCloseTo(5.0, 3);
    doRehearsal('stop-live');
  });

  it('le temps du keyframe est RELATIF au début du clip, pas au curseur absolu', () => {
    const clipId = openClipForSlot(2000);
    armAt(3500);
    doParamGesture('nodeA', 'radius', 5.0, { radius: 4.0 });
    const clip = useScoreStore.getState().clips.find((c) => c.id === clipId);
    const kf = clip?.curves?.['param:nodeA:radius']?.[0];
    // Curseur ≈3500, clip ouvert à 2000 → t ≈ 1500 (curseur interpolé ±).
    expect(kf!.t).toBeGreaterThanOrEqual(1490);
    expect(kf!.t).toBeLessThan(1600);
    doRehearsal('stop-live');
  });

  it('pas de clip ouvert pour le slot → rien n est capté (overdub préexistant = incrément futur)', () => {
    armAt(3000);
    doRehearsal('record');
    // Aucun trigger — pas de clip ouvert.
    doParamGesture('nodeA', 'radius', 5.0, { radius: 4.0 });
    expect(useScoreStore.getState().clips).toHaveLength(0);
    doRehearsal('stop-live');
  });

  it('slot édité différent du slot du clip → rien n est capté dans ce clip', () => {
    const clipId = openClipForSlot(2000);
    armAt(3000);
    // Un AUTRE slot est édité — son id ne matche pas le clip ouvert.
    useGraphStore.setState({ editingSlotId: 's2' } as never);
    doParamGesture('nodeA', 'radius', 5.0, { radius: 4.0 });
    const clip = useScoreStore.getState().clips.find((c) => c.id === clipId);
    expect(Object.keys(clip?.curves ?? {})).toHaveLength(0);
    doRehearsal('stop-live');
  });

  it('la coalescence micro-burst s applique aussi aux courbes de clip', () => {
    const clipId = openClipForSlot(2000);
    armAt(3000);
    doParamGesture('nodeA', 'radius', 5.0, { radius: 4.0 });
    armAt(3010); // 10ms plus tard — même burst
    doParamGesture('nodeA', 'radius', 5.2, { radius: 5.0 });
    const clip = useScoreStore.getState().clips.find((c) => c.id === clipId);
    const curve = clip?.curves?.['param:nodeA:radius'] ?? [];
    expect(curve.length).toBe(1); // le second point écrase le premier
    expect(curve[0].v).toBeCloseTo(5.2, 3);
    doRehearsal('stop-live');
  });

  it('les valeurs non numériques ne sont pas capturées', () => {
    const clipId = openClipForSlot(2000);
    armAt(3000);
    doParamGesture('nodeA', 'shape', 'circle', { shape: 'line' });
    const clip = useScoreStore.getState().clips.find((c) => c.id === clipId);
    expect(Object.keys(clip?.curves ?? {})).toHaveLength(0);
    doRehearsal('stop-live');
  });

  it('l exécution lutherie est préservée — updateNodeData écrit la base (latch)', () => {
    openClipForSlot(2000);
    armAt(3000);
    useGraphStore.setState({
      nodes: [{ id: 'nodeA', data: { type: 'Circle', params: { radius: 4.0 } } }],
    } as never);
    doParamGesture('nodeA', 'radius', 5.0, { radius: 4.0 });
    const node = useGraphStore.getState().nodes.find((n) => n.id === 'nodeA');
    expect((node?.data as { params?: { radius?: number } })?.params?.radius).toBeCloseTo(5.0, 3);
    doRehearsal('stop-live');
  });
});
