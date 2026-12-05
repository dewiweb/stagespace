import { describe, it, expect, beforeEach } from 'vitest';
import { applyFormationShiftDelta } from '../formationDrag';
import { useGraphStore, resetStore, makeSlot } from '../../store/__tests__/testHelpers';
import { useMoveEditorStore } from '../../store/useMoveEditorStore';

describe('applyFormationShiftDelta', () => {
  beforeEach(() => {
    resetStore();
  });

  it('accumule le delta dans les macros du slot et synchronise la projection inspector', () => {
    const slot = makeSlot({
      id: 'slot-1',
      macros: { speed: 1, scale: 1, shiftX: 2, shiftY: -1, shiftZ: 0.5, yaw: 30, pitch: 0, roll: 0 },
    });
    useGraphStore.setState({ moveSlots: [slot], editingSlotId: 'slot-1' });
    useMoveEditorStore.getState().setCurrent({
      ...useMoveEditorStore.getState().current,
      offset_x: 2,
      offset_y: -1,
    });

    // Le drag horizontal ne touche pas la hauteur (dHeight omis = 0).
    expect(applyFormationShiftDelta('slot-1', 0.5, 0.25)).toEqual({ shiftX: 2.5, shiftY: -0.75, shiftZ: 0.5 });

    const macros = useGraphStore.getState().moveSlots[0].macros;
    expect(macros.shiftX).toBeCloseTo(2.5);
    expect(macros.shiftY).toBeCloseTo(-0.75);
    expect(macros.shiftZ).toBe(0.5);
    expect(macros.yaw).toBe(30);
    const current = useMoveEditorStore.getState().current;
    expect(current.offset_x).toBeCloseTo(2.5);
    expect(current.offset_y).toBeCloseTo(-0.75);

    // La hauteur est éditable depuis le passage au plan face caméra
    // (vue front/side — commit afaec5c) : troisième delta = shiftZ.
    expect(applyFormationShiftDelta('slot-1', 0, 0, 0.5)?.shiftZ).toBeCloseTo(1.0);
    expect(useGraphStore.getState().moveSlots[0].macros.shiftZ).toBeCloseTo(1.0);
    expect(useMoveEditorStore.getState().current.offset_z).toBeCloseTo(1.0);
  });

  it('plusieurs deltas s accumulent depuis l état courant (drag incrémental)', () => {
    const slot = makeSlot({ id: 'slot-1' });
    useGraphStore.setState({ moveSlots: [slot], editingSlotId: 'slot-1' });

    applyFormationShiftDelta('slot-1', 1, 2);
    applyFormationShiftDelta('slot-1', 0.5, -0.5);

    expect(useGraphStore.getState().moveSlots[0].macros.shiftX).toBeCloseTo(1.5);
    expect(useGraphStore.getState().moveSlots[0].macros.shiftY).toBeCloseTo(1.5);
  });

  it('slot inconnu → no-op explicite, aucune écriture', () => {
    const slot = makeSlot({ id: 'slot-1' });
    useGraphStore.setState({ moveSlots: [slot], editingSlotId: 'slot-1' });

    expect(applyFormationShiftDelta('slot-missing', 1, 1)).toBeNull();
    expect(useGraphStore.getState().moveSlots[0].macros.shiftX).toBe(0);
  });

  it('delta non fini → no-op (jamais de NaN dans les macros)', () => {
    const slot = makeSlot({ id: 'slot-1' });
    useGraphStore.setState({ moveSlots: [slot], editingSlotId: 'slot-1' });

    expect(applyFormationShiftDelta('slot-1', Number.NaN, 1)).toBeNull();
    expect(useGraphStore.getState().moveSlots[0].macros.shiftX).toBe(0);
  });
});
