/// Multi-sélection de clips — toggle, déplacement groupé.
import { describe, it, expect, beforeEach } from 'vitest';
import { useScoreStore } from '../useScoreStore';

describe('multi-sélection clips', () => {
  beforeEach(() => {
    useScoreStore.setState({ clips: [], durationMs: 60000, selClipIds: [], selectedClipId: null });
  });

  const mkClip = (id: string, startMs: number) => ({
    id,
    ref: { type: 'slot' as const, slotId: 's1' },
    startMs,
    durationMs: 1000,
  });

  it('toggle accumule puis retire — le dernier ajouté devient primary', () => {
    useScoreStore.setState({ clips: [mkClip('a', 0), mkClip('b', 2000)] });
    const st = useScoreStore.getState();
    st.toggleClipMulti('a');
    expect(useScoreStore.getState().selClipIds).toEqual(['a']);
    expect(useScoreStore.getState().selectedClipId).toBe('a');
    useScoreStore.getState().toggleClipMulti('b');
    expect(useScoreStore.getState().selClipIds).toEqual(['a', 'b']);
    expect(useScoreStore.getState().selectedClipId).toBe('b');
    // Retirer le primary — le primary retombe sur un membre restant.
    useScoreStore.getState().toggleClipMulti('b');
    expect(useScoreStore.getState().selClipIds).toEqual(['a']);
    expect(useScoreStore.getState().selectedClipId).toBe('a');
  });

  it('moveClipsBy — même delta sur tous, clampé aux bornes', () => {
    useScoreStore.setState({ clips: [mkClip('a', 2000), mkClip('b', 5000), mkClip('c', 9000)] });
    useScoreStore.getState().moveClipsBy(['a', 'b'], 1500);
    const clips = useScoreStore.getState().clips;
    expect(clips.find((c) => c.id === 'a')!.startMs).toBe(3500);
    expect(clips.find((c) => c.id === 'b')!.startMs).toBe(6500);
    expect(clips.find((c) => c.id === 'c')!.startMs).toBe(9000); // non membre intact
    // Clamp bas
    useScoreStore.getState().moveClipsBy(['a'], -10000);
    expect(useScoreStore.getState().clips.find((c) => c.id === 'a')!.startMs).toBe(0);
  });

  it('clearScoreSelection vide aussi la multi', () => {
    useScoreStore.setState({ clips: [mkClip('a', 0)], selClipIds: ['a'], selectedClipId: 'a' });
    useScoreStore.getState().clearScoreSelection();
    expect(useScoreStore.getState().selClipIds).toEqual([]);
    expect(useScoreStore.getState().selectedClipId).toBeNull();
  });
});
