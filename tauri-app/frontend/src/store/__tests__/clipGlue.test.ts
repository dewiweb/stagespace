/// UX-008 — glue/merge de clips adjacent (inverse du split) : les clips
/// sélectionnés de MÊME ref fusionnent en une fenêtre continue. La
/// sémantique est sans perte par construction (fenêtres, pas contenus) —
/// les cas hétérogènes sont refusés avec raison, jamais avalés.
import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from 'vitest';
import { useScoreStore } from '../useScoreStore';
import type { ScoreClipDoc } from '../useScoreStore';

describe('glueClips — UX-008', () => {
  beforeAll(() => vi.useFakeTimers());
  afterAll(() => vi.useRealTimers());
  beforeEach(() => {
    useScoreStore.setState({
      clips: [], durationMs: 60000, selClipIds: [], selectedClipId: null,
      _undo: [], _redo: [],
    } as never);
    // Le temps fake ne court pas tout seul entre les tests — sans cette
    // avance, la mutation d'ouverture d'un test coalescence avec la
    // dernière du test précédent (mémoire de rafale du store).
    vi.advanceTimersByTime(400);
  });

  const mkClip = (id: string, startMs: number, extra: Partial<ScoreClipDoc> = {}): ScoreClipDoc => ({
    id,
    ref: { type: 'slot', slotId: 's1' },
    startMs,
    durationMs: 1000,
    ...extra,
  } as ScoreClipDoc);

  it('deux clips même ref adjacent → une fenêtre continue', () => {
    useScoreStore.setState({
      clips: [
        mkClip('a', 0, { fadeInMs: 200, fadeOutMs: 150 }),
        mkClip('b', 1000, { fadeInMs: 300, fadeOutMs: 400 }),
      ],
    });
    const r = useScoreStore.getState().glueClips(['a', 'b']);
    expect(r).toBeNull();
    const clips = useScoreStore.getState().clips;
    expect(clips.length).toBe(1);
    // fenêtre fusionnée : début du premier, fin du dernier
    expect(clips[0].startMs).toBe(0);
    expect(clips[0].durationMs).toBe(2000);
    // fades externes préservés — le fade_in du premier, le fade_out du dernier
    expect(clips[0].fadeInMs).toBe(200);
    expect(clips[0].fadeOutMs).toBe(400);
  });

  it('glue à travers un trou — la fenêtre pont le gap', () => {
    useScoreStore.setState({
      clips: [mkClip('a', 0), mkClip('b', 5000)],
    });
    expect(useScoreStore.getState().glueClips(['a', 'b'])).toBeNull();
    const clips = useScoreStore.getState().clips;
    expect(clips.length).toBe(1);
    expect(clips[0].startMs).toBe(0);
    expect(clips[0].durationMs).toBe(6000);
  });

  it('la sélection se replie sur le clip fusionné', () => {
    useScoreStore.setState({
      clips: [mkClip('a', 0), mkClip('b', 1000)],
      selClipIds: ['a', 'b'], selectedClipId: 'b',
    });
    useScoreStore.getState().glueClips(['a', 'b']);
    const st = useScoreStore.getState();
    expect(st.selClipIds.length).toBe(1);
    expect(st.selClipIds[0]).toBe(st.clips[0].id);
  });

  it('refs différentes → refus avec raison, aucune mutation', () => {
    useScoreStore.setState({
      clips: [mkClip('a', 0), mkClip('b', 1000, { ref: { type: 'slot', slotId: 's2' } })],
    });
    const r = useScoreStore.getState().glueClips(['a', 'b']);
    expect(typeof r).toBe('string');
    expect(useScoreStore.getState().clips.length).toBe(2);
  });

  it('un seul clip → refus', () => {
    useScoreStore.setState({ clips: [mkClip('a', 0)] });
    expect(useScoreStore.getState().glueClips(['a'])).toBeTruthy();
  });

  it('repeat incohérent → refus (le merge serait lossy)', () => {
    useScoreStore.setState({
      clips: [mkClip('a', 0, { repeatEveryMs: 1000 }), mkClip('b', 1000, { repeatEveryMs: 2000 })],
    });
    expect(useScoreStore.getState().glueClips(['a', 'b'])).toBeTruthy();
    expect(useScoreStore.getState().clips.length).toBe(2);
  });

  it('repeat cohérent → glue conserve la tuile', () => {
    useScoreStore.setState({
      clips: [mkClip('a', 0, { repeatEveryMs: 1000 }), mkClip('b', 2000, { repeatEveryMs: 1000 })],
    });
    expect(useScoreStore.getState().glueClips(['a', 'b'])).toBeNull();
    expect(useScoreStore.getState().clips[0].repeatEveryMs).toBe(1000);
  });

  it('couverture explicite divergente → refus', () => {
    useScoreStore.setState({
      clips: [mkClip('a', 0, { trackIds: [1, 2] }), mkClip('b', 1000, { trackIds: [3, 4] })],
    });
    expect(useScoreStore.getState().glueClips(['a', 'b'])).toBeTruthy();
  });

  it('clips cue (instantanés) → refus', () => {
    useScoreStore.setState({
      clips: [
        mkClip('a', 0, { ref: { type: 'cue', cueId: 'c1' } }),
        mkClip('b', 1000, { ref: { type: 'cue', cueId: 'c1' } }),
      ],
    });
    expect(useScoreStore.getState().glueClips(['a', 'b'])).toBeTruthy();
  });

  it('les courbes fusionnent avec rebase temporel du clip droit', () => {
    useScoreStore.setState({
      clips: [
        mkClip('a', 0, { curves: { speed: [{ t: 0, v: 1 }, { t: 500, v: 2 }] } }),
        mkClip('b', 2000, { curves: { speed: [{ t: 0, v: 3 }] } }),
      ],
    });
    expect(useScoreStore.getState().glueClips(['a', 'b'])).toBeNull();
    const merged = useScoreStore.getState().clips[0];
    // le keyframe du clip droit est rebasé à son offset absolu dans la fusion
    expect(merged.curves?.speed).toEqual([
      { t: 0, v: 1 }, { t: 500, v: 2 }, { t: 2000, v: 3 },
    ]);
  });

  it('un undo restaure tous les clips d\'origine en un pas', () => {
    useScoreStore.setState({
      clips: [mkClip('a', 0), mkClip('b', 1000)],
    });
    useScoreStore.getState().glueClips(['a', 'b']);
    expect(useScoreStore.getState().clips.length).toBe(1);
    // Au-delà de la fenêtre de burst — un geste humain distinct.
    vi.advanceTimersByTime(400);
    useScoreStore.getState().undoScore();
    const clips = useScoreStore.getState().clips;
    expect(clips.length).toBe(2);
    expect(clips.find((c) => c.id === 'a')).toBeDefined();
    expect(clips.find((c) => c.id === 'b')).toBeDefined();
  });
});
