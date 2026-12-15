/// Contrôle REC du score dans la barre Jeu — le punch-in est une décision
/// musicale prise à l'instant, là où le busking se joue. Toggle
/// persistant : ⏺ dimmé au repos (découvrable — on ne peut pas frapper ce
/// qu'on ne voit pas), rouge pulsant pendant la prise avec elapsed et
/// compteur d'actions captées (en Jeu il n'y a pas de curseur qui
/// déroule — sans eux la prise est aveugle).
///
/// Punch-out DÉCOUPLÉ du transport ('stop-live') : en live on n'arrête
/// jamais la musique pour arrêter d'enregistrer — le couplage
/// magnétophone reste la sémantique de la surface Score (la bobine y est
/// visible). L'état tape (flux positions backend) reste un indicateur
/// passif — le bouton n'agit que sur la prise score.
import React, { useEffect, useState } from 'react';
import { useRecorderStore } from '../../store/useRecorderStore';
import { doRehearsal } from '../../utils/liveActions';

const fmtElapsed = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export const RecIndicator: React.FC = () => {
  const scoreRecording = useRecorderStore((s) => s.scoreRecording);
  const scoreSince = useRecorderStore((s) => s.scoreSince);
  const takeEvents = useRecorderStore((s) => s.takeEvents);
  const tapeRecording = useRecorderStore((s) => s.tapeRecording);
  // Ticker elapsed — 500ms suffisent, l'horloge de vérité est wall-clock
  // côté recorder. Ne tourne que pendant la prise.
  const [, forceTick] = useState(0);
  useEffect(() => {
    if (!scoreRecording) return;
    const t = setInterval(() => forceTick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [scoreRecording]);

  const elapsed = scoreRecording && scoreSince ? fmtElapsed(Date.now() - scoreSince) : null;
  return (
    <button
      onClick={() => doRehearsal(scoreRecording ? 'stop-live' : 'record', 'jeu')}
      aria-pressed={scoreRecording}
      className={`flex items-center gap-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors ${
        scoreRecording
          ? 'text-stagespace-danger hover:bg-stagespace-danger/10'
          : 'text-gray-600 hover:text-stagespace-danger hover:bg-stagespace-danger/10'
      }`}
      title={
        scoreRecording
          ? 'Stop the take — materializes into the score, the transport keeps rolling (nothing musical stops). Edit in the Score surface.'
          : 'Record — punch in at the score cursor: busking (slots, cues, gestures, drags, macros) is captured into the score. The transport rolls.'
      }
    >
      <span
        className={`w-2 h-2 rounded-full ${
          scoreRecording ? 'bg-stagespace-danger animate-pulse' : 'bg-gray-700'
        }`}
      />
      {scoreRecording ? (
        <>
          ⏹{elapsed}
          <span className="text-gray-500 font-normal">·{takeEvents}</span>
          {tapeRecording && <span className="text-gray-500">×2</span>}
        </>
      ) : (
        <>
          ⏺{tapeRecording && <span className="text-stagespace-danger">+tape</span>}
        </>
      )}
    </button>
  );
};
