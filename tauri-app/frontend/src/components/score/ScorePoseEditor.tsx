/// Fiche pose de la bibliothèque score — SEULE fiche éditable (les
/// slots/cues sont read-only). L'édition vit dans PosePositionsEditor
/// (partagé avec le PoseInspector) ; la fiche ajoute l'insertion au
/// playhead, geste propre à la surface Score.
import React from 'react';
import { PosePositionsEditor } from '../pose/PosePositionsEditor';
import type { Pose } from '../../types/generated/Pose';

export const ScorePoseEditor: React.FC<{
  pose: Pose;
  /// Insère le clip au playhead (même payload que le drag & drop).
  onInsert: () => void;
}> = ({ pose, onInsert }) => {
  return (
    <div className="flex-1 min-w-0 overflow-y-auto px-3 py-2">
      <div className="font-bold text-gray-200 mb-2 text-[10px]">{pose.name}</div>
      <PosePositionsEditor
        pose={pose}
        actions={
          <>
            <span className="text-gray-700">·</span>
            <button
              className="hover:text-gray-200 border border-gray-700 rounded px-2 py-0.5 text-[10px] text-gray-400"
              title="Insérer un clip pose au playhead sur la lane CONDUCTOR"
              onClick={onInsert}
            >⤵ insérer au playhead</button>
            <span className="text-gray-600 italic text-[10px]">ou glisser sur la timeline</span>
          </>
        }
      />
    </div>
  );
};
