/// <reference types="vitest/globals" />

import { describe, it, expect, beforeEach } from 'vitest';
import { useGraphStore, getInvokeCalls, resetStore, makeSlot, makeSimpleGraph } from './testHelpers';

beforeEach(() => {
  resetStore();
});

describe('addMoveSlot', () => {
  it('creates a new slot with default values', () => {
    useGraphStore.setState({ manualOscIds: [1, 2, 3], holProject: null } as any);
    useGraphStore.getState().addMoveSlot();

    const slots = (useGraphStore.getState() as any).moveSlots;
    expect(slots).toHaveLength(1);
    expect(slots[0].name).toBe('Move 1');
    expect(slots[0].templateId).toBe('circle');
    expect(slots[0].trackIds).toEqual([1, 2, 3]);
    // graphJson est construit à la création (slot self-contained : le GO
    // n'a pas besoin de rebuilder le template — la setlist rejoue le graphe
    // exact qui était affiché).
    expect(slots[0].graphJson).not.toBeNull();
    expect(slots[0].graphJson.nodes.length).toBeGreaterThan(0);
    expect(slots[0].movementId).toBeNull();
    expect(slots[0].isPreview).toBe(false);
    expect(slots[0].macros.speed).toBe(1.0);
    expect(slots[0].fadeDuration).toBe(2.0);
  });

  it('uses holProject tracks when available', () => {
    const holProject = {
      tracks: [{ id: 10 }, { id: 20 }, { id: 30 }] as any,
    };
    useGraphStore.setState({ holProject, manualOscIds: [1, 2, 3] } as any);
    useGraphStore.getState().addMoveSlot();

    const slots = (useGraphStore.getState() as any).moveSlots;
    expect(slots[0].trackIds).toEqual([10, 20, 30]);
  });

  it('auto-selects the new slot for editing', () => {
    useGraphStore.getState().addMoveSlot();

    const slots = (useGraphStore.getState() as any).moveSlots;
    expect((useGraphStore.getState() as any).editingSlotId).toBe(slots[0].id);
  });

  it('persists to localStorage', () => {
    useGraphStore.getState().addMoveSlot();
    const stored = JSON.parse(localStorage.getItem('stagespace-move-slots')!);
    expect(stored).toHaveLength(1);
  });

  // F6 — le défaut « toutes les tracks » recouvre les tracks des moves
  // LIVE : l'avertissement doit être donné à la création, pas découvert
  // au moment où le nouveau move vole les objets en jeu.
  it('warns when default tracks overlap live moves (F6)', async () => {
    const { toast } = await import('../../utils/toast-helpers');
    const { vi } = await import('vitest');
    const spy = vi.spyOn(toast, 'warning').mockClear();
    // Un move live couvre T1-T4 (movementId non-null = slot en jeu).
    useGraphStore.setState({
      manualOscIds: [1, 2, 3, 4, 5, 6, 7, 8],
      holProject: null,
      moveSlots: [makeSlot({ id: 'slot-live', name: 'Orbit', trackIds: [1, 2, 3, 4], movementId: 'mv-1' })],
    } as any);
    useGraphStore.getState().addMoveSlot();

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toContain('T1');
    expect(spy.mock.calls[0][0]).toContain('live');
  });

  it('stays silent in a fresh show — no live moves (F6)', async () => {
    const { toast } = await import('../../utils/toast-helpers');
    const { vi } = await import('vitest');
    const spy = vi.spyOn(toast, 'warning').mockClear();
    useGraphStore.getState().addMoveSlot();

    expect(spy).not.toHaveBeenCalled();
  });

  it('stays silent when overlap exists only with stopped slots (F6)', async () => {
    const { toast } = await import('../../utils/toast-helpers');
    const { vi } = await import('vitest');
    const spy = vi.spyOn(toast, 'warning').mockClear();
    // Mêmes tracks mais movementId null — rien ne joue, pas de conflit.
    useGraphStore.setState({
      moveSlots: [makeSlot({ id: 'slot-idle', name: 'Idle', trackIds: [1, 2, 3, 4], movementId: null })],
    } as any);
    useGraphStore.getState().addMoveSlot();

    expect(spy).not.toHaveBeenCalled();
  });
});

describe('removeMoveSlot', () => {
  it('removes the slot from moveSlots', () => {
    const slot = makeSlot({ id: 'slot-1' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    useGraphStore.getState().removeMoveSlot('slot-1');
    expect((useGraphStore.getState() as any).moveSlots).toHaveLength(0);
  });

  it('removes from setlistOrder', () => {
    const slot = makeSlot({ id: 'slot-1' });
    useGraphStore.setState({ moveSlots: [slot], setlistOrder: ['slot-1'] } as any);
    useGraphStore.getState().removeMoveSlot('slot-1');
    expect((useGraphStore.getState() as any).setlistOrder).toHaveLength(0);
  });

  it('deselects editingSlotId if it was the removed slot', () => {
    const slot = makeSlot({ id: 'slot-1' });
    useGraphStore.setState({ moveSlots: [slot], editingSlotId: 'slot-1' } as any);
    useGraphStore.getState().removeMoveSlot('slot-1');
    expect((useGraphStore.getState() as any).editingSlotId).toBeNull();
  });

  it('keeps editingSlotId if it was a different slot', () => {
    const slot1 = makeSlot({ id: 'slot-1' });
    const slot2 = makeSlot({ id: 'slot-2' });
    useGraphStore.setState({ moveSlots: [slot1, slot2], editingSlotId: 'slot-2' } as any);
    useGraphStore.getState().removeMoveSlot('slot-1');
    expect((useGraphStore.getState() as any).editingSlotId).toBe('slot-2');
  });

  it('resets currentSetlistIndex to -1 when setlist becomes shorter than index', () => {
    useGraphStore.setState({
      moveSlots: [makeSlot({ id: 'a' }), makeSlot({ id: 'b' }), makeSlot({ id: 'c' })],
      setlistOrder: ['a', 'b', 'c'],
      currentSetlistIndex: 2,
    } as any);
    // Remove 'c' (the last item) — newSetlist has length 2, index 2 >= 2 → -1
    useGraphStore.getState().removeMoveSlot('c');
    expect((useGraphStore.getState() as any).currentSetlistIndex).toBe(-1);
  });

  it('keeps currentSetlistIndex when removing item after it', () => {
    useGraphStore.setState({
      moveSlots: [makeSlot({ id: 'a' }), makeSlot({ id: 'b' }), makeSlot({ id: 'c' })],
      setlistOrder: ['a', 'b', 'c'],
      currentSetlistIndex: 1,
    } as any);
    // Remove 'c' (after index 1) — newSetlist has length 2, index 1 < 2 → stays 1
    useGraphStore.getState().removeMoveSlot('c');
    expect((useGraphStore.getState() as any).currentSetlistIndex).toBe(1);
  });
});

describe('renameMoveSlot', () => {
  it('renames the slot', () => {
    useGraphStore.setState({ moveSlots: [makeSlot({ id: 'slot-1', name: 'Old' })] } as any);
    useGraphStore.getState().renameMoveSlot('slot-1', 'New Name');
    expect((useGraphStore.getState() as any).moveSlots[0].name).toBe('New Name');
  });

  it('does nothing if slot not found', () => {
    useGraphStore.setState({ moveSlots: [makeSlot({ id: 'slot-1' })] } as any);
    useGraphStore.getState().renameMoveSlot('nonexistent', 'New');
    expect((useGraphStore.getState() as any).moveSlots[0].name).toBe('Test Move');
  });
});

describe('setSlotFadeDuration', () => {
  it('updates fade duration', () => {
    useGraphStore.setState({ moveSlots: [makeSlot({ id: 'slot-1', fadeDuration: 2.0 })] } as any);
    useGraphStore.getState().setSlotFadeDuration('slot-1', 5.0);
    expect((useGraphStore.getState() as any).moveSlots[0].fadeDuration).toBe(5.0);
  });
});

describe('toggleSlotPreview', () => {
  it('toggles preview mode', () => {
    useGraphStore.setState({ moveSlots: [makeSlot({ id: 'slot-1', isPreview: false })] } as any);
    useGraphStore.getState().toggleSlotPreview('slot-1');
    expect((useGraphStore.getState() as any).moveSlots[0].isPreview).toBe(true);
    useGraphStore.getState().toggleSlotPreview('slot-1');
    expect((useGraphStore.getState() as any).moveSlots[0].isPreview).toBe(false);
  });
});

describe('setSlotMacros', () => {
  it('merges macros partially', () => {
    useGraphStore.setState({ moveSlots: [makeSlot({ id: 'slot-1' })] } as any);
    useGraphStore.getState().setSlotMacros('slot-1', { speed: 2.0, scale: 3.0 });
    const macros = (useGraphStore.getState() as any).moveSlots[0].macros;
    expect(macros.speed).toBe(2.0);
    expect(macros.scale).toBe(3.0);
    // Other macros should be unchanged
    expect(macros.shiftX).toBe(0);
    expect(macros.yaw).toBe(0);
  });

  it('pushes speed to backend when movement is active', async () => {
    useGraphStore.setState({ moveSlots: [makeSlot({ id: 'slot-1', movementId: 'mv-1' })] } as any);
    useGraphStore.getState().setSlotMacros('slot-1', { speed: 1.5 });

    // Wait for the async invoke
    await new Promise((r) => setTimeout(r, 10));

    const speedCalls = getInvokeCalls().filter((c) => c.cmd === 'set_move_speed');
    expect(speedCalls.length).toBeGreaterThan(0);
    expect(speedCalls[0].args?.speed).toBe(1.5);
  });

  it('does NOT push speed when movement is not active', async () => {
    useGraphStore.setState({ moveSlots: [makeSlot({ id: 'slot-1', movementId: null })] } as any);
    useGraphStore.getState().setSlotMacros('slot-1', { speed: 1.5 });

    await new Promise((r) => setTimeout(r, 10));
    const speedCalls = getInvokeCalls().filter((c) => c.cmd === 'set_move_speed');
    expect(speedCalls).toHaveLength(0);
  });
});

describe('setSlotTracks', () => {
  it('updates trackIds sorted', () => {
    useGraphStore.setState({ moveSlots: [makeSlot({ id: 'slot-1', trackIds: [1, 2] })] } as any);
    useGraphStore.getState().setSlotTracks('slot-1', [5, 3, 1]);
    expect((useGraphStore.getState() as any).moveSlots[0].trackIds).toEqual([1, 3, 5]);
  });

  it('syncs n_objects in graphJson when graph exists', () => {
    const graph = makeSimpleGraph(2);
    useGraphStore.setState({
      moveSlots: [makeSlot({ id: 'slot-1', trackIds: [1, 2], graphJson: graph })],
    } as any);
    useGraphStore.getState().setSlotTracks('slot-1', [1, 2, 3]);

    const slot = (useGraphStore.getState() as any).moveSlots[0];
    const objectsNode = slot.graphJson.nodes.find((n: any) => n.data.type === 'Objects');
    expect((objectsNode.data as any).params.n_objects).toBe(3);
    const engineNode = slot.graphJson.nodes.find((n: any) => n.data.type === 'Circular');
    expect((engineNode.data as any).params.n_objects).toBe(3);
  });

  it('syncs selectedTrackIds when it is the editing slot', () => {
    useGraphStore.setState({
      moveSlots: [makeSlot({ id: 'slot-1', trackIds: [1, 2] })],
      editingSlotId: 'slot-1',
      selectedTrackIds: new Set([1, 2]),
    } as any);
    useGraphStore.getState().setSlotTracks('slot-1', [3, 4]);
    expect(Array.from((useGraphStore.getState() as any).selectedTrackIds)).toEqual([3, 4]);
  });

  it('does NOT sync selectedTrackIds when it is NOT the editing slot', () => {
    useGraphStore.setState({
      moveSlots: [makeSlot({ id: 'slot-1', trackIds: [1, 2] })],
      editingSlotId: 'slot-other',
      selectedTrackIds: new Set([1, 2]),
    } as any);
    useGraphStore.getState().setSlotTracks('slot-1', [3, 4]);
    expect(Array.from((useGraphStore.getState() as any).selectedTrackIds)).toEqual([1, 2]);
  });
});

// ─── Setlist operations ───

describe('addToSetlist', () => {
  it('adds a slot to the setlist', () => {
    useGraphStore.getState().addToSetlist('slot-1');
    expect((useGraphStore.getState() as any).setlistOrder).toEqual(['slot-1']);
  });

  it('prevents duplicates', () => {
    useGraphStore.setState({ setlistOrder: ['slot-1'] } as any);
    useGraphStore.getState().addToSetlist('slot-1');
    expect((useGraphStore.getState() as any).setlistOrder).toEqual(['slot-1']);
  });
});

describe('removeFromSetlist', () => {
  it('removes from setlist', () => {
    useGraphStore.setState({ setlistOrder: ['a', 'b', 'c'] } as any);
    useGraphStore.getState().removeFromSetlist('b');
    expect((useGraphStore.getState() as any).setlistOrder).toEqual(['a', 'c']);
  });

  it('decrements currentSetlistIndex if removed item was before it', () => {
    useGraphStore.setState({ setlistOrder: ['a', 'b', 'c'], currentSetlistIndex: 2 } as any);
    useGraphStore.getState().removeFromSetlist('a');
    expect((useGraphStore.getState() as any).currentSetlistIndex).toBe(1);
  });

  it('does NOT change currentSetlistIndex if removed item was after it', () => {
    useGraphStore.setState({ setlistOrder: ['a', 'b', 'c'], currentSetlistIndex: 1 } as any);
    useGraphStore.getState().removeFromSetlist('c');
    expect((useGraphStore.getState() as any).currentSetlistIndex).toBe(1);
  });
});

describe('moveSetlistItem', () => {
  it('moves item up', () => {
    useGraphStore.setState({ setlistOrder: ['a', 'b', 'c'] } as any);
    useGraphStore.getState().moveSetlistItem(2, 'up');
    expect((useGraphStore.getState() as any).setlistOrder).toEqual(['a', 'c', 'b']);
  });

  it('moves item down', () => {
    useGraphStore.setState({ setlistOrder: ['a', 'b', 'c'] } as any);
    useGraphStore.getState().moveSetlistItem(0, 'down');
    expect((useGraphStore.getState() as any).setlistOrder).toEqual(['b', 'a', 'c']);
  });

  it('does nothing at top boundary', () => {
    useGraphStore.setState({ setlistOrder: ['a', 'b', 'c'] } as any);
    useGraphStore.getState().moveSetlistItem(0, 'up');
    expect((useGraphStore.getState() as any).setlistOrder).toEqual(['a', 'b', 'c']);
  });

  it('does nothing at bottom boundary', () => {
    useGraphStore.setState({ setlistOrder: ['a', 'b', 'c'] } as any);
    useGraphStore.getState().moveSetlistItem(2, 'down');
    expect((useGraphStore.getState() as any).setlistOrder).toEqual(['a', 'b', 'c']);
  });
});

describe('goToNextMove', () => {
  it('returns error message on empty setlist', async () => {
    const result = await useGraphStore.getState().goToNextMove();
    expect(result.ok).toBe(false);
    expect(result.message).toContain('Empty setlist');
  });

  it('returns error message at end of setlist', async () => {
    useGraphStore.setState({
      setlistOrder: ['slot-1'],
      currentSetlistIndex: 0,
      moveSlots: [makeSlot({ id: 'slot-1' })],
    } as any);
    const result = await useGraphStore.getState().goToNextMove();
    expect(result.ok).toBe(false);
    expect(result.message).toContain('End of setlist');
  });

  it('returns error if next slot not found', async () => {
    useGraphStore.setState({
      setlistOrder: ['slot-1', 'slot-missing'],
      currentSetlistIndex: 0,
      moveSlots: [makeSlot({ id: 'slot-1' })],
    } as any);
    const result = await useGraphStore.getState().goToNextMove();
    expect(result.ok).toBe(false);
    expect(result.message).toContain('not found');
  });
});

describe('syncSlotMovements', () => {
  it('clears stale movementIds', () => {
    useGraphStore.setState({
      moveSlots: [
        makeSlot({ id: 'slot-1', movementId: 'mv-active' }),
        makeSlot({ id: 'slot-2', movementId: 'mv-stale' }),
      ],
      movements: [{ id: 'mv-active' }],
    } as any);
    useGraphStore.getState().syncSlotMovements();

    const slots = (useGraphStore.getState() as any).moveSlots;
    expect(slots[0].movementId).toBe('mv-active');
    expect(slots[1].movementId).toBeNull();
  });

  it('does nothing when no stale movements', () => {
    useGraphStore.setState({
      moveSlots: [makeSlot({ id: 'slot-1', movementId: 'mv-1' })],
      movements: [{ id: 'mv-1' }],
    } as any);
    useGraphStore.getState().syncSlotMovements();
    expect((useGraphStore.getState() as any).moveSlots[0].movementId).toBe('mv-1');
  });

  it('rebinds a respawned movement to its slot by name after cue recall', () => {
    // Recall : le backend respawn sous l'id du SNAPSHOT (≠ movementId
    // runtime du slot). Sans rebind, le slot affiche "ready" pendant
    // que son move tourne (orphan mv-*).
    useGraphStore.setState({
      moveSlots: [
        makeSlot({ id: 'slot-1', name: 'Orbit', movementId: 'mv-old-stale' }),
      ],
      movements: [{ id: 'mv-snapshot', name: 'Orbit', is_preview: false }],
    } as any);
    useGraphStore.getState().syncSlotMovements();
    expect((useGraphStore.getState() as any).moveSlots[0].movementId).toBe('mv-snapshot');
  });

  it('does not rebind when the slot name is ambiguous', () => {
    useGraphStore.setState({
      moveSlots: [
        makeSlot({ id: 'slot-1', name: 'Orbit', movementId: null }),
        makeSlot({ id: 'slot-2', name: 'Orbit', movementId: null }),
      ],
      movements: [{ id: 'mv-snapshot', name: 'Orbit', is_preview: false }],
    } as any);
    useGraphStore.getState().syncSlotMovements();
    const slots = (useGraphStore.getState() as any).moveSlots;
    expect(slots[0].movementId).toBeNull();
    expect(slots[1].movementId).toBeNull();
  });

  it('does not rebind on preview mismatch', () => {
    useGraphStore.setState({
      moveSlots: [makeSlot({ id: 'slot-1', name: 'Orbit', isPreview: true })],
      movements: [{ id: 'mv-snapshot', name: 'Orbit', is_preview: false }],
    } as any);
    useGraphStore.getState().syncSlotMovements();
    expect((useGraphStore.getState() as any).moveSlots[0].movementId).toBeNull();
  });

  it('remembers lastMovementId when a binding goes stale', () => {
    useGraphStore.setState({
      moveSlots: [makeSlot({ id: 'slot-1', movementId: 'mv-stale' })],
      movements: [],
    } as any);
    useGraphStore.getState().syncSlotMovements();
    const sl = (useGraphStore.getState() as any).moveSlots[0];
    expect(sl.movementId).toBeNull();
    expect(sl.lastMovementId).toBe('mv-stale');
  });

  it('rebinds by lastMovementId even after the slot is renamed', () => {
    // Scénario : slot "Orbit" joue mv-A → cue stocké (snap.id = mv-A) →
    // slot stoppé puis renommé "Poursuite" → cue recall respawn sous mv-A.
    // Le match par nom échoue ("Poursuite" ≠ "Orbit") — l'id exact sauve.
    useGraphStore.setState({
      moveSlots: [
        makeSlot({ id: 'slot-1', name: 'Poursuite', lastMovementId: 'mv-A' }),
      ],
      movements: [{ id: 'mv-A', name: 'Orbit', is_preview: false }],
    } as any);
    useGraphStore.getState().syncSlotMovements();
    expect((useGraphStore.getState() as any).moveSlots[0].movementId).toBe('mv-A');
  });

  it('prefers the id match over a colliding slot name', () => {
    // Un autre slot libre porte le même nom que le move respawné — le
    // match par id doit gagner pour le slot qui possédait vraiment cet id.
    useGraphStore.setState({
      moveSlots: [
        makeSlot({ id: 'slot-1', name: 'Orbit', lastMovementId: 'mv-A' }),
        makeSlot({ id: 'slot-2', name: 'Orbit' }),
      ],
      movements: [{ id: 'mv-A', name: 'Orbit', is_preview: false }],
    } as any);
    useGraphStore.getState().syncSlotMovements();
    const slots = (useGraphStore.getState() as any).moveSlots;
    expect(slots[0].movementId).toBe('mv-A');
    expect(slots[1].movementId).toBeNull();
  });

  // U1 — passe 0 : rebind par le slot_id estampillé dans le snapshot au
  // store. C'est le seul signal qui répare les shows à ids sémantiques
  // (mv-orbit) dont les slots sont nommés en prose (« Socle — napes
  // basses ») — 0% de match par nom ni par lastMovementId au 1er recall.
  describe('passe 0 — rebind par slot_id du snapshot (U1)', () => {
    const cueWith = (moves: unknown[], id = 'cue-1') => ({
      id,
      cue_number: '1',
      name: 'Cue 1',
      moves,
    });

    it('rebinds exactly by stamped slot_id despite prose names and semantic ids', async () => {
      const { useCuelistStore } = await import('../useCuelistStore');
      useCuelistStore.setState({
        cues: [cueWith([{ id: 'mv-socle', name: 'Socle', slot_id: 'slot-1' }])],
        currentCueIndex: 0,
      } as any);
      useGraphStore.setState({
        moveSlots: [makeSlot({ id: 'slot-1', name: 'Socle — napes basses' })],
        movements: [{ id: 'mv-socle', name: 'Socle', is_preview: false }],
      } as any);
      useGraphStore.getState().syncSlotMovements();
      expect((useGraphStore.getState() as any).moveSlots[0].movementId).toBe('mv-socle');
      useCuelistStore.setState({ cues: [], currentCueIndex: -1 } as any);
    });

    it('does not rebind when the stamped slot is already driving another move', async () => {
      const { useCuelistStore } = await import('../useCuelistStore');
      useCuelistStore.setState({
        cues: [cueWith([{ id: 'mv-socle', name: 'Socle', slot_id: 'slot-1' }])],
        currentCueIndex: 0,
      } as any);
      useGraphStore.setState({
        moveSlots: [makeSlot({ id: 'slot-1', name: 'Socle — napes basses', movementId: 'mv-other' })],
        movements: [
          { id: 'mv-other', name: 'Autre', is_preview: false },
          { id: 'mv-socle', name: 'Socle', is_preview: false },
        ],
      } as any);
      useGraphStore.getState().syncSlotMovements();
      expect((useGraphStore.getState() as any).moveSlots[0].movementId).toBe('mv-other');
      useCuelistStore.setState({ cues: [], currentCueIndex: -1 } as any);
    });

    it('falls through to name/id passes when the snapshot carries no slot_id', async () => {
      const { useCuelistStore } = await import('../useCuelistStore');
      useCuelistStore.setState({
        cues: [cueWith([{ id: 'mv-orbit', name: 'Orbit' }])],
        currentCueIndex: 0,
      } as any);
      useGraphStore.setState({
        moveSlots: [makeSlot({ id: 'slot-1', name: 'Orbit' })],
        movements: [{ id: 'mv-orbit', name: 'Orbit', is_preview: false }],
      } as any);
      useGraphStore.getState().syncSlotMovements();
      // Pas de slot_id → la passe 2 (nom exact) prend le relais.
      expect((useGraphStore.getState() as any).moveSlots[0].movementId).toBe('mv-orbit');
      useCuelistStore.setState({ cues: [], currentCueIndex: -1 } as any);
    });
  });
});

describe('duplicateMoveSlot', () => {
  it('clone graph+tracks+macros, insère après la source, oscIndex unique', () => {
    const slot = makeSlot({ id: 'slot-1', name: 'Circle A', trackIds: [5, 6], oscIndex: 3 });
    const other = makeSlot({ id: 'slot-2', oscIndex: 7 });
    useGraphStore.setState({ moveSlots: [slot, other] } as any);
    useGraphStore.getState().duplicateMoveSlot('slot-1');
    const slots = (useGraphStore.getState() as any).moveSlots;
    expect(slots).toHaveLength(3);
    const clone = slots[1]; // inséré juste après la source
    expect(clone.name).toBe('Circle A copy');
    expect(clone.id).not.toBe('slot-1');
    expect(clone.trackIds).toEqual([5, 6]);
    // selectSlotForEditing resynchronise le node Objects → la structure
    // est la même mais les params reflètent les trackIds hérités.
    expect(clone.graphJson.nodes.map((n: any) => n.data.type)).toEqual(
      slot.graphJson.nodes.map((n: any) => n.data.type),
    );
    expect(clone.oscIndex).toBe(8); // max+1, jamais de collision /stagespace/slot
    expect(clone.movementId).toBeNull();
  });

  it('le clone est deep-copié — éditer son graphe ne mute pas la source', () => {
    const slot = makeSlot({ id: 'slot-1' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    useGraphStore.getState().duplicateMoveSlot('slot-1');
    const slots = (useGraphStore.getState() as any).moveSlots;
    slots[1].graphJson.nodes[0].data.params = { mutated: true };
    expect(slots[0].graphJson.nodes[0].data.params.mutated).toBeUndefined();
  });

  it('n entre pas dans la setlist — l ordre du spectacle reste délibéré', () => {
    const slot = makeSlot({ id: 'slot-1' });
    useGraphStore.setState({ moveSlots: [slot], setlistOrder: ['slot-1'] } as any);
    useGraphStore.getState().duplicateMoveSlot('slot-1');
    expect((useGraphStore.getState() as any).setlistOrder).toEqual(['slot-1']);
  });

  it('sélectionne le duplicata pour édition', () => {
    const slot = makeSlot({ id: 'slot-1' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    useGraphStore.getState().duplicateMoveSlot('slot-1');
    const slots = (useGraphStore.getState() as any).moveSlots;
    expect((useGraphStore.getState() as any).editingSlotId).toBe(slots[1].id);
  });

  it('slot inconnu → no-op', () => {
    useGraphStore.setState({ moveSlots: [] } as any);
    useGraphStore.getState().duplicateMoveSlot('nope');
    expect((useGraphStore.getState() as any).moveSlots).toHaveLength(0);
  });
});

describe('stateful graph playback guards', () => {
  // Engine à état (Swarm…) : backward/ping-pong/phase spread re-simulent
  // depuis t=0 à chaque eval → worker gelé → stale-kill. Le store refuse
  // en amont (même règle que le guard backend) — pas d'état injouable
  // persisté, pas de désync avec le move en cours.
  const swarmGraph = () => ({
    nodes: [
      { id: 'o', type: 'custom', position: { x: 0, y: 0 }, data: { label: 'Objects', type: 'Objects', params: { n_objects: 3 } } },
      { id: 'd', type: 'custom', position: { x: 0, y: 0 }, data: { label: 'Duration', type: 'Duration', params: { duration: 4 } } },
      { id: 'sw', type: 'custom', position: { x: 0, y: 0 }, data: { label: 'Swarm', type: 'Swarm', params: {} } },
      { id: 'out', type: 'custom', position: { x: 0, y: 0 }, data: { label: 'Output', type: 'Output', params: {} } },
    ],
    edges: [],
  });

  it('setSlotDirection refuse backward/ping_pong sur graphe stateful', () => {
    const slot = makeSlot({ id: 'sw-1', graphJson: swarmGraph(), movementId: 'mv-1', direction: 'forward' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    useGraphStore.getState().setSlotDirection('sw-1', 'backward');
    expect((useGraphStore.getState() as any).moveSlots[0].direction).toBe('forward');
    useGraphStore.getState().setSlotDirection('sw-1', 'ping_pong');
    expect((useGraphStore.getState() as any).moveSlots[0].direction).toBe('forward');
    // Aucun invoke live n'est parti — le move tourne toujours forward.
    expect(getInvokeCalls().filter((c) => c.cmd === 'set_move_playback_mode')).toHaveLength(0);
  });

  it('setSlotDirection autorise backward sur graphe non-stateful', () => {
    const slot = makeSlot({ id: 'c-1', movementId: 'mv-1', direction: 'forward' }); // Circular
    useGraphStore.setState({ moveSlots: [slot] } as any);
    useGraphStore.getState().setSlotDirection('c-1', 'backward');
    expect((useGraphStore.getState() as any).moveSlots[0].direction).toBe('backward');
    expect(getInvokeCalls().some((c) => c.cmd === 'set_move_playback_mode')).toBe(true);
  });

  it('updateSlotAnimationFields filtre phaseSpread sur graphe stateful', () => {
    const slot = makeSlot({ id: 'sw-1', graphJson: swarmGraph() });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    useGraphStore.getState().updateSlotAnimationFields('sw-1', { phaseSpread: 0.5 });
    expect((useGraphStore.getState() as any).moveSlots[0].phaseSpread).toBe(0);
    // Les autres champs passent quand même.
    useGraphStore.getState().updateSlotAnimationFields('sw-1', { phaseSpread: 0.5, fadeIn: 1.2 });
    const s = (useGraphStore.getState() as any).moveSlots[0];
    expect(s.phaseSpread).toBe(0);
    expect(s.fadeIn).toBe(1.2);
  });

  it('updateSlotAnimationFields laisse phaseSpread sur graphe non-stateful', () => {
    const slot = makeSlot({ id: 'c-1' });
    useGraphStore.setState({ moveSlots: [slot] } as any);
    useGraphStore.getState().updateSlotAnimationFields('c-1', { phaseSpread: 0.5 });
    expect((useGraphStore.getState() as any).moveSlots[0].phaseSpread).toBe(0.5);
  });
});

describe('moveSlotToIndex — UX-013 réorganisation des pads', () => {
  const setup3 = () => {
    useGraphStore.setState({
      moveSlots: [makeSlot({ id: 'a' }), makeSlot({ id: 'b' }), makeSlot({ id: 'c' })],
    });
  };
  const ids = () => useGraphStore.getState().moveSlots.map((s) => s.id);

  it('déplace un slot vers un index plus grand (insertion, pas swap)', () => {
    setup3();
    useGraphStore.getState().moveSlotToIndex('a', 2);
    expect(ids()).toEqual(['b', 'c', 'a']);
  });

  it('déplace un slot vers un index plus petit', () => {
    setup3();
    useGraphStore.getState().moveSlotToIndex('c', 0);
    expect(ids()).toEqual(['c', 'a', 'b']);
  });

  it('déplacement adjacent avant/arrière', () => {
    setup3();
    useGraphStore.getState().moveSlotToIndex('a', 1);
    expect(ids()).toEqual(['b', 'a', 'c']);
    useGraphStore.getState().moveSlotToIndex('a', 0);
    expect(ids()).toEqual(['a', 'b', 'c']);
  });

  it('même index = no-op stable', () => {
    setup3();
    useGraphStore.getState().moveSlotToIndex('b', 1);
    expect(ids()).toEqual(['a', 'b', 'c']);
  });

  it('id inconnu = no-op', () => {
    setup3();
    useGraphStore.getState().moveSlotToIndex('zzz', 0);
    expect(ids()).toEqual(['a', 'b', 'c']);
  });

  it('index hors bornes clampé', () => {
    setup3();
    useGraphStore.getState().moveSlotToIndex('a', 99);
    expect(ids()).toEqual(['b', 'c', 'a']);
  });

  it('persiste le nouvel ordre dans localStorage', () => {
    setup3();
    useGraphStore.getState().moveSlotToIndex('c', 0);
    const stored = JSON.parse(localStorage.getItem('stagespace-move-slots')!);
    expect(stored.map((s: { id: string }) => s.id)).toEqual(['c', 'a', 'b']);
  });

  it('la setlist (ordre du spectacle) est indépendante du mur de pads', () => {
    setup3();
    useGraphStore.setState({ setlistOrder: ['a', 'b', 'c'] });
    useGraphStore.getState().moveSlotToIndex('a', 2);
    expect(useGraphStore.getState().setlistOrder).toEqual(['a', 'b', 'c']);
  });
});

describe('moveSetlistItemTo — UX-020 repositionnement direct setlist', () => {
  // Sert le menu position de la ligne Atelier (Move to top/end) et le
  // drag-reorder des rows setlist de la surface Jeu — insertion à
  // l'index cible plutôt que la répétition des pas up/down.
  const setup3 = () => {
    useGraphStore.setState({
      moveSlots: [makeSlot({ id: 'a' }), makeSlot({ id: 'b' }), makeSlot({ id: 'c' })],
      setlistOrder: ['a', 'b', 'c'],
    });
  };
  const order = () => useGraphStore.getState().setlistOrder;

  it('déplace vers un index plus grand (insertion, pas swap)', () => {
    setup3();
    useGraphStore.getState().moveSetlistItemTo('a', 2);
    expect(order()).toEqual(['b', 'c', 'a']);
  });

  it('déplace vers un index plus petit', () => {
    setup3();
    useGraphStore.getState().moveSetlistItemTo('c', 0);
    expect(order()).toEqual(['c', 'a', 'b']);
  });

  it('même index = no-op stable', () => {
    setup3();
    useGraphStore.getState().moveSetlistItemTo('b', 1);
    expect(order()).toEqual(['a', 'b', 'c']);
  });

  it('id absent de la setlist = no-op', () => {
    setup3();
    useGraphStore.getState().moveSetlistItemTo('zzz', 0);
    expect(order()).toEqual(['a', 'b', 'c']);
  });

  it('index hors bornes clampé', () => {
    setup3();
    useGraphStore.getState().moveSetlistItemTo('a', 99);
    expect(order()).toEqual(['b', 'c', 'a']);
    useGraphStore.getState().moveSetlistItemTo('a', -5);
    expect(order()).toEqual(['a', 'b', 'c']);
  });

  it('persiste le nouvel ordre dans localStorage', () => {
    setup3();
    useGraphStore.getState().moveSetlistItemTo('c', 0);
    const stored = JSON.parse(localStorage.getItem('stagespace-move-setlist')!);
    expect(stored).toEqual(['c', 'a', 'b']);
  });
});

