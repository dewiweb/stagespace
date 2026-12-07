/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { MenuBar } from '../MenuBar';
import { ContextMenu } from '../ui/ContextMenu';
import { useLiveShortcuts } from '../../hooks/useLiveShortcuts';
import { isModalOpen } from '../../utils/modalGuard';
import { renderHook } from '@testing-library/react';
import { getInvokeCalls, clearInvokeCalls, resetStore } from '../../store/__tests__/testHelpers';
import { useCuelistStore } from '../../store/useCuelistStore';

/// Régression ROADTRIP F1 — fermer un menu avec Escape ne doit JAMAIS
/// déclencher le PANIC. Reproduction exacte du parcours : menu File ouvert,
/// Escape pour le fermer → tous les moves tués. Le mécanisme de protection
/// (modalGuard stack) doit couvrir les menus comme il couvre les modals.

const esc = () =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

describe('Escape dans les menus — jamais de panic (F1)', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    useCuelistStore.setState({ cues: [], currentCueIndex: -1, isRecalling: false });
  });
  afterEach(cleanup);

  it('MenuBar : menu File ouvert + Escape → menu fermé, AUCUN panic', async () => {
    renderHook(() => useLiveShortcuts());
    const { getByText, queryByText } = render(<MenuBar />);

    // Ouvre le menu File
    fireEvent.click(getByText('File'));
    expect(getByText('New Show')).toBeTruthy();

    // Escape doit fermer le menu — sans paniquer le spectacle
    esc();
    await new Promise((r) => setTimeout(r, 10));

    expect(queryByText('New Show')).toBeNull();
    expect(getInvokeCalls().map((c) => c.cmd)).not.toContain('deactivate_all_moves');
  });

  it('MenuBar : un menu ouvert est enregistré comme modal (isModalOpen)', () => {
    const { getByText } = render(<MenuBar />);
    expect(isModalOpen()).toBe(false);
    fireEvent.click(getByText('File'));
    expect(isModalOpen()).toBe(true);
  });

  it('ContextMenu : monté = modal enregistré, Escape → onClose sans panic', async () => {
    renderHook(() => useLiveShortcuts());
    let closed = 0;
    const { unmount } = render(
      <ContextMenu x={10} y={10} items={[{ label: 'x', onClick: () => {} }]} onClose={() => { closed += 1; }} />,
    );
    expect(isModalOpen()).toBe(true);

    esc();
    await new Promise((r) => setTimeout(r, 10));

    expect(closed).toBe(1);
    expect(getInvokeCalls().map((c) => c.cmd)).not.toContain('deactivate_all_moves');
    unmount();
  });

  it('Garde-fou : Escape sans rien d\'ouvert panique toujours (comportement nominal)', async () => {
    renderHook(() => useLiveShortcuts());
    esc();
    await new Promise((r) => setTimeout(r, 10));
    expect(getInvokeCalls().map((c) => c.cmd)).toContain('deactivate_all_moves');
  });
});
