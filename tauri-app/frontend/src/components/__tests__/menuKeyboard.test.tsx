/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen, act } from '@testing-library/react';
import { MenuBar } from '../MenuBar';
import { clearInvokeCalls, resetStore } from '../../store/__tests__/testHelpers';
import { useCuelistStore } from '../../store/useCuelistStore';
import { useScoreStore } from '../../store/useScoreStore';
import { useMoveEditorStore } from '../../store/useMoveEditorStore';
import type { ScoreClipDoc } from '../../store/useScoreStore';

/// Régression MEN-01 (P2) — la menubar était inerte au clavier : menu
/// ouvert, les flèches ne highlightaient rien, ←→ ne transféraient pas
/// au menu voisin, Enter n'activait rien. Conventions desktop attendues :
/// ↑↓ naviguent (sautent separators+disabled, wrap), Enter active,
/// ←→ transfèrent entre menus, → entre dans un sous-menu, ← en sort.

// act() obligatoire : dispatchEvent direct n'est pas wrappé par testing-
// library — sans act les setState restent en file et le DOM n'est pas à jour.
const key = (k: string) =>
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  });

const highlighted = () => document.querySelector('[data-menu-highlight]');

describe('MEN-01 — navigation clavier dans la menubar', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    useCuelistStore.setState({ cues: [], currentCueIndex: -1, isRecalling: false });
    useMoveEditorStore.setState({ surface: 'atelier' } as never);
  });
  afterEach(cleanup);

  it('ArrowDown highlighte la première entrée actionnable, en sautant separators et disabled', () => {
    render(<MenuBar />);
    fireEvent.click(screen.getByText('File'));
    expect(highlighted()).toBeNull();
    key('ArrowDown');
    // Une entrée est highlightée — et ce n'est jamais un separator/disabled
    const h = highlighted();
    expect(h).toBeTruthy();
    expect(h!.getAttribute('role')).toBe('menuitem');
    expect((h as HTMLButtonElement).disabled).toBe(false);
  });

  it('↑↓ déplacent le highlight avec wrap-around', () => {
    render(<MenuBar />);
    fireEvent.click(screen.getByText('File'));
    key('ArrowDown');
    const first = highlighted()!.textContent;
    // ArrowUp depuis la première entrée wrappe vers la dernière
    key('ArrowUp');
    const wrapped = highlighted()!.textContent;
    expect(wrapped).not.toBe(first);
    // ArrowDown revient à la première
    key('ArrowDown');
    expect(highlighted()!.textContent).toBe(first);
  });

  it('Enter active l\'entrée highlightée et referme le menu', () => {
    // Surface score AVANT l'ouverture — « Atelier — compose » est un
    // basculeur observable sans mutation en cours de navigation.
    useMoveEditorStore.setState({ surface: 'score' } as never);
    render(<MenuBar />);
    fireEvent.click(screen.getByText('View'));
    key('ArrowDown'); // première entrée : « Atelier — compose »
    const target = highlighted()!.textContent;
    expect(target).toContain('Atelier');
    key('Enter');
    // Le menu est refermé et l'action a eu lieu (surface basculée atelier)
    expect(screen.queryByText('Keyboard shortcuts')).toBeNull();
    expect(useMoveEditorStore.getState().surface).toBe('atelier');
  });

  it('ArrowRight transfère au menu voisin — feedback visible immédiat', () => {
    render(<MenuBar />);
    fireEvent.click(screen.getByText('File'));
    key('ArrowRight');
    // Le menu voisin (Edit) est ouvert — ses entrées sont visibles
    expect(screen.queryByText('Undo')).toBeTruthy();
    expect(screen.queryByText('New Show')).toBeNull();
    // Et une entrée y est highlightée (feedback du transfert)
    expect(highlighted()).toBeTruthy();
  });

  it('ArrowRight sur un trigger de sous-menu ouvre le flyout et y entre', () => {
    // Surface score + clip multi-pistes pour avoir le sous-menu Detach
    useMoveEditorStore.setState({ surface: 'score' } as never);
    useScoreStore.setState({
      clips: [{
        id: 'c1', ref: { type: 'slot', slotId: 's1' },
        startMs: 0, durationMs: 10000, trackIds: [1, 2, 3],
      } as ScoreClipDoc],
      durationMs: 60000,
      selClipIds: ['c1'],
      selectedClipId: 'c1',
      _undo: [],
      _redo: [],
    } as never);
    render(<MenuBar />);
    fireEvent.click(screen.getByText('Edit'));
    // Naviguer jusqu'au trigger « Detach track »
    for (let i = 0; i < 20; i++) {
      key('ArrowDown');
      if (highlighted()?.textContent?.includes('Detach track')) break;
    }
    expect(highlighted()!.textContent).toContain('Detach track');
    key('ArrowRight');
    // Le flyout est ouvert avec les entrées detach — et le highlight y est
    expect(screen.queryByText('T1 — to own clip')).toBeTruthy();
    expect(highlighted()!.textContent).toContain('T1');
  });

  it('ArrowLeft dans le sous-menu revient au menu parent', () => {
    useMoveEditorStore.setState({ surface: 'score' } as never);
    useScoreStore.setState({
      clips: [{
        id: 'c1', ref: { type: 'slot', slotId: 's1' },
        startMs: 0, durationMs: 10000, trackIds: [1, 2],
      } as ScoreClipDoc],
      durationMs: 60000,
      selClipIds: ['c1'],
      selectedClipId: 'c1',
      _undo: [],
      _redo: [],
    } as never);
    render(<MenuBar />);
    fireEvent.click(screen.getByText('Edit'));
    for (let i = 0; i < 20; i++) {
      key('ArrowDown');
      if (highlighted()?.textContent?.includes('Detach track')) break;
    }
    key('ArrowRight');
    expect(screen.queryByText('T1 — to own clip')).toBeTruthy();
    key('ArrowLeft');
    // Flyout refermé, highlight de retour sur le trigger parent
    expect(screen.queryByText('T1 — to own clip')).toBeNull();
    expect(highlighted()!.textContent).toContain('Detach track');
  });

  it('Enter dans le sous-menu exécute l\'entrée et referme tout', () => {
    useMoveEditorStore.setState({ surface: 'score' } as never);
    useScoreStore.setState({
      clips: [{
        id: 'c1', ref: { type: 'slot', slotId: 's1' },
        startMs: 0, durationMs: 10000, trackIds: [1, 2],
      } as ScoreClipDoc],
      durationMs: 60000,
      selClipIds: ['c1'],
      selectedClipId: 'c1',
      _undo: [],
      _redo: [],
    } as never);
    render(<MenuBar />);
    fireEvent.click(screen.getByText('Edit'));
    for (let i = 0; i < 20; i++) {
      key('ArrowDown');
      if (highlighted()?.textContent?.includes('Detach track')) break;
    }
    key('ArrowRight');
    key('Enter'); // première entrée detach = T1 — to own clip
    expect(screen.queryByText('Undo')).toBeNull(); // menu fermé
    expect(useScoreStore.getState().clips.length).toBeGreaterThan(1); // detach effectué
  });
});
