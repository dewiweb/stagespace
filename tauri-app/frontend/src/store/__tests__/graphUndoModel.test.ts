/// Verrou UX-010 — modèle undo/redo du graphe. Deux cassures prouvées live :
/// 1. load sans baseline → le premier ctrl+z est inerte (garde idx<=0)
/// 2. restauration décalée d'un cran → l'undo saute DEUX états d'un coup
import { describe, it, expect, beforeEach } from 'vitest';
import { useGraphStore } from '../useGraphStore';
import { makeSimpleGraph, makeNode } from './testHelpers';

function resetStore() {
  const g = makeSimpleGraph(3);
  useGraphStore.setState({
    nodes: g.nodes,
    edges: g.edges,
    _history: [],
    _historyIndex: -1,
    canUndo: false,
    canRedo: false,
  } as never);
  return g;
}

describe('UX-010 — modèle undo graphe', () => {
  beforeEach(() => { resetStore(); });

  it('cassure 1 : baseline posée au reset-load → le PREMIER undo fonctionne', () => {
    // Simule le load corrigé : baseline obligatoire après reset.
    useGraphStore.getState().pushHistory(); // baseline (posée par le load en production)
    const before = useGraphStore.getState().nodes.length;
    useGraphStore.getState().addNode(makeNode('lin-1', 'Linear', {}));
    expect(useGraphStore.getState().nodes.length).toBe(before + 1);
    useGraphStore.getState().undo();
    expect(useGraphStore.getState().nodes.length).toBe(before);
    expect(useGraphStore.getState().nodes.some((n) => n.id === 'lin-1')).toBe(false);
  });

  it('cassure 2 : deux edits puis UN undo — seul le DERNIER edit est défait', () => {
    useGraphStore.getState().pushHistory(); // baseline (posée par le load en production)
    useGraphStore.getState().addNode(makeNode('lin-1', 'Linear', {}));
    useGraphStore.getState().addNode(makeNode('spi-1', 'Spiral', {}));
    useGraphStore.getState().undo();
    const s = useGraphStore.getState();
    // Le dernier ajout (Spiral) est défait — mais Linear doit SURVIVRE.
    expect(s.nodes.some((n) => n.id === 'spi-1')).toBe(false);
    expect(s.nodes.some((n) => n.id === 'lin-1')).toBe(true);
  });

  it('redo symétrique : undo puis redo ré-applique l edit exact', () => {
    useGraphStore.getState().pushHistory(); // baseline (posée par le load en production)
    useGraphStore.getState().addNode(makeNode('lin-1', 'Linear', {}));
    useGraphStore.getState().undo();
    expect(useGraphStore.getState().nodes.some((n) => n.id === 'lin-1')).toBe(false);
    useGraphStore.getState().redo();
    expect(useGraphStore.getState().nodes.some((n) => n.id === 'lin-1')).toBe(true);
  });

  it('chaîne complète : 3 edits, 3 undos pas à pas, retour exact à la baseline', () => {
    useGraphStore.getState().pushHistory(); // baseline (posée par le load en production)
    const baseCount = useGraphStore.getState().nodes.length;
    for (const [id, ty] of [['a1', 'Linear'], ['a2', 'Spiral'], ['a3', 'Wave']] as const) {
      useGraphStore.getState().addNode(makeNode(id, ty, {}));
    }
    expect(useGraphStore.getState().nodes.length).toBe(baseCount + 3);
    useGraphStore.getState().undo();
    expect(useGraphStore.getState().nodes.length).toBe(baseCount + 2);
    expect(useGraphStore.getState().nodes.some((n) => n.id === 'a2')).toBe(true);
    useGraphStore.getState().undo();
    expect(useGraphStore.getState().nodes.length).toBe(baseCount + 1);
    expect(useGraphStore.getState().nodes.some((n) => n.id === 'a1')).toBe(true);
    useGraphStore.getState().undo();
    expect(useGraphStore.getState().nodes.length).toBe(baseCount);
    // 4e undo : no-op au fond de pile
    useGraphStore.getState().undo();
    expect(useGraphStore.getState().nodes.length).toBe(baseCount);
  });

  it('une nouvelle mutation après undo invalide le redo', () => {
    useGraphStore.getState().pushHistory(); // baseline (posée par le load en production)
    useGraphStore.getState().addNode(makeNode('lin-1', 'Linear', {}));
    useGraphStore.getState().undo();
    useGraphStore.getState().addNode(makeNode('wav-1', 'Wave', {}));
    useGraphStore.getState().redo();
    // redo vide : lin-1 ne doit PAS réapparaître
    expect(useGraphStore.getState().nodes.some((n) => n.id === 'lin-1')).toBe(false);
    expect(useGraphStore.getState().nodes.some((n) => n.id === 'wav-1')).toBe(true);
  });
});
