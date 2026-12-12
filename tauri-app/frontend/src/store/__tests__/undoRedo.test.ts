/// <reference types="vitest/globals" />

import { describe, it, expect, beforeEach } from 'vitest';
import { useGraphStore, resetStore, makeNode, makeEdge, makeSimpleGraph } from './testHelpers';

beforeEach(() => {
  resetStore();
});

describe('pushHistory', () => {
  it('creates a snapshot of the current graph', () => {
    const graph = makeSimpleGraph(3);
    useGraphStore.setState({ nodes: graph.nodes, edges: graph.edges } as any);

    useGraphStore.getState().pushHistory();

    const history = (useGraphStore.getState() as any)._history;
    expect(history).toHaveLength(1);
    expect(history[0].nodes).toHaveLength(4);
    expect(history[0].edges).toHaveLength(3);
  });

  it('creates a deep copy (not a reference)', () => {
    const graph = makeSimpleGraph(3);
    useGraphStore.setState({ nodes: graph.nodes, edges: graph.edges } as any);

    useGraphStore.getState().pushHistory();

    const history = (useGraphStore.getState() as any)._history;
    expect(history[0].nodes).not.toBe(graph.nodes);
  });

  it('limits to 50 entries', () => {
    useGraphStore.setState({ nodes: [], edges: [] } as any);

    for (let i = 0; i < 60; i++) {
      useGraphStore.getState().pushHistory();
    }

    const history = (useGraphStore.getState() as any)._history;
    expect(history.length).toBeLessThanOrEqual(50);
  });

  it('truncates redo history when pushing after undo', () => {
    // Push 3 snapshots
    useGraphStore.setState({ nodes: [makeNode('n1', 'Objects')], edges: [] } as any);
    useGraphStore.getState().pushHistory();
    useGraphStore.setState({ nodes: [makeNode('n1', 'Objects'), makeNode('n2', 'Output')], edges: [] } as any);
    useGraphStore.getState().pushHistory();
    useGraphStore.setState({ nodes: [makeNode('n1', 'Objects'), makeNode('n2', 'Output'), makeNode('n3', 'Scale')], edges: [] } as any);
    useGraphStore.getState().pushHistory();

    // Undo twice
    useGraphStore.getState().undo();
    useGraphStore.getState().undo();

    expect((useGraphStore.getState() as any)._historyIndex).toBe(0);

    // Push a new snapshot — should truncate the redo history
    useGraphStore.setState({ nodes: [makeNode('n4', 'Circular')], edges: [] } as any);
    useGraphStore.getState().pushHistory();

    const history = (useGraphStore.getState() as any)._history;
    expect(history).toHaveLength(2); // snapshot 0 + new snapshot
    expect((useGraphStore.getState() as any).canRedo).toBe(false);
  });
});

describe('undo', () => {
  it('restores previous graph state', () => {
    const graph1 = makeSimpleGraph(3);
    const graph2 = makeSimpleGraph(5);

    // Sémantique production (UX-010) : pushHistory capture l'AVANT-mutation —
    // les actions (addNode, onConnect, removeNode…) l'appellent avant de
    // toucher le graphe. La séquence fidèle : baseline, puis push avant la
    // mutation, puis la mutation elle-même.
    useGraphStore.setState({ nodes: graph1.nodes, edges: graph1.edges } as any);
    useGraphStore.getState().pushHistory(); // baseline — l'état chargé
    useGraphStore.getState().pushHistory(); // capture avant-mutation (graph1)
    useGraphStore.setState({ nodes: graph2.nodes, edges: graph2.edges } as any); // la mutation

    // Undo → restaure l'avant-mutation : graph1 (n_objects=3), pas au-delà.
    useGraphStore.getState().undo();

    const obj = useGraphStore.getState().nodes.find((n: any) => n.data.type === 'Objects');
    expect((obj!.data as any).params.n_objects).toBe(3);
  });

  it('does nothing when at history start', () => {
    useGraphStore.setState({ nodes: [], edges: [] } as any);
    useGraphStore.getState().pushHistory();

    const beforeState = useGraphStore.getState().nodes;
    useGraphStore.getState().undo();
    expect(useGraphStore.getState().nodes).toBe(beforeState);
  });

  it('sets canRedo to true after undo', () => {
    const graph1 = makeSimpleGraph(3);
    const graph2 = makeSimpleGraph(5);
    useGraphStore.setState({ nodes: graph1.nodes, edges: graph1.edges } as any);
    useGraphStore.getState().pushHistory();
    useGraphStore.setState({ nodes: graph2.nodes, edges: graph2.edges } as any);
    useGraphStore.getState().pushHistory();

    useGraphStore.getState().undo();
    expect((useGraphStore.getState() as any).canRedo).toBe(true);
  });
});

describe('redo', () => {
  it('restores next graph state after undo', () => {
    const graph1 = makeSimpleGraph(3);
    const graph2 = makeSimpleGraph(5);

    useGraphStore.setState({ nodes: graph1.nodes, edges: graph1.edges } as any);
    useGraphStore.getState().pushHistory(); // history[0] = graph1
    useGraphStore.setState({ nodes: graph2.nodes, edges: graph2.edges } as any);
    useGraphStore.getState().pushHistory(); // history[1] = graph2, index=1

    // Undo → index 0 (graph1), redo → index 1 (graph2)
    useGraphStore.getState().undo();
    useGraphStore.getState().redo();

    // After redo, we should be back at graph2 (n_objects=5)
    const obj = useGraphStore.getState().nodes.find((n: any) => n.data.type === 'Objects');
    expect((obj!.data as any).params.n_objects).toBe(5);
  });

  it('does nothing when at history end', () => {
    useGraphStore.setState({ nodes: [], edges: [] } as any);
    useGraphStore.getState().pushHistory();

    useGraphStore.getState().redo();
    // No change
    expect((useGraphStore.getState() as any)._historyIndex).toBe(0);
  });
});

describe('keyboard delete (React Flow remove changes)', () => {
  it('node deletion via onNodesChange is undoable', () => {
    const graph = makeSimpleGraph(3);
    useGraphStore.setState({ nodes: graph.nodes, edges: graph.edges } as any);
    useGraphStore.getState().pushHistory(); // baseline

    const nodeToDelete = useGraphStore.getState().nodes[0];
    useGraphStore.getState().onNodesChange([
      { type: 'remove', id: nodeToDelete.id } as any,
    ]);

    expect(useGraphStore.getState().nodes.find((n) => n.id === nodeToDelete.id)).toBeUndefined();

    useGraphStore.getState().undo();
    expect(useGraphStore.getState().nodes.find((n) => n.id === nodeToDelete.id)).toBeDefined();
  });

  it('node + incident edge removes produce a single history entry', () => {
    const graph = makeSimpleGraph(3);
    useGraphStore.setState({ nodes: graph.nodes, edges: graph.edges } as any);
    useGraphStore.getState().pushHistory(); // baseline
    const lenBefore = (useGraphStore.getState() as any)._history.length;

    const nodeId = useGraphStore.getState().nodes[0].id;
    const incidentEdges = useGraphStore
      .getState()
      .edges.filter((e) => e.source === nodeId || e.target === nodeId);

    useGraphStore.getState().onNodesChange([{ type: 'remove', id: nodeId } as any]);
    if (incidentEdges.length > 0) {
      useGraphStore.getState().onEdgesChange(
        incidentEdges.map((e) => ({ type: 'remove', id: e.id }) as any),
      );
    }

    // Une seule entrée malgré node-remove + edge-removes du même geste
    expect((useGraphStore.getState() as any)._history.length).toBe(lenBefore + 1);
  });
});

describe('undo/redo interaction with slot switch', () => {
  it('undo after slot switch does NOT restore a different slot graph', () => {
    const graph1 = makeSimpleGraph(3);
    const graph2 = makeSimpleGraph(5);

    // Setup two slots
    useGraphStore.setState({
      moveSlots: [
        { id: 'slot-1', name: 'M1', graphJson: graph1, templateId: 'c', trackIds: [1], movementId: null, isPreview: false, macros: {} as any, fadeDuration: 2 },
        { id: 'slot-2', name: 'M2', graphJson: graph2, templateId: 'c', trackIds: [2], movementId: null, isPreview: false, macros: {} as any, fadeDuration: 2 },
      ],
    } as any);

    // Edit slot 1 and push history
    useGraphStore.getState().selectSlotForEditing('slot-1');
    useGraphStore.getState().pushHistory();
    expect((useGraphStore.getState() as any)._history.length).toBeGreaterThan(0);

    // Switch to slot 2 — history is reset to a single baseline entry
    // (the slot's own graph) so the first edit is undoable without ever
    // restoring another slot's graph.
    useGraphStore.getState().selectSlotForEditing('slot-2');
    expect((useGraphStore.getState() as any)._history).toHaveLength(1);

    // Undo at baseline does nothing
    const nodesBefore = useGraphStore.getState().nodes;
    useGraphStore.getState().undo();
    expect(useGraphStore.getState().nodes).toBe(nodesBefore);
  });
});

describe("UX-012 — delete-heal atomique (une seule entrée d'historique)", () => {
  /// Séquence exacte du geste clavier : ReactFlow émet node-remove via
  /// onNodesChange (avec heals fusionnés) puis les edge-removes incidents
  /// via onEdgesChange. Le tout = UN pas d'undo — sinon l'opérateur
  /// retrouve une chaîne brisée dans un état qui n'a jamais existé.
  const setupChain = () => {
    const graph = makeSimpleGraph(3);
    // Insère Scale entre Circular et Output : eng-1 → scale-1 → out-1
    const nodes = [...graph.nodes, makeNode('scale-1', 'Scale', { factor: 1.5 })];
    const edges = [
      ...graph.edges.filter((e) => e.target !== 'out-1'),
      makeEdge('eng-1', 'scale-1'),
      makeEdge('scale-1', 'out-1'),
    ];
    useGraphStore.setState({ nodes, edges, _history: [], _historyIndex: -1 });
    useGraphStore.getState().pushHistory(); // baseline
  };

  it('delete+heal = une entrée, un undo restaure tout', () => {
    setupChain();
    const lenBefore = useGraphStore.getState()._history.length;
    const healEdge = makeEdge('eng-1', 'out-1');
    // 1. node-remove avec heals fusionnés (nouvelle signature)
    useGraphStore.getState().onNodesChangeWithHeal(
      [{ type: 'remove', id: 'scale-1' }],
      [healEdge],
    );
    // 2. edge-removes incidents (ReactFlow les émet séparément)
    useGraphStore.getState().onEdgesChange([
      { type: 'remove', id: 'e-eng-1-scale-1' },
      { type: 'remove', id: 'e-scale-1-out-1' },
    ]);

    // UNE seule entrée d'historique pour le geste entier
    expect(useGraphStore.getState()._history.length).toBe(lenBefore + 1);
    // État final : chaîne recousue directement eng-1 → out-1
    const st = useGraphStore.getState();
    expect(st.nodes.find((n) => n.id === 'scale-1')).toBeUndefined();
    expect(st.edges.find((e) => e.source === 'eng-1' && e.target === 'out-1')).toBeDefined();

    // UN undo → l'état pré-delete COMPLET revient (Scale + ses 2 edges)
    useGraphStore.getState().undo();
    const after = useGraphStore.getState();
    expect(after.nodes.find((n) => n.id === 'scale-1')).toBeDefined();
    expect(after.edges.find((e) => e.id === 'e-eng-1-scale-1')).toBeDefined();
    expect(after.edges.find((e) => e.id === 'e-scale-1-out-1')).toBeDefined();
  });
});
