/// MEN-08 — les menus contextuels affichent les accélérateurs des entrées
/// qui en ont un (convention desktop : le menu enseigne le raccourci).
/// Les raccourcis existent (Ctrl+C/X/V/D nœuds, Ctrl+C/V positions) mais
/// étaient invisibles — incohérence interne avec la menubar qui les montre.
import { describe, it, expect, beforeEach } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { ContextMenu } from '../ui/ContextMenu';

describe('MEN-08 — accélérateurs affichés dans les menus contextuels', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('le ContextMenu générique rend le shortcut aligné à droite quand fourni', () => {
    render(
      <ContextMenu
        x={10}
        y={10}
        onClose={() => {}}
        items={[
          { label: 'Copy', shortcut: 'Ctrl+C', onClick: () => {} },
          { label: 'Delete node', danger: true, onClick: () => {} },
        ]}
      />,
    );
    expect(screen.getByText('Ctrl+C')).toBeTruthy();
    // pas de shortcut fantôme sur l'entrée qui n'en a pas
    expect(screen.queryByText('Ctrl+D')).toBeNull();
  });

  it('les entrées sans shortcut restent inchangées', () => {
    render(
      <ContextMenu x={10} y={10} onClose={() => {}} items={[{ label: 'Release', onClick: () => {} }]} />,
    );
    expect(screen.getByText('Release')).toBeTruthy();
  });

  it('le menu objet annonce Ctrl+C/V sur les entrées position', async () => {
    const { buildObjectMenuItems } = await import('../../utils/objectMenuItems');
    const items = buildObjectMenuItems(2, 'move', [1, 2, 3]);
    const copy = items.find((i) => 'label' in i && i.label?.startsWith('Copy position'));
    const paste = items.find((i) => 'label' in i && i.label?.startsWith('Paste position'));
    expect(copy && 'shortcut' in copy ? copy.shortcut : undefined).toBe('Ctrl+C');
    expect(paste && 'shortcut' in paste ? paste.shortcut : undefined).toBe('Ctrl+V');
  });

  it('le menu nœud annonce Ctrl+C/X/D — montage jsdom réel', async () => {
    // jsdom ne fournit pas ResizeObserver — requis par @xyflow/react.
    class RO {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver =
      (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ?? RO;
    const origGBCR = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      const r = origGBCR.call(this);
      if ((this as HTMLElement).classList?.contains('react-flow')) {
        return { ...r, width: 800, height: 600, x: 0, y: 0, top: 0, left: 0, right: 800, bottom: 600 } as DOMRect;
      }
      return r;
    };
    try {
      const { resetStore, makeSimpleGraph, useGraphStore } = await import('../../store/__tests__/testHelpers');
      const { fireEvent } = await import('@testing-library/react');
      resetStore();
      const NodeEditor = (await import('../NodeEditor')).default;
      const graph = makeSimpleGraph(3);
      useGraphStore.setState({ nodes: graph.nodes, edges: graph.edges });
      render(React.createElement(NodeEditor));
      let node: HTMLElement | null = null;
      for (let i = 0; i < 40; i++) {
        node = document.querySelector('.react-flow__node');
        if (node) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      expect(node).toBeTruthy();
      fireEvent.contextMenu(node!);
      await new Promise((r) => setTimeout(r, 30));
      expect(screen.getByText('Ctrl+C')).toBeTruthy();
      expect(screen.getByText('Ctrl+X')).toBeTruthy();
      expect(screen.getByText('Ctrl+D')).toBeTruthy();
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origGBCR;
    }
  });
});
