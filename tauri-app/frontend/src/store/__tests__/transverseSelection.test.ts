/// VI4c — la sélection est transverse aux modes : manipSelection survit
/// aux entrées/sorties de manipulate et à cancelInteractionModes. Purge
/// explicite seulement (clic à vide — testé au niveau des gestes).
import { describe, it, expect, beforeEach } from 'vitest';
import { useGraphStore } from '../useGraphStore';

describe('VI4c — sélection transverse', () => {
  beforeEach(() => {
    useGraphStore.getState().setManipSelection(new Set());
    useGraphStore.getState().cancelInteractionModes();
  });

  it('manipSelection survit à la sortie du mode manipulate', () => {
    const s = useGraphStore.getState();
    s.setManipulateMode(true);
    useGraphStore.getState().setManipSelection(new Set([2, 5]));
    useGraphStore.getState().setManipulateMode(false);
    expect([...useGraphStore.getState().manipSelection].sort()).toEqual([2, 5]);
  });

  it('manipSelection survit à cancelInteractionModes (Esc en mode)', () => {
    const s = useGraphStore.getState();
    s.setManipulateMode(true);
    useGraphStore.getState().setManipSelection(new Set([3]));
    useGraphStore.getState().cancelInteractionModes();
    expect(useGraphStore.getState().manipSelection.has(3)).toBe(true);
  });

  it('la purge explicite reste disponible via setManipSelection', () => {
    useGraphStore.getState().setManipSelection(new Set([1, 2]));
    useGraphStore.getState().setManipSelection(new Set());
    expect(useGraphStore.getState().manipSelection.size).toBe(0);
  });
});
