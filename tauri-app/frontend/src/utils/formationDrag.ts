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
  dHeight = 0,
): { shiftX: number; shiftY: number; shiftZ: number } | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dDepth) || !Number.isFinite(dHeight)) return null;
  const gs = useGraphStore.getState();
  const slot = gs.moveSlots.find((s) => s.id === slotId);
  if (!slot) return null;

  const shiftX = slot.macros.shiftX + dx;
  const shiftY = slot.macros.shiftY + dDepth;
  const shiftZ = slot.macros.shiftZ + dHeight;
  gs.setSlotMacros(slotId, { shiftX, shiftY, shiftZ });

  if (gs.editingSlotId === slotId) {
    const me = useMoveEditorStore.getState();
    me.setCurrent({
      ...me.current,
      offset_x: shiftX,
      offset_y: shiftY,
      offset_z: shiftZ,
    });
  }
  return { shiftX, shiftY, shiftZ };
}

/**
 * Delta de rotation yaw d'une formation (verbe ctrl+drag — tranche 4c).
 * Même discipline que la translation : le slot est la source de vérité,
 * `current` re-synchronisé comme projection. Le pivot est le centre de
 * la trajectoire — celui des macros move-transform, aucune donnée
 * supplémentaire n'est requise.
 */
export function applyFormationRotationDelta(
  slotId: string,
  dyawDeg: number,
): { yaw: number } | null {
  if (!Number.isFinite(dyawDeg)) return null;
  const gs = useGraphStore.getState();
  const slot = gs.moveSlots.find((s) => s.id === slotId);
  if (!slot) return null;

  const yaw = slot.macros.yaw + dyawDeg;
  gs.setSlotMacros(slotId, { yaw });

  if (gs.editingSlotId === slotId) {
    const me = useMoveEditorStore.getState();
    me.setCurrent({ ...me.current, yaw });
  }
  return { yaw };
}

/**
 * Facteur d'échelle multiplicatif d'une formation (verbe alt+drag —
 * tranche 4c). Multiplicatif incrémental : reprendre le geste ne ramène
 * pas à l'échelle initiale. Clampé comme l'Inspector ([0.1, 4]).
 */
export function applyFormationScaleFactor(
  slotId: string,
  factor: number,
): { scale: number } | null {
  if (!Number.isFinite(factor) || factor <= 0) return null;
  const gs = useGraphStore.getState();
  const slot = gs.moveSlots.find((s) => s.id === slotId);
  if (!slot) return null;

  const scale = Math.max(0.1, Math.min(4.0, slot.macros.scale * factor));
  gs.setSlotMacros(slotId, { scale });

  if (gs.editingSlotId === slotId) {
    const me = useMoveEditorStore.getState();
    me.setCurrent({ ...me.current, scale });
  }
  return { scale };
}
