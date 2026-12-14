/// Progression read-only de la partition Score dans la surface Jeu —
/// l'opérateur VOIT l'avancement (curseur animé, prochains événements
/// façon « next cue ») sans pouvoir éditer : la partition dirige, les
/// gros boutons restent à l'opérateur (panic, GO, slots).
/// Montée dans la top bar — nulle si la partition est vide.
import React, { useEffect, useRef, useState } from 'react';
import { useScoreStore } from '../../store/useScoreStore';
import { useGraphStore } from '../../store/useGraphStore';
import { useCuelistStore } from '../../store/useCuelistStore';
import { clipLabel, fmtMs } from '../score/scoreUtils';

const NEXT_SHOWN = 2;

export const ScoreProgress: React.FC = () => {
  const playing = useScoreStore((s) => s.playing);
  const cursorMs = useScoreStore((s) => s.cursorMs);
  const durationMs = useScoreStore((s) => s.durationMs);
  const clips = useScoreStore((s) => s.clips);
  const loopEndMs = useScoreStore((s) => s.loopEndMs);
  const moveSlots = useGraphStore((s) => s.moveSlots);
  const cues = useCuelistStore((s) => s.cues);

  // Curseur animé — même modèle que ScoreView : base posée par les
  // events `score-timeline` + delta wall-clock local (l'horloge de
  // vérité reste backend ; l'affichage interpole entre les pushes).
  const [displayCursor, setDisplayCursor] = useState(cursorMs);
  const playBase = useRef({ at: 0, ms: 0 });
  const transportRev = useScoreStore((s) => s.transportRev);
  useEffect(() => {
    playBase.current = { at: performance.now(), ms: cursorMs };
    if (!playing) setDisplayCursor(cursorMs);
  }, [cursorMs, playing, transportRev]);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      setDisplayCursor(playBase.current.ms + performance.now() - playBase.current.at);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  if (clips.length === 0) return null;

  // Prochains événements — les clips démarrant après le curseur, par
  // ordre de tir (le repeat compte par son début — assez pour un
  // « prochain » en lecture seule).
  const upcoming = clips
    .filter((c) => c.startMs > displayCursor)
    .sort((a, b) => a.startMs - b.startMs)
    .slice(0, NEXT_SHOWN);
  const pct = durationMs > 0 ? Math.min(100, (displayCursor / durationMs) * 100) : 0;

  return (
    // Pas de flex-shrink-0 à la racine — sinon le span déborde du
    // conteneur de contexte rétréci et se peint sous les boutons
    // transport. Les éléments fixes internes (label, temps, barre)
    // gardent leur taille ; seul le texte « prochains clips » tronque.
    <span
      className="flex items-center gap-2 min-w-0 overflow-hidden"
      title="Score — playback progress (read-only: edit in the Score surface)"
    >
      <span className="text-gray-500 uppercase text-[10px] flex-shrink-0">Score</span>
      {/* Ordre de sacrifice sous pression de largeur : les clips à venir
          tronquent à zéro d'abord, puis la durée+loop (tronçables), le
          temps courant et la barre restent lisibles le plus longtemps. */}
      <span className={`text-[11px] font-mono tabular-nums flex-shrink-0 ${playing ? 'text-stagespace-live' : 'text-gray-500'}`}>
        {playing ? '▶' : '■'} {fmtMs(displayCursor)}
      </span>
      {(durationMs > 0 || loopEndMs != null) && (
        <span className="text-[11px] font-mono tabular-nums text-gray-600 truncate">
          {durationMs > 0 && ` / ${fmtMs(durationMs)}`}
          {loopEndMs != null && <span className="text-stagespace-target" title="Loop active"> ⟳</span>}
        </span>
      )}
      <span className="w-16 h-1 rounded bg-gray-800 overflow-hidden flex-shrink-0" title={`${pct.toFixed(0)}%`}>
        <span className="block h-full bg-stagespace-accent/70 transition-[width] duration-100" style={{ width: `${pct}%` }} />
      </span>
      {upcoming.length > 0 && (
        <span className="text-[10px] text-gray-500 truncate">
          → {upcoming.map((c) => `${clipLabel(c, moveSlots, cues)} @${fmtMs(c.startMs)}`).join(' · ')}
        </span>
      )}
      {upcoming.length === 0 && playing && (
        <span className="text-[10px] text-gray-600 truncate">→ end of score</span>
      )}
    </span>
  );
};
