import React from 'react';
import { MousePointer, Link2, Pencil } from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import { DRAWABLE_NODE_TYPES } from '../../utils/showFormat';
import { isDetachedWindow } from '../../utils/safeStorage';
import { DrawPaletteTools } from './DrawToolbar';
import { ConfirmModal } from '../ui/ConfirmModal';
import { toast } from '../../utils/toast-helpers';

const isDrawableNode = (n: { data: { type?: string; params?: Record<string, unknown> } }) =>
  (DRAWABLE_NODE_TYPES as readonly string[]).includes(n.data.type ?? '') ||
  (n.data.type === 'VectorField' && n.data.params?.field === 'drawn');

/**
 * Palette d'outils verticale — colonne gauche du layout éditeur.
 *
 * Section haute = outils de mode (convention éditeurs vectoriels : la
 * sélection de l'outil DÉFINIT le mode d'interaction) :
 * - Select   : neutre — cancelInteractionModes. Le neutre est l'état de
 *   manipulation depuis le reboot (épine d'interaction) — manipulate
 *   comme mode est supprimé (tranche 5), ses verbes vivent dans l'épine.
 * - Assign / Draw : bascule dans le mode correspondant
 *
 * Section basse (draw mode) = DrawPaletteTools : sous-outils du studio.
 * La sélection de l'outil courant est lisible par la couleur d'accent.
 */
export const ViewerToolPalette: React.FC = () => {
  const drawMode = useGraphStore((s) => s.drawMode);
  const setDrawMode = useGraphStore((s) => s.setDrawMode);
  const assignMode = useGraphStore((s) => s.assignMode);
  const setAssignMode = useGraphStore((s) => s.setAssignMode);
  const cancelInteractionModes = useGraphStore((s) => s.cancelInteractionModes);
  const nodes = useGraphStore((s) => s.nodes);
  // Fenêtre ?view=run : store local à ce webview — assign/draw y
  // divergeraient de la fenêtre principale (le broadcast live:state ne
  // couvre pas l'édition).
  const detached = isDetachedWindow();
  const hasDrawableNode = nodes.some(isDrawableNode);
  const [drawDoorOpen, setDrawDoorOpen] = React.useState(false);

  // « disabled is a dead end, make it a door » (étude UX roadtrip 2026-12) :
  // sans node dessinable, le crayon n'est plus muet — il propose d'appliquer
  // le preset spline (pré-câblé DrawSpline→EvaluateSpline→Output) au move
  // édité, ou d'en créer un, puis enchaîne directement en draw mode.
  const enterDrawWhenReady = async () => {
    for (let i = 0; i < 40; i++) {
      if (useGraphStore.getState().nodes.some(isDrawableNode)) {
        useGraphStore.getState().setDrawMode(true);
        return;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    toast.error('Drawable setup did not complete — pick Spline Path in the template browser');
  };

  const confirmDrawDoor = () => {
    setDrawDoorOpen(false);
    const st = useGraphStore.getState();
    const targetId = st.editingSlotId;
    if (!targetId) {
      // Aucun move édité : addMoveSlot sélectionne le nouveau slot de lui-même
      st.addMoveSlot();
    }
    const id = useGraphStore.getState().editingSlotId;
    if (id) useGraphStore.getState().setSlotTemplate(id, 'spline-evaluate');
    void enterDrawWhenReady();
  };

  const onDrawClick = () => {
    if (drawMode || hasDrawableNode) {
      setDrawMode(!drawMode);
      return;
    }
    setDrawDoorOpen(true);
  };

  const editingSlot = useGraphStore((s) => s.moveSlots.find((sl) => sl.id === s.editingSlotId));

  const modeBtn = (
    active: boolean,
    accent: string,
    title: string,
    icon: React.ReactNode,
    onClick: () => void,
    disabled = false,
  ) => (
    <button
      key={title}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`w-7 h-7 flex items-center justify-center rounded transition-colors disabled:opacity-30 ${
        active ? `${accent}` : 'text-gray-400 hover:bg-gray-700/70 hover:text-gray-200'
      }`}
    >
      {icon}
    </button>
  );

  const noneActive = !assignMode && !drawMode;

  return (
    <div className="flex-shrink-0 w-9 flex flex-col items-center gap-0.5 py-1.5 bg-gray-900/95 border-r border-gray-700/60">
      {/* Outil Select = retour au neutre (équivaut Esc) */}
      {modeBtn(
        noneActive,
        'bg-gray-600 text-white',
        'Select — neutral mode (Esc)',
        <MousePointer size={13} />,
        () => cancelInteractionModes(),
      )}
      {!detached &&
        modeBtn(
          assignMode,
          'bg-stagespace-accent text-gray-950',
          'Assign — click objects to toggle their track for this move',
          <Link2 size={13} />,
          () => setAssignMode(!assignMode),
        )}
      {!detached &&
        modeBtn(
          drawMode,
          'bg-stagespace-accent text-gray-950',
          hasDrawableNode
            ? 'Draw — spline studio (freehand, place, edit)'
            : 'Draw — no drawable path in this move yet: click to make it drawable',
          <Pencil size={13} />,
          onDrawClick,
        )}
      {drawMode && <DrawPaletteTools />}
      {drawDoorOpen && (
        <ConfirmModal
          title={editingSlot ? `Make “${editingSlot.name}” drawable?` : 'Create a drawable move?'}
          message={
            editingSlot ? (
              <>
                <span className="font-semibold text-white">{editingSlot.name}</span>'s trajectory is
                not hand-drawn. Replace it with the <span className="text-white font-semibold">Spline Path</span>{' '}
                template — you can then draw the shape directly here in the 3D view. The current shape is replaced.
              </>
            ) : (
              <>
                Drawing needs a move built on a spline path. A new move will be created from the{' '}
                <span className="text-white font-semibold">Spline Path</span> template — you can then draw
                its trajectory directly here in the 3D view.
              </>
            )
          }
          confirmLabel={editingSlot ? 'Make drawable' : 'Create & draw'}
          tone={editingSlot ? 'danger' : 'accent'}
          onConfirm={confirmDrawDoor}
          onCancel={() => setDrawDoorOpen(false)}
        />
      )}
    </div>
  );
};

export default ViewerToolPalette;
