import { useGraphStore } from '../store/useGraphStore';
import { useMoveEditorStore } from '../store/useMoveEditorStore';

/**
 * Applique un delta de translation monde au placement d'une formation.
 *
 * `dx`/`dDepth` sont en coordonnées backend (x=right, y=depth) — l'appelant
 * fait la conversion depuis Three.js. Le slot est la source de vérité ;
 * `current` du move editor est ensuite re-synchronisé comme projection.
 * On n'utilise PAS `updateCurrent` ici : ce chemin repartirait de la
 * projection pour réécrire le slot ET enverrait un `update_animation_state`
 * complet en plus du `set_move_macro` déjà poussé par `setSlotMacros`.
 */
export function applyFormationShiftDelta(
  slotId: string,
  dx: number,
  dDepth: number,
): { shiftX: number; shiftY: number } | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dDepth)) return null;
  const gs = useGraphStore.getState();
  const slot = gs.moveSlots.find((s) => s.id === slotId);
  if (!slot) return null;

  const shiftX = slot.macros.shiftX + dx;
  const shiftY = slot.macros.shiftY + dDepth;
  gs.setSlotMacros(slotId, { shiftX, shiftY });

  if (gs.editingSlotId === slotId) {
    const me = useMoveEditorStore.getState();
    me.setCurrent({
      ...me.current,
      offset_x: shiftX,
      offset_y: shiftY,
    });
  }
  return { shiftX, shiftY };
}
