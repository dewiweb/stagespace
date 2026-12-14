/// Indicateur d'enregistrement global — monté dans la barre Jeu (là où le
/// busking se joue). Avant la migration, on pouvait rouler sans le savoir :
/// l'état rec n'existait nulle part hors un toast éphémère. Clic → bascule
/// vers la surface Score (jamais stop — trop dangereux en live).
import React from 'react';
import { useRecorderStore } from '../../store/useRecorderStore';
import { useMoveEditorStore } from '../../store/useMoveEditorStore';

export const RecIndicator: React.FC = () => {
  const scoreRecording = useRecorderStore((s) => s.scoreRecording);
  const tapeRecording = useRecorderStore((s) => s.tapeRecording);
  const setSurface = useMoveEditorStore((s) => s.setSurface);
  if (!scoreRecording && !tapeRecording) return null;
  return (
    <button
      onClick={() => scoreRecording && setSurface('score')}
      className="flex items-center gap-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold text-stagespace-danger hover:bg-stagespace-danger/10 transition-colors"
      title={
        scoreRecording
          ? 'Score REC rolling — click to open the Score surface (stop there materializes the take)'
          : 'Tape REC rolling — positions captured at 30Hz (Show menu to stop)'
      }
    >
      <span className="w-2 h-2 rounded-full bg-stagespace-danger animate-pulse" />
      REC{scoreRecording && tapeRecording ? '×2' : ''}
    </button>
  );
};
