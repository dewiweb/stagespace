/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach, afterEach, vi, beforeAll, afterAll } from 'vitest';
import { render, fireEvent, cleanup, screen } from '@testing-library/react';
import { MenuBar } from '../MenuBar';
import { clearInvokeCalls, resetStore } from '../../store/__tests__/testHelpers';
import { useCuelistStore } from '../../store/useCuelistStore';
import { useScoreStore } from '../../store/useScoreStore';
import { useMoveEditorStore } from '../../store/useMoveEditorStore';
import type { ScoreClipDoc } from '../../store/useScoreStore';

/// Régression MEN-02/03 (P2) — le menu Edit exposait les opérations du
/// GRAPHE (clipboard nœuds, undo nœuds) quelle que soit la surface. En
/// surface Score, Ctrl+Z au clavier agit sur la pile SCORE (UX-001) et
/// Ctrl+C/V/D sur les clips — le menu doit être la troisième porte des
/// MÊMES verbes, pas exposer un domaine étranger à la surface courante.

const mkClip = (id: string, startMs = 0): ScoreClipDoc => ({
  id,
  ref: { type: 'slot', slotId: 's1' },
  startMs,
  durationMs: 10000,
  trackIds: [1],
} as ScoreClipDoc);

const setupScore = () => {
  useMoveEditorStore.setState({ surface: 'score' } as never);
  useScoreStore.setState({
    clips: [mkClip('c1')],
    durationMs: 60000,
    selClipIds: ['c1'],
    selectedClipId: 'c1',
    _undo: [],
    _redo: [],
  } as never);
};

describe('MEN-02/03 — Edit contextuel selon la surface', () => {
  beforeAll(() => vi.useFakeTimers());
  afterAll(() => vi.useRealTimers());
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    useCuelistStore.setState({ cues: [], currentCueIndex: -1, isRecalling: false });
    vi.advanceTimersByTime(400);
  });
  afterEach(cleanup);

  it('surface Score : Undo agit sur la pile SCORE — une mutation score devient annulable depuis le menu', () => {
    setupScore();
    // Une vraie mutation score — le déplacement crée une entrée undo score
    useScoreStore.getState().moveClip('c1', 5000);
    vi.advanceTimersByTime(400);
    expect(useScoreStore.getState()._undo.length).toBeGreaterThan(0);
    // Sans la réparation : Undo est grisé (pile graphe vide) alors que la
    // pile score a une entrée — trou MEN-03 exact.
    render(<MenuBar />);
    fireEvent.click(screen.getByText('Edit'));
    const undoEntry = screen.getByText('Undo').closest('button')!;
    expect(undoEntry.disabled).toBe(false);
    fireEvent.click(undoEntry);
    // L'annulation a restauré la position d'origine du clip
    expect(useScoreStore.getState().clips.find((c) => c.id === 'c1')?.startMs).toBe(0);
  });

  it('surface Score : Copy/Paste parlent CLIPS — copie la sélection, colle au curseur', () => {
    setupScore();
    useScoreStore.setState({ cursorMs: 20000 } as never);
    render(<MenuBar />);
    fireEvent.click(screen.getByText('Edit'));
    // Copy — pas de mention nœuds : le verbe copie le clip sélectionné
    fireEvent.click(screen.getByText('Copy'));
    expect(useScoreStore.getState().clipboardCount()).toBe(1);
    // Paste — colle au curseur (20s)
    fireEvent.click(screen.getByText('Edit'));
    const pasteEntry = screen.getByText('Paste').closest('button')!;
    expect(pasteEntry.disabled).toBe(false);
    fireEvent.click(pasteEntry);
    const clips = useScoreStore.getState().clips;
    expect(clips.length).toBe(2);
    expect(clips.some((c) => c.startMs === 20000)).toBe(true);
  });

  it('surface Score : Duplicate duplique le clip sélectionné (domaine score)', () => {
    setupScore();
    render(<MenuBar />);
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.click(screen.getByText(/^Duplicate$/));
    expect(useScoreStore.getState().clips.length).toBe(2);
  });

  it('surface Atelier : comportement nœuds inchangé (non-régression)', () => {
    useMoveEditorStore.setState({ surface: 'atelier' } as never);
    render(<MenuBar />);
    fireEvent.click(screen.getByText('Edit'));
    // Le clipboard nœuds reste exposé en atelier — grisé « open the graph
    // editor first » quand l'éditeur n'est pas monté (comportement actuel)
    expect(screen.getByText('Cut')).toBeTruthy();
    expect(screen.getByText('Copy')).toBeTruthy();
  });
});
