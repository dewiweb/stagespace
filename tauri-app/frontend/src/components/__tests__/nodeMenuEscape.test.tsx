/// <reference types="vitest/globals" />
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, screen } from '@testing-library/react';
import { useLiveShortcuts } from '../../hooks/useLiveShortcuts';
import { isModalOpen } from '../../utils/modalGuard';
import { renderHook } from '@testing-library/react';
import { getInvokeCalls, clearInvokeCalls, resetStore, makeSimpleGraph, useGraphStore } from '../../store/__tests__/testHelpers';
import { useCuelistStore } from '../../store/useCuelistStore';

/// Attendre que ReactFlow ait monté les nœuds (mesure + frames).
async function waitForNode(): Promise<HTMLElement> {
  for (let i = 0; i < 40; i++) {
    const n = document.querySelector('.react-flow__node');
    if (n) return n as HTMLElement;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('react-flow nodes never mounted');
}

/// Régression MEN-06 (P1) — le menu contextuel NŒUD de l'éditeur (clic-
/// droit sur un nœud : runnable examples / Copy / Cut / Delete) est un
/// composant custom qui ne s'enregistrait PAS dans la modalGuard stack :
/// Esc ne fermait pas le menu ET déclenchait le PANIC — preuve live avec
/// toast ×2. Le menu doit passer par le ContextMenu générique gardé.

// jsdom ne fournit pas ResizeObserver — requis par @xyflow/react.
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ?? RO;

// ReactFlow ne rend ses nœuds que si le container a une taille non nulle —
// jsdom retourne 0 partout. Dimensions factices minimales pour le montage.
const origGBCR = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  HTMLElement.prototype.getBoundingClientRect = function () {
    const r = origGBCR.call(this);
    if ((this as HTMLElement).classList?.contains('react-flow')) {
      return { ...r, width: 800, height: 600, x: 0, y: 0, top: 0, left: 0, right: 800, bottom: 600 } as DOMRect;
    }
    return r;
  };
});
afterEach(() => {
  HTMLElement.prototype.getBoundingClientRect = origGBCR;
});

const esc = () =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

describe('MEN-06 — Esc sur le menu contextuel nœud : ferme le menu, jamais panic', () => {
  beforeEach(() => {
    resetStore();
    clearInvokeCalls();
    useCuelistStore.setState({ cues: [], currentCueIndex: -1, isRecalling: false });
  });
  afterEach(cleanup);

  it('le menu contextuel nœud ouvert est enregistré comme modal (isModalOpen)', async () => {
    const NodeEditor = (await import('../NodeEditor')).default;
    const graph = makeSimpleGraph(3);
    useGraphStore.setState({ nodes: graph.nodes, edges: graph.edges });
    renderHook(() => useLiveShortcuts());
    render(<NodeEditor />);
    // Clic-droit sur un nœud du graphe
    const node = await waitForNode();
    fireEvent.contextMenu(node);
    await new Promise((r) => setTimeout(r, 30));
    // Le menu custom doit être remplacé par le générique — preuve : la
    // modalGuard stack. (Avant la réparation : false → Esc = panic.)
    expect(isModalOpen()).toBe(true);
  });

  it('Esc ferme le menu nœud — et ne déclenche PAS le panic', async () => {
    const NodeEditor = (await import('../NodeEditor')).default;
    const graph = makeSimpleGraph(3);
    useGraphStore.setState({ nodes: graph.nodes, edges: graph.edges });
    renderHook(() => useLiveShortcuts());
    render(<NodeEditor />);
    const node = await waitForNode();
    fireEvent.contextMenu(node);
    await new Promise((r) => setTimeout(r, 30));
    // Le menu est visible (header runnable examples ou entrée Copy)
    const copyEntry = screen.queryByText('Copy');
    expect(copyEntry).toBeTruthy();

    esc();
    await new Promise((r) => setTimeout(r, 30));

    // Menu fermé — et surtout : aucun panic
    expect(screen.queryByText('Copy')).toBeNull();
    expect(getInvokeCalls().map((c) => c.cmd)).not.toContain('deactivate_all_moves');
  });
});
