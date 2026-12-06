/// Ripple edit — déplacer un clip décale les suivants du même delta.
import { describe, it, expect, beforeEach } from 'vitest';
import { useScoreStore } from '../useScoreStore';

describe('ripple edit', () => {
  beforeEach(() => {
    useScoreStore.setState({ clips: [], durationMs: 60000, rippleMode: false });
  });

  const mkClip = (id: string, startMs: number) => ({
    id,
    ref: { type: 'slot' as const, slotId: 's1' },
    startMs,
    durationMs: 1000,
  });

  it('inactif — moveClip ne touche que le clip', () => {
    useScoreStore.setState({ clips: [mkClip('a', 2000), mkClip('b', 5000)] });
    useScoreStore.getState().moveClip('a', 3000);
    const clips = useScoreStore.getState().clips;
    expect(clips.find((c) => c.id === 'a')!.startMs).toBe(3000);
    expect(clips.find((c) => c.id === 'b')!.startMs).toBe(5000);
  });

  it('actif — les clips à la position d\'origine ou après suivent', () => {
    useScoreStore.setState({
      clips: [mkClip('a', 2000), mkClip('b', 5000), mkClip('c', 1000)],
      rippleMode: true,
    });
    useScoreStore.getState().moveClip('a', 3500); // delta +1500
    const clips = useScoreStore.getState().clips;
    expect(clips.find((c) => c.id === 'a')!.startMs).toBe(3500);
    expect(clips.find((c) => c.id === 'b')!.startMs).toBe(6500); // après origine → suit
    expect(clips.find((c) => c.id === 'c')!.startMs).toBe(1000); // avant origine → intact
  });

  it('ripple arrière — delta négatif, clampé à 0', () => {
    useScoreStore.setState({
      clips: [mkClip('a', 5000), mkClip('b', 6000)],
      rippleMode: true,
    });
    useScoreStore.getState().moveClip('a', 1000); // delta -4000
    const clips = useScoreStore.getState().clips;
    expect(clips.find((c) => c.id === 'a')!.startMs).toBe(1000);
    expect(clips.find((c) => c.id === 'b')!.startMs).toBe(2000); // 6000-4000
  });
});
