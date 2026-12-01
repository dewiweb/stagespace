/// PoseInspector — l'examen et l'édition d'une pose dans l'inspector
/// (doctrine : les listes servent à naviguer/exécuter, l'inspection vit
/// ici). Une pose sans inspector était la même boîte noire qu'une cue
/// avant CO1 : capturée, nommée, jamais relue. Keyed sur selectedPoseName
/// dans la course de récence — superposition non-destructive, fermer
/// fait refaire surface le contexte dessous.
///
/// Contenu : positions par track en NumFields Blender (édition directe,
/// dirty tracking, save atomique) — le composant partagé avec la fiche
/// score. Les actions d'exécution (snap/goto/morph) restent dans les
/// rows du panel — l'inspector est examen et édition, pas exécution.
import React from 'react';
import { usePoseStore } from '../../store/usePoseStore';
import { PosePositionsEditor } from '../pose/PosePositionsEditor';
import { InspectorHeader } from '../ui/InspectorHeader';

export default function PoseInspector({ poseName }: { poseName: string }) {
  const pose = usePoseStore((s) => s.poses.find((p) => p.name === poseName) ?? null);
  const selectPose = usePoseStore((s) => s.selectPose);
  const renamePose = usePoseStore((s) => s.renamePose);

  // Pose supprimée par ailleurs → désélectionner plutôt qu'inspecter un
  // fantôme (même garde que le CueInspector).
  React.useEffect(() => {
    if (pose === null) selectPose(null);
  }, [pose, selectPose]);

  if (!pose) return null;

  const nTracks = Object.keys(pose.positions).length;
  return (
    <div className="h-full flex flex-col overflow-hidden bg-stagespace-panel">
      <InspectorHeader
        type="pose"
        tone="text-stagespace-accent"
        name={pose.name}
        onRename={(n) => renamePose(pose.name, n)}
        meta={
          <span className="text-gray-500 text-[10px] font-mono flex-shrink-0">
            {nTracks} track{nTracks > 1 ? 's' : ''}
          </span>
        }
        onClose={() => selectPose(null)}
        closeTitle="Fermer — désélectionne la pose, le contexte dessous refait surface"
      />
      <div className="flex-1 overflow-y-auto px-3 py-2">
        <PosePositionsEditor pose={pose} />
      </div>
    </div>
  );
}
