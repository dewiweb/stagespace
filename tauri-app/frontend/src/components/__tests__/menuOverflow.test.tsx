/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen } from '@testing-library/react';
import { MenuBar } from '../MenuBar';
import { clearInvokeCalls, resetStore } from '../../store/__tests__/testHelpers';
import { useCuelistStore } from '../../store/useCuelistStore';
import { useScoreStore } from '../../store/useScoreStore';
import { useMoveEditorStore } from '../../store/useMoveEditorStore';
import type { ScoreClipDoc } from '../../store/useScoreStore';

/// Régression MEN-04 (P2) — le menu Edit en surface Score avec un clip
/// multi-pistes sélectionné énumérait une entrée « Detach T… » PAR piste
/// (2 verbes × N pistes) : avec 12 pistes = 24 entrées, le menu déborde
/// du viewport et les entrées du bas (Make unique / Flatten / Freeze)
/// sont INACCESSIBLES. Réparation : les entrées detach partent dans un
/// sous-menu « Detach track ▸ » + garde-fou de hauteur universel.

const mkClip = (trackIds: number[]): ScoreClipDoc => ({
  id: 'c1',
  ref: { type: 'slot', slotId: 's1' },
  startMs: 0,
  durationMs: 10000,
  trackIds,
} as ScoreClipDoc);

const setupScoreSurface = (trackIds: number[]) => {
  useMoveEditorStore.setState({ surface: 'score' } as never);
  useScoreStore.setState({
    clips: [mkClip(trackIds)],
    durationMs: 60000,
    selClipIds: ['c1'],
    selectedClipId: 'c1',
    _undo: [],
    _redo: [],
  } as never);
};

describe('MEN-04 — débordement du menu Edit (Detach ×N pistes)', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    useCuelistStore.setState({ cues: [], currentCueIndex: -1, isRecalling: false });
  });
  afterEach(cleanup);

  it('les entrées detach ne sont PAS énumérées dans le menu plat — un sous-menu « Detach track » à la place', () => {
    setupScoreSurface([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    render(<MenuBar />);
    fireEvent.click(screen.getByText('Edit'));

    // Avant la réparation : 24 entrées detach dans le flux → débordement.
    expect(screen.queryByText('Detach T3 to own clip')).toBeNull();
    expect(screen.queryByText(/Detach track/)).toBeTruthy();
    // Les verbes de fin de menu restent accessibles directement
    expect(screen.queryByText(/Make unique/)).toBeTruthy();
  });

  it('le sous-menu s\'ouvre au survol et expose les entrées detach', () => {
    setupScoreSurface([3, 5]);
    render(<MenuBar />);
    fireEvent.click(screen.getByText('Edit'));
    const trigger = screen.getByText(/Detach track/);
    fireEvent.mouseEnter(trigger);
    // Le flyout expose les verbes detach pour chaque piste couverte
    expect(screen.queryByText('T3 — to own clip')).toBeTruthy();
    expect(screen.queryByText('T3 — → new move')).toBeTruthy();
    expect(screen.queryByText('T5 — to own clip')).toBeTruthy();
  });

  it('clic sur une entrée du flyout exécute le detach et ferme le menu', () => {
    setupScoreSurface([3, 5]);
    render(<MenuBar />);
    fireEvent.click(screen.getByText('Edit'));
    fireEvent.mouseEnter(screen.getByText(/Detach track/));
    // Séquence navigateur réelle : mousedown (qui ne doit PAS fermer le
    // menu — le flyout est en portal, hors du barRef) puis click.
    const entry = screen.getByText('T3 — to own clip');
    fireEvent.mouseDown(entry);
    fireEvent.click(entry);
    // Le menu entier est refermé après l'action
    expect(screen.queryByText(/Make unique/)).toBeNull();
    // Le detach a muté les clips : le clip original perd T3, un nouveau naît
    const clips = useScoreStore.getState().clips;
    expect(clips.length).toBeGreaterThan(1);
  });

  it('garde-fou universel : le conteneur du menu a une contrainte de hauteur scrollable', () => {
    setupScoreSurface([1, 2, 3]);
    render(<MenuBar />);
    fireEvent.click(screen.getByText('Edit'));
    const menu = document.querySelector('[role="menu"]') as HTMLElement;
    expect(menu).toBeTruthy();
    // max-h + overflow — aucun menu ne doit plus jamais dépasser le viewport
    expect(menu.className).toMatch(/max-h-/);
    expect(menu.className).toMatch(/overflow-y-auto/);
  });
});
