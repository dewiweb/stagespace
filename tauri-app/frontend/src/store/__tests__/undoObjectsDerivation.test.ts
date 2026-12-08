/// <reference types="vitest/globals" />

// R5 — undo du node editor : le champ « Linked Tracks » du node Objects ne
// doit PAS sauter à vide après un undo. La dérivation track_ids est une
// projection de la sélection, pas une donnée du graphe — undo/redo la
// re-dérivent, et la baseline de l'historique est capturée après elle.

import { describe, it, expect, beforeEach } from 'vitest';
import { useGraphStore, resetStore, makeSlot, makeNode } from './testHelpers';

function objectsParams() {
  const obj = useGraphStore.getState().nodes.find((n) => n.data.type === 'Objects');
  return (obj?.data as { params?: Record<string, unknown> })?.params ?? {};
}

describe('undo — dérivation Objects (R5)', () => {
  beforeEach(() => resetStore());

  function setupSlotWithEmptyTrackIds() {
    // Graphe stocké « vide = suit le slot » — pas de track_ids persistés,
    // exactement la forme des slots du show exemple du finding.
    const slot = makeSlot({ id: 'slot-r5', name: 'Orbit', trackIds: [1, 2, 3, 4] });
    useGraphStore.setState({ moveSlots: [slot] } as never);
    useGraphStore.getState().selectSlotForEditing('slot-r5');
  }

  it('la sélection dérive les track_ids affichés', () => {
    setupSlotWithEmptyTrackIds();
    expect(objectsParams().track_ids).toEqual([1, 2, 3, 4]);
  });

  it('undo après ajout de node — tracks affichées préservées (le finding)', () => {
    setupSlotWithEmptyTrackIds();
    // Geste exact du finding : ajout d'un node puis Ctrl+Z.
    useGraphStore.getState().addNode(makeNode('extra-1', 'Output', {}));
    useGraphStore.getState().undo();

    // Le node ajouté est retiré…
    expect(useGraphStore.getState().nodes.find((n) => n.id === 'extra-1')).toBeUndefined();
    // …mais l'affichage des tracks NE saute PAS — la sémantique n'a
    // jamais été perdue, l'affichage ne doit pas prétendre le contraire.
    expect(objectsParams().track_ids).toEqual([1, 2, 3, 4]);
    expect(objectsParams().n_objects).toBe(4);
  });

  it('redo — la re-dérivation tourne aussi sur ce chemin', () => {
    setupSlotWithEmptyTrackIds();
    useGraphStore.getState().addNode(makeNode('extra-1', 'Output', {}));
    useGraphStore.getState().undo();
    useGraphStore.getState().redo();

    // NB : les entrées d'historique sont des pré-images — la toute
    // dernière mutation n'a pas de post-image (limite de design
    // préexistante, hors scope R5). Ce qui est verrouillé ici : quel que
    // soit le snapshot restauré, l'affichage des tracks reste dérivé.
    expect(objectsParams().track_ids).toEqual([1, 2, 3, 4]);
  });

  it('la baseline post-switch est le graphe dérivé — premier undo sans perte visuelle', () => {
    setupSlotWithEmptyTrackIds();
    // Premier undo possible sans aucun edit intermédiaire = retour à la
    // baseline. Elle doit être le graphe TEL QUE VU à l'ouverture.
    useGraphStore.getState().addNode(makeNode('extra-1', 'Output', {}));
    useGraphStore.getState().undo();
    // Un second undo est un no-op (index 0) mais ne doit surtout pas
    // dégrader l'affichage non plus.
    useGraphStore.getState().undo();
    expect(objectsParams().track_ids).toEqual([1, 2, 3, 4]);
  });
});
