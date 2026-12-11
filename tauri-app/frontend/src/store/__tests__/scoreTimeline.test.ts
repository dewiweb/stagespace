/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach } from 'vitest';
import { useScoreStore, clipLaneIds, scoreTransportEndMs, GLOBALFX_LANE, MODULATION_LANE, CONDUCTOR_LANE, OSC_LANE, SPATIALFX_LANE } from '../useScoreStore';
import { resolveScoreClips, cueCoverage, parseOscArgs } from '../../utils/scoreResolve';
import { useGraphStore, getInvokeCalls, clearInvokeCalls, resetStore } from './testHelpers';
import { usePoseStore } from '../usePoseStore';
import { useCuelistStore } from '../useCuelistStore';

// S2/S3 — document du séquenceur + résolution clips → payloads
// backend. Les lanes sont les objets : clip.trackIds = couverture
// (assignation effective pour les slots, dérivée pour les cues) ;
// laneStates = overrides mute/mode par lane dérivée.

const slot = (id: string, name = id, trackIds = [1]) =>
  ({
    id, name, oscIndex: 1, templateId: 'circle',
    graphJson: null, signalGraph: null, trackIds,
    movementId: null, isPreview: false,
  }) as never;

describe('score timeline (S2/S3 — lanes objets)', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    useScoreStore.getState().clearScore();
    useGraphStore.setState({
      manualOscIds: [1, 2, 3, 4],
      moveSlots: [slot('s1', 'Orbe'), slot('s2', 'Duo', [2, 3])],
    } as never);
    useCuelistStore.setState({
      cues: [{ id: 7, cue_number: '1', name: 'Ouverture', moves: [] }],
    } as never);
  });

  it('addClip/moveClip/resizeClip/removeClip sur le document', () => {
    const st = useScoreStore.getState();
    const c = st.addClip({ type: 'slot', slotId: 's1' }, 2000, { durationMs: 10_000, trackIds: [1] });
    expect(useScoreStore.getState().clips).toHaveLength(1);
    expect(c.trackIds).toEqual([1]);

    useScoreStore.getState().moveClip(c.id, -500);
    expect(useScoreStore.getState().clips[0].startMs).toBe(0); // clamp ≥0
    useScoreStore.getState().moveClip(c.id, 4500);
    expect(useScoreStore.getState().clips[0].startMs).toBe(4500);

    useScoreStore.getState().resizeClip(c.id, 8000);
    expect(useScoreStore.getState().clips[0].durationMs).toBe(8000);

    useScoreStore.getState().removeClip(c.id);
    expect(useScoreStore.getState().clips).toHaveLength(0);
  });

  it('clipLaneIds — slot → lanes objets ; barrières → conductor', () => {
    const st = useScoreStore.getState();
    const c = st.addClip({ type: 'slot', slotId: 's2' }, 0, { trackIds: [2, 3] });
    expect(clipLaneIds(c)).toEqual(['obj-2', 'obj-3']);
    const marker = st.addClip({ type: 'panic' }, 5000);
    expect(clipLaneIds(marker)).toEqual([CONDUCTOR_LANE]);
    // Une cue est une barrière globale : lane conductor quelle que
    // soit sa couverture (le blast radius est rendu ailleurs).
    const cue = st.addClip({ type: 'cue', cueId: '7' }, 8000, { trackIds: [1, 2] });
    expect(clipLaneIds(cue)).toEqual([CONDUCTOR_LANE]);
  });

  it('playScore résout → score_timeline_load + play, lanes émises', async () => {
    const st = useScoreStore.getState();
    st.addClip({ type: 'slot', slotId: 's2' }, 0, { durationMs: 5000, trackIds: [2, 3] });
    st.addClip({ type: 'cue', cueId: '7' }, 12_000, { trackIds: [1] });
    st.addClip({ type: 'stopAll' }, 30_000);
    await useScoreStore.getState().playScore();
    const calls = getInvokeCalls().map((c) => c.cmd);
    expect(calls).toContain('score_timeline_load');
    expect(calls).toContain('score_timeline_play');
    const load = getInvokeCalls().find((c) => c.cmd === 'score_timeline_load');
    const clips = load?.args?.clips as { lanes: { id: string }[]; payload: { kind: string } }[];
    expect(clips).toHaveLength(3);
    expect(clips.map((c) => c.payload.kind)).toEqual(['Slot', 'Cue', 'StopAll']);
    expect(clips[0].lanes.map((l) => l.id)).toEqual(['obj-2', 'obj-3']);
    expect(clips[1].lanes.map((l) => l.id)).toEqual([CONDUCTOR_LANE]);
    expect(clips[2].lanes.map((l) => l.id)).toEqual([CONDUCTOR_LANE]);
    expect(useScoreStore.getState().playing).toBe(true);
  });

  it('résolution : lane mutée filtre la couverture, refs perdues rapportées', async () => {
    const st = useScoreStore.getState();
    st.addClip({ type: 'slot', slotId: 's2' }, 0, { durationMs: 1000, trackIds: [2, 3] });
    st.addClip({ type: 'slot', slotId: 's1' }, 0, { durationMs: 1000, trackIds: [2] });
    st.addClip({ type: 'cue', cueId: '999' }, 1000, { trackIds: [1] }); // cue inexistante
    // Lane obj-2 mutée : s2 perd l'objet 2 (reste obj-3), s1 devient vide → skippé.
    useScoreStore.getState().toggleLaneMute('obj-2');
    const { clips, errors } = await resolveScoreClips(useScoreStore.getState());
    expect(clips.map((c) => c.payload.kind)).toEqual(['Slot']);
    expect(clips[0].lanes.map((l) => l.id)).toEqual(['obj-3']);
    expect(errors).toHaveLength(1); // cue 999 → erreur rapportée
    useScoreStore.getState().toggleLaneMute('obj-2');
    const r2 = await resolveScoreClips(useScoreStore.getState());
    expect(r2.clips).toHaveLength(2);
  });

  it('conductor mutée → barrières skippées ; globalfx mutée → courbes non envoyées', async () => {
    const st = useScoreStore.getState();
    st.addClip({ type: 'slot', slotId: 's1' }, 0, { durationMs: 1000, trackIds: [1] });
    st.addClip({ type: 'stopAll' }, 5_000);
    st.setLaneCurve(GLOBALFX_LANE, 'speed', [{ t: 0, v: 1 }, { t: 5000, v: 2 }]);
    st.setLaneCurve(MODULATION_LANE, '/score/energy', [{ t: 0, v: 0 }, { t: 5000, v: 1 }]);
    // Barrières gouvernées par la lane conductor (pas globalfx).
    useScoreStore.getState().toggleLaneMute(CONDUCTOR_LANE);
    useScoreStore.getState().toggleLaneMute(GLOBALFX_LANE);
    const { clips } = await resolveScoreClips(useScoreStore.getState());
    expect(clips.map((c) => c.payload.kind)).toEqual(['Slot']);
    await useScoreStore.getState().playScore();
    const load = getInvokeCalls().find((c) => c.cmd === 'score_timeline_load');
    expect(load?.args?.globalFxCurves).toEqual({});
    // Lane modulation non mutée → ses courbes passent.
    expect(load?.args?.modulationCurves).toEqual({
      '/score/energy': [{ t: 0, v: 0 }, { t: 5000, v: 1 }],
    });
  });


  it('pose — payload référentiel résolu, gouverné par la lane conductor', async () => {
    const st = useScoreStore.getState();
    st.addClip({ type: 'pose', name: 'line-up', mode: 'goto', duration: 3, easing: 'smooth' }, 0);
    st.addClip({ type: 'pose', name: 'line-up', mode: 'snap' }, 2000);
    st.addClip({ type: 'pose', name: 'finale', mode: 'morph', fromPose: 'line-up', duration: 4 }, 4000);
    const { clips, errors } = await resolveScoreClips(useScoreStore.getState());
    expect(errors).toHaveLength(0);
    expect(clips.map((c) => c.payload.kind)).toEqual(['Pose', 'Pose', 'Pose']);
    // payload référentiel — le nom voyage, aucune position cuite
    const d = clips[0].payload.data as Record<string, unknown>;
    expect(d.name).toBe('line-up');
    expect(d.mode).toBe('goto');
    expect(d.duration).toBe(3);
    expect(clips[1].lanes.map((l) => l.id)).toEqual(['conductor']);
    const m = clips[2].payload.data as Record<string, unknown>;
    expect(m.from_pose).toBe('line-up');
    // conductor mutée → clips posé skippés comme les autres barrières
    useScoreStore.getState().toggleLaneMute(CONDUCTOR_LANE);
    const r2 = await resolveScoreClips(useScoreStore.getState());
    expect(r2.clips).toHaveLength(0);
  });

  it('pose — couverture dérivée live de la distribution (blast radius)', async () => {
    // La couverture effective d'un clip pose suit le contenu COURANT de
    // la pose (référentiel) : c'est elle qui projette l'appartenance sur
    // les lanes objet. Morph : c'est la cible B qui distribue, pas A.
    usePoseStore.setState({
      poses: [
        { name: 'line-up', positions: { 1: [0, 0, 0], 3: [1, 0, 0] } },
        { name: 'finale', positions: { 2: [0, 1, 0] } },
      ],
    });
    const { effectiveTrackIds } = await import('../../utils/scoreResolve');
    const mk = (ref: object) => ({ id: 'x', startMs: 0, lanes: [], ref } as never);
    expect(effectiveTrackIds(mk({ type: 'pose', name: 'line-up', mode: 'snap' }))).toEqual([1, 3]);
    // morph → distribution de la CIBLE (finale), pas de la source
    expect(effectiveTrackIds(mk({ type: 'pose', name: 'finale', mode: 'morph', fromPose: 'line-up' }))).toEqual([2]);
    // pose supprimée/inconnue → vide (la validation la signale)
    expect(effectiveTrackIds(mk({ type: 'pose', name: 'inconnue', mode: 'snap' }))).toEqual([]);
    // référentiel : l'édition de la pose déplace la couverture
    usePoseStore.setState({
      poses: [{ name: 'line-up', positions: { 1: [0, 0, 0], 3: [1, 0, 0], 5: [2, 0, 0] } }],
    });
    expect(effectiveTrackIds(mk({ type: 'pose', name: 'line-up', mode: 'goto' }))).toEqual([1, 3, 5]);
  });

  it('stopScore → score_timeline_stop + playing false', () => {
    useScoreStore.setState({ playing: true });
    useScoreStore.getState().stopScore();
    expect(getInvokeCalls().map((c) => c.cmd)).toContain('score_timeline_stop');
    expect(useScoreStore.getState().playing).toBe(false);
  });

  it('repeatEveryMs (copies du pattern) est propagé à la résolution', async () => {
    const st = useScoreStore.getState();
    const c = st.addClip({ type: 'slot', slotId: 's1' }, 0, { durationMs: 10_000, trackIds: [1] });
    useScoreStore.getState().setClipRepeat(c.id, 2_000);
    const { clips } = await resolveScoreClips(useScoreStore.getState());
    expect(clips[0].repeat_every_ms).toBe(2000);
    expect(clips[0].duration_ms).toBe(10_000);
  });

  it('duplicateClip — copie indépendante décalée, couverture copiée', () => {
    const st = useScoreStore.getState();
    const c = st.addClip({ type: 'slot', slotId: 's2' }, 1000, { durationMs: 4000, trackIds: [2, 3] });
    useScoreStore.getState().duplicateClip(c.id);
    const clips = useScoreStore.getState().clips;
    expect(clips).toHaveLength(2);
    const copy = clips[1];
    expect(copy.id).not.toBe(c.id);
    expect(copy.startMs).toBe(5000); // 1000 + durée 4000
    expect(copy.ref).toEqual(c.ref);
    expect(copy.trackIds).toEqual([2, 3]);
    // Copie indépendante : réassigner l'une ne touche pas l'autre.
    useScoreStore.getState().setClipTrackIds(copy.id, [4]);
    expect(useScoreStore.getState().clips[0].trackIds).toEqual([2, 3]);
    expect(useScoreStore.getState().clips[1].trackIds).toEqual([4]);
  });

  it('setClipFades — fades clip-local propagés à la résolution', async () => {
    const st = useScoreStore.getState();
    const c = st.addClip({ type: 'slot', slotId: 's1' }, 0, { durationMs: 5000, trackIds: [1] });
    useScoreStore.getState().setClipFades(c.id, 1500, 3000);
    const doc = useScoreStore.getState().clips[0];
    expect(doc.fadeInMs).toBe(1500);
    expect(doc.fadeOutMs).toBe(3000);
    const { clips } = await resolveScoreClips(useScoreStore.getState());
    expect(clips[0].fade_in_ms).toBe(1500);
    expect(clips[0].fade_out_ms).toBe(3000);
    // undefined → héritage du slot (pas de champ à la résolution).
    useScoreStore.getState().setClipFades(c.id, undefined, undefined);
    const r2 = await resolveScoreClips(useScoreStore.getState());
    expect(r2.clips[0].fade_in_ms).toBeUndefined();
    expect(r2.clips[0].fade_out_ms).toBeUndefined();
  });

  it('lane mode — stacked par lane propagé sur le wire, exclusive défaut', async () => {
    const st = useScoreStore.getState();
    st.addClip({ type: 'slot', slotId: 's2' }, 0, { durationMs: 5000, trackIds: [2, 3] });
    let { clips } = await resolveScoreClips(useScoreStore.getState());
    expect(clips[0].lanes.every((l) => !l.stacked)).toBe(true);
    // obj-2 stacked uniquement → le flag ne suit que cette lane.
    useScoreStore.getState().setLaneMode('obj-2', 'stacked');
    ({ clips } = await resolveScoreClips(useScoreStore.getState()));
    expect(clips[0].lanes).toEqual([{ id: 'obj-2', stacked: true }, { id: 'obj-3' }]);
    useScoreStore.getState().setLaneMode('obj-2', 'exclusive');
    ({ clips } = await resolveScoreClips(useScoreStore.getState()));
    expect(clips[0].lanes.every((l) => !l.stacked)).toBe(true);
  });

  it('setClipCurve — courbes clip-scoped propagées à la résolution', async () => {
    const st = useScoreStore.getState();
    const c = st.addClip({ type: 'slot', slotId: 's1' }, 0, { durationMs: 5000, trackIds: [1] });
    st.setClipCurve(c.id, 'speed', [
      { t: 2_000, v: 2 }, { t: 0, v: 1 }, // volontairement non trié
    ]);
    // Keyframes triés par t au store.
    expect(useScoreStore.getState().clips[0].curves?.speed).toEqual([
      { t: 0, v: 1 }, { t: 2_000, v: 2 },
    ]);
    const { clips } = await resolveScoreClips(useScoreStore.getState());
    expect(clips[0].curves?.speed).toHaveLength(2);
    st.setClipCurve(c.id, 'speed', undefined);
    const r2 = await resolveScoreClips(useScoreStore.getState());
    expect(r2.clips[0].curves).toBeUndefined();
  });

  it('cueCoverage — union scope + moves + positions, obj→track_id', () => {
    const cue = {
      track_indices: [0],
      moves: [{ track_indices: [2, 0] }],
      manual_positions: { '3': [0, 0, 0] },
    };
    // obj 0,2,3 → track_ids 1,3,4 via manualOscIds [1,2,3,4].
    expect(cueCoverage(cue as never, [1, 2, 3, 4])).toEqual([1, 3, 4]);
    // obj hors de la liste → ignoré.
    expect(cueCoverage({ track_indices: [0, 9] } as never, [1, 2])).toEqual([1]);
  });

  it('loop region — setLoop stocke + playScore envoie set_loop au backend', async () => {
    const st = useScoreStore.getState();
    st.addClip({ type: 'slot', slotId: 's1' }, 0, { durationMs: 5000, trackIds: [1] });
    useScoreStore.getState().setLoop(2000, 30_000);
    const s = useScoreStore.getState();
    expect(s.loopStartMs).toBe(2000);
    expect(s.loopEndMs).toBe(30_000);
    await useScoreStore.getState().playScore();
    const setLoopCall = getInvokeCalls().find((c) => c.cmd === 'score_timeline_set_loop');
    expect(setLoopCall?.args).toEqual({ startMs: 2000, endMs: 30_000 });
    // Désarmement → null/null (pas de region).
    useScoreStore.getState().setLoop(undefined, undefined);
    const disarm = getInvokeCalls().filter((c) => c.cmd === 'score_timeline_set_loop').pop();
    expect(disarm?.args).toEqual({ startMs: null, endMs: null });
  });
});

describe('déliage + split (édition)', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    useScoreStore.getState().clearScore();
    useGraphStore.setState({
      manualOscIds: [1, 2, 3, 4],
      moveSlots: [slot('s1', 'Orbe'), slot('s2', 'Duo', [2, 3])],
    } as never);
    useCuelistStore.setState({ cues: [] } as never);
  });

  it('Détacher T<n> — override sur l\'original, nouveau clip même ref', async () => {
    const { detachLaneFromClip } = await import('../../utils/scoreDetach');
    const st = useScoreStore.getState();
    const c = st.addClip({ type: 'slot', slotId: 's2' }, 1000, { durationMs: 5000 });
    expect(detachLaneFromClip(c.id, 2, false)).toBe(true);
    const clips = useScoreStore.getState().clips;
    const orig = clips.find((x) => x.id === c.id)!;
    const fresh = clips.find((x) => x.id !== c.id)!;
    expect(orig.trackIds).toEqual([3]);
    expect(fresh.trackIds).toEqual([2]);
    expect(fresh.ref).toEqual(c.ref);
    expect(fresh.startMs).toBe(1000);
    // Mono-piste → no-op ; cue → no-op.
    expect(detachLaneFromClip(fresh.id, 2, false)).toBe(false);
    const cue = st.addClip({ type: 'cue', cueId: '7' }, 0, {});
    expect(detachLaneFromClip(cue.id, 1, false)).toBe(false);
  });

  it('Détacher T<n> → nouveau move : clone en banque, clip en suivi live', async () => {
    const { detachLaneFromClip } = await import('../../utils/scoreDetach');
    const st = useScoreStore.getState();
    const c = st.addClip({ type: 'slot', slotId: 's2' }, 0, { durationMs: 5000 });
    const nSlots = useGraphStore.getState().moveSlots.length;
    expect(detachLaneFromClip(c.id, 3, true)).toBe(true);
    const slots = useGraphStore.getState().moveSlots;
    expect(slots.length).toBe(nSlots + 1);
    const clone = slots.find((s) => s.name.includes('▸ T3'))!;
    expect(clone.trackIds).toEqual([3]);
    const fresh = useScoreStore.getState().clips.find((x) => x.id !== c.id)!;
    expect(fresh.ref).toEqual({ type: 'slot', slotId: clone.id });
    expect(fresh.trackIds).toBeUndefined();
  });

  it('makeClipUnique — clone + repoint, mode suivi préservé', async () => {
    const { makeClipUnique, sharedClipCount } = await import('../../utils/scoreDetach');
    const st = useScoreStore.getState();
    const c = st.addClip({ type: 'slot', slotId: 's1' }, 0, {});
    const c2 = st.addClip({ type: 'slot', slotId: 's1' }, 5000, {});
    expect(sharedClipCount(c.ref)).toBe(2);
    const id = makeClipUnique(c.id)!;
    expect(id).toBeTruthy();
    const clips = useScoreStore.getState().clips;
    expect(clips[0].ref).toEqual({ type: 'slot', slotId: id });
    expect(clips[0].trackIds).toBeUndefined();
    // L'autre clip garde l'entité d'origine.
    expect(clips.find((x) => x.id === c2.id)!.ref).toEqual(c2.ref);
    expect(sharedClipCount(c2.ref)).toBe(1);
  });

  it('makeClipUnique sur cue — clone en cuelist, clip repointé', async () => {
    const { makeClipUnique } = await import('../../utils/scoreDetach');
    useCuelistStore.setState({
      cues: [{ id: 'q1', name: 'Ouverture', cue_number: '1', moves: [], track_indices: [0, 1] }] as never,
    });
    const st = useScoreStore.getState();
    const c1 = st.addClip({ type: 'cue', cueId: 'q1' }, 1000, {});
    const c2 = st.addClip({ type: 'cue', cueId: 'q1' }, 5000, {});
    const newId = makeClipUnique(c1.id)!;
    expect(newId).toBeTruthy();
    const cues = useCuelistStore.getState().cues;
    expect(cues).toHaveLength(2);
    expect(cues[1].name).toBe('Ouverture copy');
    expect(cues[1].cue_number).toBeNull();
    // Clone inséré après la source ; c1 repointé, c2 garde l'originale.
    const clips = useScoreStore.getState().clips;
    expect(clips[0].ref).toEqual({ type: 'cue', cueId: newId });
    expect(clips.find((x) => x.id === c2.id)!.ref).toEqual({ type: 'cue', cueId: 'q1' });
  });

  it('splitClip — deux parties, fades externes, courbes re-basées', () => {
    const st = useScoreStore.getState();
    const c = st.addClip({ type: 'slot', slotId: 's1' }, 1000, { durationMs: 4000, trackIds: [1] });
    useScoreStore.getState().setClipCurve(c.id, 'speed', [{ t: 0, v: 1 }, { t: 3000, v: 2 }]);
    useScoreStore.getState().setClipFades(c.id, 500, 800);
    useScoreStore.getState().splitClip(c.id, 3000);
    const clips = useScoreStore.getState().clips;
    expect(clips).toHaveLength(2);
    const left = clips.find((x) => x.id === c.id)!;
    const right = clips.find((x) => x.id !== c.id)!;
    expect(left.durationMs).toBe(2000);
    expect(left.fadeInMs).toBe(500);
    expect(left.fadeOutMs).toBeUndefined();
    expect(left.curves?.speed).toEqual([{ t: 0, v: 1 }]);
    expect(right.startMs).toBe(3000);
    expect(right.durationMs).toBe(2000);
    expect(right.fadeInMs).toBeUndefined();
    expect(right.fadeOutMs).toBe(800);
    expect(right.curves?.speed).toEqual([{ t: 1000, v: 2 }]); // t relatif re-basé
    // Hors fenêtre → no-op ; cue → no-op.
    useScoreStore.getState().splitClip(left.id, 999);
    useScoreStore.getState().splitClip(left.id, 3500);
    expect(useScoreStore.getState().clips).toHaveLength(2);
  });
});

describe('flatten cue → clips (explosion)', () => {
  const mv = (id: string, name: string, trackIndices: number[], extra = {}) => ({
    id, name, graph_json: { nodes: [], edges: [] }, signal_graph: null,
    osc_ids: [], track_indices: trackIndices, is_preview: false,
    duration: 6, loop_mode: 'loop', direction: 'forward',
    fade_in: 0.8, fade_out: 1.2, end_mode: null, anchor_mode: null,
    anchor_target: null, ...extra,
  });

  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    useScoreStore.getState().clearScore();
    useGraphStore.setState({
      manualOscIds: [1, 2, 3, 4],
      moveSlots: [slot('s1', 'Orbe')],
    } as never);
    useCuelistStore.setState({
      cues: [{
        id: 'c1', name: 'Ouverture', cue_number: '1', description: '',
        mode: 'Full', track_indices: [],
        moves: [
          mv('m1', 'Spirale', [0, 2], { end_mode: 'hold', anchor_mode: 'current' }),
          mv('m2', 'Essaim', [1], { duration: 3, loop_mode: 'oneshot', direction: 'ping_pong' }),
        ],
        macros: { speed: 1.5, scale: 2, shift_x: 0, shift_y: 0, shift_z: 0, yaw: 90, pitch: 0, roll: 0 },
        spatial_macros: { radius_scale: 1.4, height_offset: 0.2 },
        signal_graph: { nodes: [{ id: 'n1' }], edges: [] },
        global_graph: { nodes: [{ id: 'g1' }], edges: [] },
        manual_positions: { 0: [1, 2, 3], 2: [0, 1, 0] },
        object_channels: { 0: { spread: 45, yaw: 30 }, 2: { gain: 0.8 } },
        osc_mappings: null,
        channel_modulations: [
          { object: null, source: 'Speed', channel: 'Spread', scale: 1.5, offset: 0, min: null, max: null, listener: [0, 0, 0] },
        ],
        zones: [
          { shape: { shape: 'sphere', center: [0, 0, 0], radius: 3 }, falloff: 1, channels: {}, objects: null, enabled: true, effect: { kind: 'repel', strength: 1 } },
        ],
        per_track_depths: [0.7, 1.0, 0.4, 1.0], active_move_ids: [],
      }] as never,
    });
  });

  it('moves→slots+clips suivis, macros→GLOBALFX, skipped rapportés, cue intacte', async () => {
    const { flattenCueClip } = await import('../../utils/scoreFlatten');
    const st = useScoreStore.getState();
    const cueClip = st.addClip({ type: 'cue', cueId: 'c1' }, 12000, {});
    const r = flattenCueClip(cueClip.id)!;
    expect(r.movedClips).toBe(7); // 2 slots + positions + modGraph + postGraph + chanMods + zones
    expect(r.macroKeys).toBe(10 + 4 + 3); // 8 macros + 2 spatial + 4 depths + 3 channels
    expect(r.skipped).toEqual([]);

    // Clip cue remplacé par l'arrangement à t0 — slots en suivi live.
    const clips = useScoreStore.getState().clips;
    expect(clips.find((c) => c.ref.type === 'cue')).toBeUndefined();
    expect(clips).toHaveLength(7);
    expect(clips.every((c) => c.startMs === 12000)).toBe(true);
    expect(clips.filter((c) => c.ref.type === 'slot').every((c) => c.trackIds === undefined)).toBe(true);

    // manual_positions (obj_index) → clip positions en track_id.
    const posClip = clips.find((c) => c.ref.type === 'positions')!;
    expect(posClip.ref).toEqual({ type: 'positions', positions: { 1: [1, 2, 3], 3: [0, 1, 0] } });
    // signal_graph → clip modGraph portant le graphe.
    const modClip = clips.find((c) => c.ref.type === 'modGraph')!;
    expect((modClip.ref as { graph: { nodes: unknown[] } }).graph.nodes).toHaveLength(1);
    // global_graph → clip postGraph sur SPATIALFX (zones/modulations
    // déclaratives + stratégie re-extraites au tir par le backend).
    const postClip = clips.find((c) => c.ref.type === 'postGraph')!;
    expect((postClip.ref as { graph: { nodes: unknown[] } }).graph.nodes).toHaveLength(1);
    expect(clipLaneIds(postClip)).toEqual([SPATIALFX_LANE]);
    // Tables manuelles → clips-porteurs sur la même lane (disjointes
    // de la moitié déclarative portée par postGraph).
    const cue = useCuelistStore.getState().cues[0];
    const chanClip = clips.find((c) => c.ref.type === 'chanMods')!;
    expect(chanClip.ref).toEqual({ type: 'chanMods', modulations: cue.channel_modulations });
    expect(clipLaneIds(chanClip)).toEqual([SPATIALFX_LANE]);
    const zonesClip = clips.find((c) => c.ref.type === 'zones')!;
    expect(zonesClip.ref).toEqual({ type: 'zones', zones: cue.zones });

    // Slots matérialisés : obj_index → track_id, props du snapshot.
    const slots = useGraphStore.getState().moveSlots;
    const spirale = slots.find((s) => s.name === 'Ouverture·Spirale')!;
    expect(spirale.trackIds).toEqual([1, 3]);
    expect(spirale.endMode).toBe('hold');
    expect(spirale.anchorMode).toBe('current');
    const essaim = slots.find((s) => s.name === 'Ouverture·Essaim')!;
    expect(essaim.loopMode).toBe('oneshot');
    expect(essaim.direction).toBe('ping_pong');
    const slotClips = clips.filter((c) => c.ref.type === 'slot');
    expect(slotClips[0].durationMs).toBe(6000);
    // Les clips slot pointent les slots matérialisés.
    const ids = new Set(slots.map((s) => s.id));
    expect(slotClips.every((c) => c.ref.type === 'slot' && ids.has(c.ref.slotId))).toBe(true);

    // Macros → keyframes GLOBALFX à l'instant du clip.
    const gfx = useScoreStore.getState().globalFxCurves!;
    expect(gfx.speed).toContainEqual({ t: 12000, v: 1.5 });
    expect(gfx.yaw).toEqual([{ t: 12000, v: 90 }]);
    expect(gfx.radius_scale).toEqual([{ t: 12000, v: 1.4 }]);
    expect(gfx.height_offset).toEqual([{ t: 12000, v: 0.2 }]);

    // per_track_depths/object_channels (obj_index) → courbes des lanes
    // objet en track_id — résolues en obj_index au load.
    const oc = useScoreStore.getState().objectCurves!;
    expect(oc['obj-1'].depth).toEqual([{ t: 12000, v: 0.7 }]);
    expect(oc['obj-3'].depth).toEqual([{ t: 12000, v: 0.4 }]);
    expect(oc['obj-1'].spread).toEqual([{ t: 12000, v: 45 }]);
    expect(oc['obj-1'].yaw).toEqual([{ t: 12000, v: 30 }]);
    expect(oc['obj-3'].gain).toEqual([{ t: 12000, v: 0.8 }]);

    // La cue d'origine est intacte — flatten non destructif.
    expect(useCuelistStore.getState().cues[0].moves).toHaveLength(2);
  });

  it('snapshot vide → clip conservé, rapport honnête', async () => {
    const { flattenCueClip, reportFlatten } = await import('../../utils/scoreFlatten');
    useCuelistStore.setState({
      cues: [
        { id: 'empty', name: 'Stop', moves: [], macros: null, signal_graph: null,
          spatial_macros: null, manual_positions: {}, object_channels: null,
          osc_mappings: null, zones: null, per_track_depths: [] },
        // Catégorie non matérialisable seule (osc_mappings — config
        // OSC-IN, pas d'entité timeline) → warning + clip conservé.
        { id: 'maps-only', name: 'Mappings', moves: [], macros: null, signal_graph: null,
          spatial_macros: null, manual_positions: {}, object_channels: null,
          osc_mappings: [{}], zones: null, per_track_depths: [] },
      ] as never,
    });
    const cueClip = useScoreStore.getState().addClip({ type: 'cue', cueId: 'empty' }, 5000, {});
    const r = flattenCueClip(cueClip.id)!;
    expect(r.movedClips).toBe(0);
    expect(reportFlatten(r).kind).toBe('info');
    const zClip = useScoreStore.getState().addClip({ type: 'cue', cueId: 'maps-only' }, 8000, {});
    const rz = flattenCueClip(zClip.id)!;
    const repz = reportFlatten(rz);
    expect(repz.kind).toBe('warning');
    expect(repz.message).toContain('osc_mappings');
    expect(useScoreStore.getState().clips.find((c) => c.id === zClip.id)).toBeTruthy();
    // Le clip cue survit — supprimer la seule représentation serait
    // une perte d'information.
    expect(useScoreStore.getState().clips.find((c) => c.id === cueClip.id)).toBeTruthy();
  });

  it('no-op : clip non-cue ou cue introuvable', async () => {
    const { flattenCueClip } = await import('../../utils/scoreFlatten');
    const st = useScoreStore.getState();
    const s = st.addClip({ type: 'slot', slotId: 's1' }, 0, {});
    expect(flattenCueClip(s.id)).toBeUndefined();
    const orphan = st.addClip({ type: 'cue', cueId: 'nope' }, 0, {});
    expect(flattenCueClip(orphan.id)).toBeUndefined();
  });

  it('objectCurves : lanes objet → obj_index, mutées/non patchées skippées', async () => {
    const st = useScoreStore.getState();
    // track_id 1 → obj 0, track_id 3 → obj 2 (manualOscIds [1,2,3,4]).
    st.setLaneCurve('obj-1', 'depth', [{ t: 0, v: 0.7 }, { t: 2000, v: 1 }]);
    st.setLaneCurve('obj-1', 'spread', [{ t: 500, v: 45 }]);
    st.setLaneCurve('obj-3', 'gain', [{ t: 0, v: 0.8 }]);
    st.setLaneCurve('obj-9', 'depth', [{ t: 0, v: 0.5 }]); // non patchée
    st.setLaneCurve('obj-2', 'depth', [{ t: 0, v: 0.9 }]); // mutée
    useScoreStore.getState().toggleLaneMute('obj-2');
    st.addClip({ type: 'slot', slotId: 's1' }, 0, { durationMs: 1000, trackIds: [1] });
    const { objectCurves } = await resolveScoreClips(useScoreStore.getState());
    expect(objectCurves).toEqual({
      0: { depth: [{ t: 0, v: 0.7 }, { t: 2000, v: 1 }], spread: [{ t: 500, v: 45 }] },
      2: { gain: [{ t: 0, v: 0.8 }] },
    });
  });

  it('spatialFxCurves : lane mutée → vidée au load ; clés mod:*/zone:*', async () => {
    const st = useScoreStore.getState();
    st.setLaneCurve(SPATIALFX_LANE, 'ksmooth', [{ t: 0, v: 0.9 }]);
    st.setLaneCurve(SPATIALFX_LANE, 'zone:entree:falloff', [{ t: 1000, v: 3 }]);
    st.setLaneCurve(SPATIALFX_LANE, 'mod:speed>spread:scale', [{ t: 0, v: 4 }]);
    expect(useScoreStore.getState().spatialFxCurves).toEqual({
      ksmooth: [{ t: 0, v: 0.9 }],
      'zone:entree:falloff': [{ t: 1000, v: 3 }],
      'mod:speed>spread:scale': [{ t: 0, v: 4 }],
    });
    // modRuleKey — même format que le parsing backend
    // (`<src>><ch>[@<obj>]`, aliases from_str).
    const { modRuleKey, spatialFxParamDefsOf } = await import('../../components/score/scoreParams');
    expect(modRuleKey({ source: 'Speed', channel: 'Spread', object: null })).toBe('speed>spread');
    expect(modRuleKey({ source: 'AngularSpeed', channel: 'Yaw', object: 2 })).toBe('angvel>yaw@2');
    // Les defs dérivent des clips-porteurs installés + ksmooth.
    st.addClip({ type: 'zones', zones: [{ name: 'entree', shape: { shape: 'sphere', center: [0, 0, 0], radius: 3 }, falloff: 1, channels: {}, objects: null, enabled: true, effect: { kind: 'repel', strength: 1 } } as never] }, 0, {});
    st.addClip({ type: 'chanMods', modulations: [{ object: null, source: 'Speed', channel: 'Spread', scale: 1.5, offset: 0, min: null, max: null, listener: [0, 0, 0] } as never] }, 0, {});
    const ids = spatialFxParamDefsOf(useScoreStore.getState().clips, {}).map((d) => d.id);
    expect(ids).toEqual(expect.arrayContaining([
      'ksmooth', 'zone:entree:falloff', 'zone:entree:strength', 'zone:entree:enabled',
      'mod:speed>spread:scale', 'mod:speed>spread:min',
    ]));
    // Les clips spatialfx sont gouvernés par leur lane (mute → skip).
    useScoreStore.getState().toggleLaneMute(SPATIALFX_LANE);
    const { clips: resolved } = await resolveScoreClips(useScoreStore.getState());
    expect(resolved).toHaveLength(0);
  });

  it('événements conductor — gesture/park/unpark/throw/manualClear/attention', async () => {
    const st = useScoreStore.getState();
    // Gesture : global, strength dans le payload.
    st.addClip({ type: 'gesture', name: 'explode', strength: 4 }, 1000);
    // Park couverture gelée → cibles explicites (track → obj).
    st.addClip({ type: 'park' }, 2000, { trackIds: [2, 4] });
    // Park suivi (undefined) → tout le patch non muté.
    st.addClip({ type: 'park' }, 2500);
    // Unpark suivi → tout le patch non muté, matérialisé (jamais un []
    // ambigu — le backend lirait "clear_parked global").
    st.addClip({ type: 'unpark' }, 3000);
    // Unpark gelé → ces objets.
    st.addClip({ type: 'unpark' }, 3500, { trackIds: [3] });
    // Throw — vélocité + cibles.
    st.addClip({ type: 'throw', vel: [0, 5, 0] }, 4000, { trackIds: [1, 2] });
    // ManualClear suivi → tout le patch, matérialisé.
    st.addClip({ type: 'manualClear' }, 5000);
    // Attention — 1er objet couvert = survivant ; vide = release.
    st.addClip({ type: 'attention' }, 6000, { trackIds: [3] });
    st.addClip({ type: 'attention' }, 7000);

    const { clips } = await resolveScoreClips(useScoreStore.getState());
    expect(clips.map((c) => c.payload)).toEqual([
      { kind: 'Gesture', data: { name: 'explode', strength: 4 } },
      // track 2 → obj 1, track 4 → obj 3 (manualOscIds [1,2,3,4])
      { kind: 'Park', data: { objects: [1, 3] } },
      { kind: 'Park', data: { objects: [0, 1, 2, 3] } },
      { kind: 'Unpark', data: { objects: [0, 1, 2, 3] } },
      { kind: 'Unpark', data: { objects: [2] } },
      { kind: 'Throw', data: { objects: [0, 1], vel: [0, 5, 0] } },
      { kind: 'ManualClear', data: { objects: [0, 1, 2, 3] } },
      { kind: 'Attention', data: { obj: 2 } },
      { kind: 'Attention', data: { obj: null } },
    ]);
    // Tous sur la lane conductor.
    expect(clips.every((c) => c.lanes.length === 1 && c.lanes[0].id === CONDUCTOR_LANE)).toBe(true);
  });

  it('événements conductor — mute conductor skippe ; lanes objet mutées excluent les cibles', async () => {
    const st = useScoreStore.getState();
    useScoreStore.getState().toggleLaneMute('obj-2'); // track 2 mutée
    st.addClip({ type: 'park' }, 0, { trackIds: [1, 2] });
    st.addClip({ type: 'throw', vel: [1, 0, 0] }, 0); // suivi = patch non muté
    // Couverture gelée ENTIÈREMENT mutée → le clip saute (jamais un []
    // que le backend lirait "release/clear global").
    st.addClip({ type: 'unpark' }, 0, { trackIds: [2] });
    st.addClip({ type: 'manualClear' }, 0, { trackIds: [2] });
    st.addClip({ type: 'attention' }, 0, { trackIds: [2] });
    const { clips } = await resolveScoreClips(useScoreStore.getState());
    // track 2 exclue des cibles (lane mutée = le score n'y touche pas).
    expect(clips[0].payload).toEqual({ kind: 'Park', data: { objects: [0] } });
    expect(clips[1].payload).toEqual({ kind: 'Throw', data: { objects: [0, 2, 3], vel: [1, 0, 0] } });
    expect(clips).toHaveLength(2); // unpark/manualClear/attention skippés
    // Mute conductor → tout l'événementiel saute.
    useScoreStore.getState().toggleLaneMute(CONDUCTOR_LANE);
    const { clips: muted } = await resolveScoreClips(useScoreStore.getState());
    expect(muted).toHaveLength(0);
  });
});

describe('score TC chase', () => {
  const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const cmds = () => getInvokeCalls().map((c) => c.cmd);

  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    useScoreStore.getState().clearScore();
    useScoreStore.getState().setTcChase(false);
    useGraphStore.setState({
      manualOscIds: [1, 2, 3, 4],
      moveSlots: [{
        id: 's1', name: 's1', oscIndex: 1, templateId: 'circle',
        graphJson: { nodes: [{ id: 'o', type: 'custom', position: { x: 0, y: 0 }, data: { label: 'Objects', type: 'Objects', params: {} } }], edges: [] },
        signalGraph: null, trackIds: [1], movementId: null, isPreview: false,
        macros: { speed: 1, scale: 1, shiftX: 0, shiftY: 0, shiftZ: 0, yaw: 0, pitch: 0, roll: 0 },
        fadeIn: 0.5, fadeOut: 0.5, phaseSpread: 0, assignments: [], audioMods: [],
        direction: 'forward', loopMode: 'loop', duration: 4,
      }],
    } as never);
    useScoreStore.getState().addClip({ type: 'slot', slotId: 's1' }, 0, { durationMs: 10_000 });
  });

  it('flag off → aucun effet', async () => {
    useScoreStore.getState().chaseTimecode(10);
    await settle(30);
    expect(cmds()).not.toContain('score_timeline_seek');
  });

  it('arrêté : premier paquet = locate (seek), pas de play', async () => {
    useScoreStore.getState().setTcChase(true);
    useScoreStore.getState().chaseTimecode(12.5);
    await settle(30);
    expect(cmds()).toContain('score_timeline_seek');
    expect(cmds()).not.toContain('score_timeline_play');
  });

  it('TC garé (même valeur répétée) → locate, jamais play', async () => {
    useScoreStore.getState().setTcChase(true);
    useScoreStore.getState().chaseTimecode(8);
    await settle(30);
    clearInvokeCalls();
    useScoreStore.getState().chaseTimecode(8);
    useScoreStore.getState().chaseTimecode(8);
    await settle(30);
    expect(cmds()).not.toContain('score_timeline_play');
  });

  it('TC qui roule → démarrage du transport à la position TC', async () => {
    useScoreStore.getState().setTcChase(true);
    useScoreStore.getState().chaseTimecode(5);
    useScoreStore.getState().chaseTimecode(5.2); // avance → rolling
    await settle(60);
    expect(cmds()).toContain('score_timeline_play');
    expect(useScoreStore.getState().playing).toBe(true);
  });

  it('en lecture : drift < deadband ignoré, soft → slew, locate → seek', async () => {
    useScoreStore.getState().setTcChase(true);
    useScoreStore.getState().chaseTimecode(0);
    useScoreStore.getState().chaseTimecode(0.1);
    await settle(60);
    clearInvokeCalls();
    // En production les events transport ré-ancrent le curseur live ;
    // le test reproduit ce contrat : mesurer = ancrer puis chaser.
    // Drift ~30 ms (dans le deadband) → rien.
    useScoreStore.getState()._setTransport(true, 100);
    useScoreStore.getState().chaseTimecode(0.13);
    await settle(30);
    expect(cmds()).not.toContain('score_timeline_seek');
    expect(cmds()).not.toContain('score_timeline_set_rate');
    // Drift soft (500 ms) → varispeed, JAMAIS de seek violent.
    useScoreStore.getState()._setTransport(true, 100);
    useScoreStore.getState().chaseTimecode(0.6);
    await settle(30);
    expect(cmds()).toContain('score_timeline_set_rate');
    expect(cmds()).not.toContain('score_timeline_seek');
    // Locate franc (30 s) → scrub violent, la bonne réponse.
    clearInvokeCalls();
    useScoreStore.getState()._setTransport(true, 100);
    useScoreStore.getState().chaseTimecode(30.8);
    await settle(30);
    expect(cmds()).toContain('score_timeline_seek');
  });

  it('loi proportionnelle : drift positif → rate > 1, négatif → rate < 1, borné ±15 %', async () => {
    useScoreStore.getState().setTcChase(true);
    useScoreStore.getState().chaseTimecode(0);
    useScoreStore.getState().chaseTimecode(0.1);
    await settle(60);
    clearInvokeCalls();
    // TC en avance de 100 ms → rate ≈ 1.1 (drift/1000).
    useScoreStore.getState()._setTransport(true, 100);
    useScoreStore.getState().chaseTimecode(0.2);
    await settle(30);
    const calls = getInvokeCalls().filter((c) => c.cmd === 'score_timeline_set_rate');
    expect(calls.length).toBeGreaterThan(0);
    const rate = (calls[calls.length - 1].args as { rate: number }).rate;
    expect(rate).toBeGreaterThan(1.05);
    expect(rate).toBeLessThan(1.15);
    // TC en retard (drift négatif) → rate < 1 — le transport ralentit.
    clearInvokeCalls();
    useScoreStore.getState()._setTransport(true, 900);
    useScoreStore.getState().chaseTimecode(0.35);
    await settle(30);
    const slow = getInvokeCalls().filter((c) => c.cmd === 'score_timeline_set_rate');
    expect(slow.length).toBeGreaterThan(0);
    expect((slow[slow.length - 1].args as { rate: number }).rate).toBeLessThan(1);
    // Cap ±15 % — jamais au-delà même à la borne du soft band.
    clearInvokeCalls();
    useScoreStore.getState()._setTransport(true, 0);
    useScoreStore.getState().chaseTimecode(1.9);
    await settle(30);
    const capped = getInvokeCalls().filter((c) => c.cmd === 'score_timeline_set_rate');
    expect(capped.length).toBeGreaterThan(0);
    expect(Math.abs((capped[capped.length - 1].args as { rate: number }).rate - 1)).toBeLessThanOrEqual(0.15 + 1e-9);
  });

  it('la dérive se mesure contre le curseur LIVE — le temps de lecture n\'est pas de la dérive', async () => {
    // Régression du bug structurel : cursorMs figé au play start → la
    // dérive apparente grandissait avec le temps de lecture, tout TC
    // cohérent finissait en seek violent permanent. Ici le TC avance
    // de concert avec le curseur réel — aucune correction ne doit
    // partir, même après des centaines de ms de lecture.
    useScoreStore.getState().setTcChase(true);
    useScoreStore.getState().chaseTimecode(0);
    useScoreStore.getState().chaseTimecode(0.1);
    await settle(60);
    clearInvokeCalls();
    // Ancre à 100 ms, puis TC cohérent (avance avec le mur) — répété
    // comme un vrai flux : la dérive reste ~0, jamais de slew ni seek.
    // Reset du rate hérité des tests précédents (module-level) — un
    // chase dans le deadband ramène la loi à 1.0, comme en production.
    useScoreStore.getState()._setTransport(true, 100);
    useScoreStore.getState().chaseTimecode(0.1);
    await settle(20);
    clearInvokeCalls();
    useScoreStore.getState()._setTransport(true, 100);
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) {
      const coherentTc = (100 + (performance.now() - t0)) / 1000;
      useScoreStore.getState().chaseTimecode(coherentTc);
      await settle(25);
    }
    expect(cmds()).not.toContain('score_timeline_seek');
    expect(cmds()).not.toContain('score_timeline_set_rate');
  });

  it('partition vide → pas de démarrage (pas de spam)', async () => {
    useScoreStore.getState().clearScore();
    useScoreStore.getState().setTcChase(true);
    useScoreStore.getState().chaseTimecode(1);
    useScoreStore.getState().chaseTimecode(1.5);
    await settle(60);
    expect(cmds()).not.toContain('score_timeline_play');
  });

  it('fin de contenu : TC qui roule AU-DELÀ ne relance pas le transport mort (boucle collapse→restart)', async () => {
    // Clip 0→10 s (EndMove à 10 s) — le transport backend meurt au
    // dernier événement (~10 s), durationMs=120 s est l'étendue
    // éditable, pas une borne de lecture.
    useScoreStore.getState().setTcChase(true);
    useScoreStore.getState().chaseTimecode(5);
    useScoreStore.getState().chaseTimecode(5.2);
    await settle(60);
    expect(cmds()).toContain('score_timeline_play');
    // Mort naturelle en fin de contenu — l'event backend a figé le
    // curseur au dernier événement.
    useScoreStore.getState()._setTransport(false, 10_000);
    clearInvokeCalls();
    // TC continue de rouler au-delà de la fin de contenu → aucun
    // nouveau playScore (sinon load/seek/play à chaque paquet TC).
    useScoreStore.getState().chaseTimecode(10.5);
    useScoreStore.getState().chaseTimecode(10.6);
    await settle(60);
    expect(cmds()).not.toContain('score_timeline_play');
    expect(useScoreStore.getState().playing).toBe(false);
    // Le curseur reste collé au TC (locate local, clampé à la durée).
    expect(useScoreStore.getState().cursorMs).toBe(10_600);
  });

  it('fin de contenu : un rewind du TC dans le contenu ré-arme le démarrage', async () => {
    useScoreStore.getState().setTcChase(true);
    useScoreStore.getState().chaseTimecode(5);
    useScoreStore.getState().chaseTimecode(5.2);
    await settle(60);
    useScoreStore.getState()._setTransport(false, 10_000);
    clearInvokeCalls();
    // TC au-delà → bloqué ; puis rewind sous la fin de contenu →
    // locate (seek) puis rolling → playScore reprend.
    useScoreStore.getState().chaseTimecode(10.5);
    useScoreStore.getState().chaseTimecode(10.6);
    await settle(30);
    useScoreStore.getState().chaseTimecode(5);
    await settle(30);
    expect(cmds()).toContain('score_timeline_seek');
    useScoreStore.getState().chaseTimecode(5.1);
    await settle(60);
    expect(cmds()).toContain('score_timeline_play');
  });

  it('fin de contenu + boucle armée → le contenu est infini, le démarrage reste permis', async () => {
    useScoreStore.getState().setLoop(0, 20_000);
    useScoreStore.getState().setTcChase(true);
    clearInvokeCalls();
    useScoreStore.getState().chaseTimecode(11);
    useScoreStore.getState().chaseTimecode(11.1);
    await settle(60);
    // 11 100 ms > fin de contenu (10 000) mais la boucle arme le
    // rebouclage : le transport ne meurt jamais → play autorisé.
    expect(cmds()).toContain('score_timeline_play');
  });

  it('scoreTransportEndMs — clips bornés, clips ouverts, repeat, queues de courbes', () => {
    const st = useScoreStore.getState();
    st.clearScore();
    // Slot borné 2→12 s : EndMove à 12 s.
    st.addClip({ type: 'slot', slotId: 's1' }, 2_000, { durationMs: 10_000 });
    // Clip ouvert (pas de durationMs) à 3 s : tir unique, fin = 3 s.
    st.addClip({ type: 'stopAll' }, 3_000);
    // Repeat borné 0→10 s toutes les 2 s : dernier EndMove à 10 s.
    st.addClip({ type: 'slot', slotId: 's2' }, 0, { durationMs: 10_000, repeatEveryMs: 2_000 });
    // Queue de courbe absolue à 25 s — au-delà de tout clip.
    st.setLaneCurve(MODULATION_LANE, '/test', [{ t: 20_000, v: 0 }, { t: 25_000, v: 1 }]);
    expect(scoreTransportEndMs(useScoreStore.getState())).toBe(25_000);
    // Sans la courbe, la fin est le dernier EndMove (12 s).
    st.setLaneCurve(MODULATION_LANE, '/test', undefined);
    expect(scoreTransportEndMs(useScoreStore.getState())).toBe(12_000);
    // Partition vide → 0 (le chase ne démarre déjà pas sans clips).
    st.clearScore();
    expect(scoreTransportEndMs(useScoreStore.getState())).toBe(0);
  });
});

describe('score OSC-out (lane osc)', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    useScoreStore.getState().clearScore();
    useGraphStore.setState({ manualOscIds: [1, 2, 3, 4], moveSlots: [] } as never);
  });

  it('parseOscArgs — mini-langage : nombres, strings, bools, quotes', () => {
    expect(parseOscArgs('')).toEqual([]);
    expect(parseOscArgs('42 1.5 -3')).toEqual([42, 1.5, -3]);
    expect(parseOscArgs('go "fade in" \'x\' true false')).toEqual(['go', 'fade in', 'x', true, false]);
    expect(parseOscArgs('abc')).toEqual(['abc']); // mot nu = string
  });

  it('clip osc → payload OscOut sur la lane osc ; args parsés', async () => {
    const st = useScoreStore.getState();
    const c = st.addClip({ type: 'osc', addr: '/light/go', args: '1 "red" 0.5 true' }, 1000);
    expect(clipLaneIds(c)).toEqual([OSC_LANE]);
    const { clips } = await resolveScoreClips(useScoreStore.getState());
    expect(clips).toHaveLength(1);
    expect(clips[0].payload).toEqual({
      kind: 'OscOut',
      data: { target: null, addr: '/light/go', args: [1, 'red', 0.5, true] },
    });
    expect(clips[0].lanes[0].id).toBe(OSC_LANE);
  });

  it('target override → passé tel quel ; vide → null (sortie du show)', async () => {
    const st = useScoreStore.getState();
    st.addClip({ type: 'osc', addr: '/a', args: '', target: '  10.0.0.5:9000  ' }, 0);
    st.addClip({ type: 'osc', addr: '/b', args: '', target: '  ' }, 500);
    const { clips } = await resolveScoreClips(useScoreStore.getState());
    expect(clips[0].payload).toEqual({
      kind: 'OscOut', data: { target: '10.0.0.5:9000', addr: '/a', args: [] },
    });
    expect(clips[1].payload).toEqual({
      kind: 'OscOut', data: { target: null, addr: '/b', args: [] },
    });
  });

  it('adresse vide → clip sauté ; lane mutée → événement sauté', async () => {
    const st = useScoreStore.getState();
    st.addClip({ type: 'osc', addr: '   ', args: '' }, 0);
    st.addClip({ type: 'osc', addr: '/ok', args: '' }, 1000);
    const { clips } = await resolveScoreClips(useScoreStore.getState());
    expect(clips).toHaveLength(1);
    expect((clips[0].payload as { data: { addr: string } }).data.addr).toBe('/ok');
    useScoreStore.getState().toggleLaneMute(OSC_LANE);
    const { clips: muted } = await resolveScoreClips(useScoreStore.getState());
    expect(muted).toHaveLength(0);
  });
});

describe('score live actions (soundcheck/solo/view/cueArm/cueGo)', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    useScoreStore.getState().clearScore();
    useGraphStore.setState({
      manualOscIds: [1, 2, 3, 4],
      moveSlots: [slot('s1', 'Orbe'), slot('s2', 'Duo', [2, 3])],
    } as never);
    useCuelistStore.setState({
      cues: [{ id: 7, cue_number: '1', name: 'Ouverture', moves: [] }],
    } as never);
  });

  it('events → payload LiveAction sur la lane conductor', async () => {
    const st = useScoreStore.getState();
    st.addClip({ type: 'soundcheck', action: 'start' }, 0);
    st.addClip({ type: 'soundcheck', action: 'stop' }, 500);
    st.addClip({ type: 'solo', n: 1 }, 1000);
    st.addClip({ type: 'unsolo' }, 1500);
    st.addClip({ type: 'view', surface: 'jeu' }, 2000);
    st.addClip({ type: 'cueArm', cueId: '7' }, 2500);
    st.addClip({ type: 'cueGo' }, 3000);
    const { clips } = await resolveScoreClips(useScoreStore.getState());
    expect(clips.map((c) => c.payload)).toEqual([
      { kind: 'LiveAction', data: { name: 'soundcheck', arg: 'start' } },
      { kind: 'LiveAction', data: { name: 'soundcheck', arg: 'stop' } },
      { kind: 'LiveAction', data: { name: 'solo', arg: '1' } },
      { kind: 'LiveAction', data: { name: 'unsolo', arg: null } },
      { kind: 'LiveAction', data: { name: 'view', arg: 'jeu' } },
      { kind: 'LiveAction', data: { name: 'cueArm', arg: '1' } },
      { kind: 'LiveAction', data: { name: 'cueGo', arg: null } },
    ]);
    expect(clips.every((c) => c.lanes[0].id === CONDUCTOR_LANE)).toBe(true);
  });

  it('cueArm — cueId → cue_number ; cue morte → clip sauté', async () => {
    const st = useScoreStore.getState();
    st.addClip({ type: 'cueArm', cueId: '7' }, 0);
    st.addClip({ type: 'cueArm', cueId: '999' }, 500);
    const { clips } = await resolveScoreClips(useScoreStore.getState());
    expect(clips).toHaveLength(1);
    expect(clips[0].payload).toEqual({ kind: 'LiveAction', data: { name: 'cueArm', arg: '1' } });
  });

  it('mute conductor → les actions live sautent aussi', async () => {
    const st = useScoreStore.getState();
    st.addClip({ type: 'soundcheck', action: 'start' }, 0);
    st.addClip({ type: 'cueGo' }, 500);
    useScoreStore.getState().toggleLaneMute(CONDUCTOR_LANE);
    const { clips } = await resolveScoreClips(useScoreStore.getState());
    expect(clips).toHaveLength(0);
  });
});


describe('curseurs additionnels (S4/PT3 — poly-temporel)', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    useScoreStore.getState().clearScore();
  });

  it('_setTransport alimente scoreCursors — le maître est exclu par le funnel amont', () => {
    useScoreStore.getState()._setTransport(true, 1200, undefined, undefined, [
      { id: 'c2', cursorMs: 400, clockRate: 2.0 },
      { id: 'c3', cursorMs: 900, clockRate: 1.01 },
    ]);
    const curs = useScoreStore.getState().scoreCursors;
    expect(curs).toHaveLength(2);
    expect(curs[0]).toMatchObject({ id: 'c2', cursorMs: 400, clockRate: 2.0 });
  });

  it("liveScoreCursorMs — intégration rate-aware depuis l'ancre", async () => {
    const { liveScoreCursorMs } = await import('../useScoreStore');
    useScoreStore.getState()._setTransport(true, 0, undefined, undefined, [
      { id: 'c2', cursorMs: 1000, clockRate: 2.0 },
    ]);
    const t0 = liveScoreCursorMs('c2');
    expect(t0).toBeDefined();
    // Attente réelle courte — l'estimation doit avancer à ~2× le mur.
    await new Promise((r) => setTimeout(r, 40));
    const t1 = liveScoreCursorMs('c2')!;
    expect(t1).toBeGreaterThan(t0! + 40); // au moins 1× — le taux double compte
    expect(t1).toBeLessThan(t0! + 200);   // borne haute large (CI chargée)
  });

  it("le retrait d'un curseur purge son ancre — plus de position live", async () => {
    const { liveScoreCursorMs } = await import('../useScoreStore');
    useScoreStore.getState()._setTransport(true, 0, undefined, undefined, [
      { id: 'c2', cursorMs: 500, clockRate: 1.0 },
    ]);
    expect(liveScoreCursorMs('c2')).toBeDefined();
    // Event suivant sans c2 — le backend l'a retiré.
    useScoreStore.getState()._setTransport(true, 10, undefined, undefined, []);
    expect(liveScoreCursorMs('c2')).toBeUndefined();
    expect(useScoreStore.getState().scoreCursors).toHaveLength(0);
  });

  it('actions — add/remove/rate/seek appellent les bonnes commandes IPC', async () => {
    await useScoreStore.getState().addScoreCursor(2.0);
    useScoreStore.getState().removeScoreCursor('c2');
    useScoreStore.getState().setScoreCursorRate('c2', 1.5);
    useScoreStore.getState().seekScoreCursor('c2', 4000);
    const cmds = getInvokeCalls().map((c) => (c as { cmd: string }).cmd);
    expect(cmds).toContain('score_cursor_add');
    expect(cmds).toContain('score_cursor_remove');
    expect(cmds).toContain('score_cursor_set_rate');
    expect(cmds).toContain('score_cursor_seek');
  });

  it("setScoreCursorRate rejette les taux absurdes — pas d'IPC", () => {
    useScoreStore.getState().setScoreCursorRate('c2', 0);
    useScoreStore.getState().setScoreCursorRate('c2', 25);
    useScoreStore.getState().setScoreCursorRate('c2', NaN);
    const cmds = getInvokeCalls().map((c) => (c as { cmd: string }).cmd);
    expect(cmds).not.toContain('score_cursor_set_rate');
  });
});

describe('R4 — les temps wire sont des entiers (u64 serde)', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    useScoreStore.getState().clearScore();
    useGraphStore.setState({
      manualOscIds: [1, 2, 3, 4],
      moveSlots: [slot('s1', 'Orbe'), slot('s2', 'Duo', [2, 3])],
    } as never);
  });

  it('addClip/moveClip/resizeClip arrondissent les ms fractionnaires', () => {
    const st = useScoreStore.getState();
    // Clic droit « Ajouter un clip à 00:04.53… » — la position pixel
    // convertie est fractionnaire (le bug du road-trip).
    const c = st.addClip({ type: 'slot', slotId: 's1' }, 4533.333333333333, { trackIds: [1] });
    expect(Number.isInteger(useScoreStore.getState().clips[0].startMs)).toBe(true);
    expect(useScoreStore.getState().clips[0].startMs).toBe(4533);
    useScoreStore.getState().moveClip(c.id, 2000.7);
    expect(useScoreStore.getState().clips[0].startMs).toBe(2001);
    useScoreStore.getState().resizeClip(c.id, 5000.4);
    expect(useScoreStore.getState().clips[0].durationMs).toBe(5000);
  });

  it('resolveScoreClips émet des entiers même depuis un doc fractionnaire (défense legacy)', async () => {
    const st = useScoreStore.getState();
    const c = st.addClip({ type: 'slot', slotId: 's1' }, 0, { trackIds: [1] });
    // Simule un doc legacy/corrompu — état fractionnaire injecté directement.
    useScoreStore.setState({
      clips: [{ ...c, startMs: 4533.333, durationMs: 2000.9, fadeInMs: 250.5 }],
    });
    const { clips } = await resolveScoreClips(useScoreStore.getState());
    expect(clips).toHaveLength(1);
    expect(Number.isInteger(clips[0].start_ms)).toBe(true);
    expect(Number.isInteger(clips[0].duration_ms)).toBe(true);
    expect(Number.isInteger(clips[0].fade_in_ms)).toBe(true);
    expect(clips[0].start_ms).toBe(4533);
  });

  it('seekScore arrondit avant le wire', () => {
    useScoreStore.getState().seekScore(4533.333);
    const seek = getInvokeCalls().find((c) => c.cmd === 'score_timeline_seek');
    expect(seek).toBeTruthy();
    expect(Number.isInteger(seek?.args?.ms)).toBe(true);
  });

  it('setLoop arrondit les bornes avant le wire', () => {
    useScoreStore.getState().setLoop(1000.4, 5000.6);
    const loop = getInvokeCalls().find((c) => c.cmd === 'score_timeline_set_loop');
    expect(loop).toBeTruthy();
    expect(Number.isInteger(loop?.args?.startMs)).toBe(true);
    expect(Number.isInteger(loop?.args?.endMs)).toBe(true);
  });
});
