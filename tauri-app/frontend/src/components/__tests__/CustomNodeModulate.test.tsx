/// <reference types="vitest/globals" />

import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import CustomNode from '../CustomNode';
import { useGraphStore, resetStore, makeNode } from '../../store/__tests__/testHelpers';

/// Régression handover 2a — le clic-droit « Modulate » sur un param numérique
/// semblait avoir disparu. En réalité le menu n'apparaissait QUE si un move
/// était en cours d'édition (editingSlotId), sinon l'event tombait
/// silencieusement sur le menu node — zéro feedback. Désormais le menu reste
/// visible avec l'item grisé + explication quand le prérequis manque.
describe('CustomNode — menu contextuel Modulate', () => {
  const renderNode = (selected = false) => {
    const node = makeNode('eng-1', 'Circular', { radius: 2.0, speed: 1.0, plane: 'xz', phase_offset: true });
    return render(
      <ReactFlowProvider>
        <CustomNode
          id={node.id}
          // GraphNodeData.label est optionnel dans le type partagé mais
          // toujours posé par makeNode — CustomNodeData l'exige.
          data={node.data as unknown as React.ComponentProps<typeof CustomNode>['data']}
          type="custom"
          selected={selected}
          dragging={false}
          zIndex={0}
          isConnectable
          positionAbsoluteX={0}
          positionAbsoluteY={0}
          deletable
          selectable
          draggable
        />
      </ReactFlowProvider>,
    );
  };

  const expandAndRightClickRadius = () => {
    fireEvent.click(screen.getByLabelText('Expand'));
    // le conteneur du param porte le onContextMenu — on cible le label
    // et on remonte au div flex-col (comme le fait le bubbling natif)
    const label = screen.getByText('Radius');
    let target: HTMLElement | null = label.parentElement;
    while (target && !target.className.includes('flex-col')) target = target.parentElement;
    fireEvent.contextMenu(target ?? label);
  };

  beforeEach(() => {
    resetStore();
    // un slot existe — la sélection est la seule variable du test
    useGraphStore.setState({
      moveSlots: [{ id: 'slot-1', name: 'Test Move', templateId: 't', trackIds: [1], signalGraph: null }],
    } as any);
  });

  it('sans move en édition : menu visible, item grisé avec explication', () => {
    useGraphStore.setState({ editingSlotId: null } as any);
    renderNode();
    expandAndRightClickRadius();
    const item = screen.getByRole('menuitem');
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(item).toBeDisabled();
    expect(item.title).toMatch(/select a move/i);
  });

  it('avec move en édition : item actif', () => {
    useGraphStore.setState({ editingSlotId: 'slot-1' } as any);
    renderNode();
    expandAndRightClickRadius();
    const item = screen.getByRole('menuitem');
    expect(item).not.toBeDisabled();
    expect(item.title).toBe('');
  });

  it('param non modulable : pas de menu param (fallthrough vers le menu node)', () => {
    useGraphStore.setState({ editingSlotId: 'slot-1' } as any);
    renderNode();
    fireEvent.click(screen.getByLabelText('Expand'));
    const label = screen.getByText('Plane'); // plane: modulable=false dans le catalogue
    let target: HTMLElement | null = label.parentElement;
    while (target && !target.className.includes('flex-col')) target = target.parentElement;
    fireEvent.contextMenu(target ?? label);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  // Régression handover 2b — le highlight du node sélectionné avait disparu :
  // xyflow ne style que les types de nodes par défaut, CustomNode ignorait
  // la prop `selected` que React Flow lui passe pourtant.
  it('node sélectionné : bordure accentuée (highlight visible)', () => {
    const { container } = renderNode(true);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('border-stagespace-accent');
  });

  it('node non sélectionné : bordure neutre', () => {
    const { container } = renderNode(false);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('border-gray-700');
    expect(root.className).not.toContain('border-stagespace-accent');
  });
});
