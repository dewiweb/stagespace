/// Copy/paste de clips — offsets relatifs préservés, copies indépendantes.
import { describe, it, expect, beforeEach } from 'vitest';
import { useScoreStore } from '../useScoreStore';

describe('copy/paste de clips', () => {
  beforeEach(() => {
    useScoreStore.setState({ clips: [], durationMs: 60000, cursorMs: 0 });
    // Clipboard module-level — partagé entre tests du processus : reset.
    useScoreStore.getState().copyClips([]);
  });

  const mkClip = (id: string, startMs: number) => ({
    id,
    ref: { type: 'slot' as const, oscIndex: 1 },
    startMs,
    durationMs: 1000,
    lane: 'slot-1',
  });

  it('paste au curseur — le premier clip copié atterrit là, offsets préservés', () => {
    useScoreStore.setState({
      clips: [mkClip('a', 2000), mkClip('b', 5000)],
    });
    useScoreStore.getState().copyClips(['a', 'b']);
    useScoreStore.getState().pasteClips(10000);
    const clips = useScoreStore.getState().clips;
    expect(clips).toHaveLength(4);
    const pasted = clips.slice(2).sort((x, y) => x.startMs - y.startMs);
    expect(pasted[0].startMs).toBe(10000); // ancre = premier copié
    expect(pasted[1].startMs).toBe(13000); // offset relatif 3000 préservé
    expect(pasted[0].id).not.toBe('a'); // copies indépendantes
  });

  it('copie profonde — éditer la courbe collée ne touche pas la source', () => {
    const src = { ...mkClip('a', 0), curves: { speed: [{ t: 0, v: 1 }] } };
    useScoreStore.setState({ clips: [src] });
    useScoreStore.getState().copyClips(['a']);
    useScoreStore.getState().pasteClips(5000);
    const clips = useScoreStore.getState().clips;
    expect(clips).toHaveLength(2);
    const copy = clips[1];
    copy.curves!.speed[0].v = 99;
    expect(clips[0].curves!.speed[0].v).toBe(1);
  });

  it('paste vide = no-op', () => {
    useScoreStore.setState({ clips: [mkClip('a', 0)] });
    useScoreStore.getState().pasteClips(5000);
    expect(useScoreStore.getState().clips).toHaveLength(1);
  });
});
