/// MEN-09 — navigation clavier dans les menus contextuels (même classe
/// que MEN-01 menubar, transversal aux 16 surfaces) : ↑↓ déplacent un
/// highlight visible (wrap-around, saut des separators/disabled), Enter
/// active l'entrée highlightée, les touches ne fuient PAS vers la surface
/// en dessous (le trou live : ArrowDown scrollait les lanes du score).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu';

function renderMenu(items: ContextMenuItem[], onClose = vi.fn()) {
  const utils = render(<ContextMenu x={10} y={10} items={items} onClose={onClose} />);
  return { ...utils, onClose };
}

const key = (k: string) => {
  act(() => {
    fireEvent.keyDown(window, { key: k });
  });
};

describe('MEN-09 — navigation clavier du ContextMenu générique', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('ArrowDown highlighte la première entrée activable — separators et disabled sautés', () => {
    renderMenu([
      { label: 'Disabled first', disabled: true, onClick: () => {} },
      { separator: true },
      { label: 'First enabled', onClick: () => {} },
      { label: 'Second', onClick: () => {} },
    ]);
    key('ArrowDown');
    const first = screen.getByText('First enabled').closest('button')!;
    expect(first.hasAttribute('data-menu-highlight')).toBe(true);
    expect(screen.getByText('Disabled first').closest('button')!.hasAttribute('data-menu-highlight')).toBe(false);
  });

  it('le highlight wrap-around en fin de liste, et ArrowUp remonte', () => {
    renderMenu([
      { label: 'One', onClick: () => {} },
      { label: 'Two', onClick: () => {} },
    ]);
    key('ArrowDown'); // One
    key('ArrowDown'); // Two
    key('ArrowDown'); // wrap → One
    expect(screen.getByText('One').closest('button')!.hasAttribute('data-menu-highlight')).toBe(true);
    key('ArrowUp'); // wrap inverse → Two
    expect(screen.getByText('Two').closest('button')!.hasAttribute('data-menu-highlight')).toBe(true);
  });

  it('Enter exécute l entrée highlightée et ferme le menu', () => {
    const run = vi.fn();
    const onClose = vi.fn();
    renderMenu([
      { label: 'One', onClick: () => {} },
      { label: 'Two', onClick: run },
    ], onClose);
    key('ArrowDown');
    key('ArrowDown'); // Two
    key('Enter');
    expect(run).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });

  it('Enter sans highlight ne fait rien — pas d exécution arbitraire', () => {
    const run = vi.fn();
    renderMenu([{ label: 'One', onClick: run }]);
    key('Enter');
    expect(run).not.toHaveBeenCalled();
  });

  it('les flèches ne fuient pas vers la surface sous le menu', () => {
    // Le trou live : ArrowDown scrollait les lanes du score pendant que le
    // menu ruler était ouvert. Chemin réel : la touche part de l'élément
    // focusé dans la surface et la capture window doit stopper la
    // propagation AVANT la descente. On dispatche donc sur un élément du
    // document — sans le stop, son listener le recevrait.
    const leak = vi.fn();
    const host = document.createElement('div');
    host.tabIndex = 0;
    document.body.appendChild(host);
    host.addEventListener('keydown', leak);
    renderMenu([{ label: 'One', onClick: () => {} }]);
    act(() => {
      fireEvent.keyDown(host, { key: 'ArrowDown' });
      fireEvent.keyDown(host, { key: 'Enter' });
    });
    expect(leak).not.toHaveBeenCalled();
    host.remove();
  });

  it('le survol souris synchronise le highlight clavier', () => {
    renderMenu([
      { label: 'One', onClick: () => {} },
      { label: 'Two', onClick: () => {} },
    ]);
    fireEvent.pointerEnter(screen.getByText('Two').closest('button')!);
    fireEvent.mouseEnter(screen.getByText('Two').closest('button')!);
    expect(screen.getByText('Two').closest('button')!.hasAttribute('data-menu-highlight')).toBe(true);
  });
});
