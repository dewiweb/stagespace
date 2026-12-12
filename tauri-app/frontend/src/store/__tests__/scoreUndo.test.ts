/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach, vi, afterEach } from 'vitest';
import { useScoreStore } from '../useScoreStore';

/// Régression UX-001 (UX-AUDIT P1) — les éditions de clips du score
/// doivent être annulables : le réflexe universel Ctrl+Z protège
/// delete/move/paste. Pile snapshot façon undo graphe, avec
/// coalescence des rafales (un drag = UN pas d'undo).

const reset = () => {
  useScoreStore.getState().clearScore();
  useScoreStore.setState({
    _undo: [], _redo: [], selectedClipId: null, selClipIds: [],
  } as never);
};

const slotRef = { type: 'slot' as const, slotId: 'slot-1' };

describe('UX-001 — undo/redo des éditions de score', () => {
  beforeEach(() => { vi.useFakeTimers(); reset(); });
  afterEach(() => vi.useRealTimers());

  it('addClip → undo retire le clip, redo le remet', () => {
    const before = useScoreStore.getState().clips.length;
    useScoreStore.getState().addClip(slotRef, 1000, { durationMs: 2000 });
    expect(useScoreStore.getState().clips.length).toBe(before + 1);
    useScoreStore.getState().undoScore();
    expect(useScoreStore.getState().clips.length).toBe(before);
    useScoreStore.getState().redoScore();
    expect(useScoreStore.getState().clips.length).toBe(before + 1);
  });

  it('removeClip → undo restaure le clip avec son contenu exact', () => {
    const clip = useScoreStore.getState().addClip(slotRef, 3000, { durationMs: 4000, repeatEveryMs: 8000 });
    vi.advanceTimersByTime(400);
    useScoreStore.getState().removeClip(clip.id);
    expect(useScoreStore.getState().clips.find((c) => c.id === clip.id)).toBeUndefined();
    useScoreStore.getState().undoScore();
    const back = useScoreStore.getState().clips.find((c) => c.id === clip.id);
    expect(back).toBeDefined();
    expect(back!.startMs).toBe(3000);
    expect(back!.durationMs).toBe(4000);
    expect(back!.repeatEveryMs).toBe(8000);
  });

  it('moveClip en rafale (drag) → UN SEUL pas d undo revient au départ', () => {
    const clip = useScoreStore.getState().addClip(slotRef, 1000, { durationMs: 1000 });
    vi.advanceTimersByTime(600);
    // drag : mutations rapprochées — une par frame comme au pointeur
    useScoreStore.getState().moveClip(clip.id, 1100);
    vi.advanceTimersByTime(50);
    useScoreStore.getState().moveClip(clip.id, 1300);
    vi.advanceTimersByTime(50);
    useScoreStore.getState().moveClip(clip.id, 1500);
    expect(useScoreStore.getState().clips.find((c) => c.id === clip.id)!.startMs).toBe(1500);
    useScoreStore.getState().undoScore();
    expect(useScoreStore.getState().clips.find((c) => c.id === clip.id)!.startMs).toBe(1000);
    // et il ne reste plus de pas intermédiaire : un second undo ne
    // retouche pas ce clip (il annule le addClip, pas un move)
    useScoreStore.getState().undoScore();
    expect(useScoreStore.getState().clips.find((c) => c.id === clip.id)).toBeUndefined();
  });

  it('deux edits distants dans le temps → deux pas distincts', () => {
    const clip = useScoreStore.getState().addClip(slotRef, 1000, { durationMs: 1000 });
    vi.advanceTimersByTime(1000);
    useScoreStore.getState().moveClip(clip.id, 2000);
    vi.advanceTimersByTime(1000);
    useScoreStore.getState().moveClip(clip.id, 5000);
    useScoreStore.getState().undoScore();
    expect(useScoreStore.getState().clips.find((c) => c.id === clip.id)!.startMs).toBe(2000);
    useScoreStore.getState().undoScore();
    expect(useScoreStore.getState().clips.find((c) => c.id === clip.id)!.startMs).toBe(1000);
  });

  it('pasteClips → undo retire les clips collés', () => {
    const clip = useScoreStore.getState().addClip(slotRef, 1000, { durationMs: 1000 });
    vi.advanceTimersByTime(400);
    useScoreStore.getState().copyClips([clip.id]);
    const before = useScoreStore.getState().clips.length;
    vi.advanceTimersByTime(400);
    useScoreStore.getState().pasteClips(5000);
    expect(useScoreStore.getState().clips.length).toBe(before + 1);
    useScoreStore.getState().undoScore();
    expect(useScoreStore.getState().clips.length).toBe(before);
  });

  it('le transport (play/cursor) ne pollue PAS la pile', () => {
    const depth = (useScoreStore.getState() as never as { _undo: unknown[] })._undo.length;
    useScoreStore.getState()._setTransport(true, 1234, undefined, undefined);
    useScoreStore.getState().seekScore(5000);
    expect((useScoreStore.getState() as never as { _undo: unknown[] })._undo.length).toBe(depth);
  });

  it('la sélection ne pollue PAS la pile', () => {
    const depth = (useScoreStore.getState() as never as { _undo: unknown[] })._undo.length;
    useScoreStore.getState().selectClip('whatever');
    expect((useScoreStore.getState() as never as { _undo: unknown[] })._undo.length).toBe(depth);
  });

  it('un nouvel edit invalide le redo', () => {
    const clip = useScoreStore.getState().addClip(slotRef, 1000, { durationMs: 1000 });
    vi.advanceTimersByTime(400);
    useScoreStore.getState().moveClip(clip.id, 3000);
    useScoreStore.getState().undoScore();
    expect((useScoreStore.getState() as never as { _redo: unknown[] })._redo.length).toBe(1);
    vi.advanceTimersByTime(400);
    useScoreStore.getState().moveClip(clip.id, 7000);
    expect((useScoreStore.getState() as never as { _redo: unknown[] })._redo.length).toBe(0);
  });

  it('undo/restaure préserve les champs runtime (playing, curseur)', () => {
    useScoreStore.getState()._setTransport(true, 999, undefined, undefined);
    const clip = useScoreStore.getState().addClip(slotRef, 1000, { durationMs: 1000 });
    vi.advanceTimersByTime(400);
    useScoreStore.getState().removeClip(clip.id);
    useScoreStore.getState().undoScore();
    expect(useScoreStore.getState().playing).toBe(true);
    expect(useScoreStore.getState().cursorMs).toBe(999);
  });
});
