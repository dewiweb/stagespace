/// Barre de transport du score — play/stop backend, curseur animé,
/// durée, région de boucle (hard-wrap), zoom horizontal, hauteur
/// des pistes. Transport = commandes IPC, jamais de lecture
/// frontend (setTimeout) — l'horloge de vérité est le backend.
import { NumField } from '../ui/NumField';
import React from 'react';
import { fmtMs, fmtTc } from './scoreUtils';

/// Bouton ⏺ recorder — ordre DAW : il précède le transport. Toggle
/// record/stop&materialize ; elapsed tické en interne (500 ms suffisent
/// — l'horloge de vérité de la prise est wall-clock côté recorder).
const RecButton: React.FC<{ recording: boolean; onToggleRec: () => void }> = ({ recording, onToggleRec }) => {
  // Pas de compteur elapsed ici : l'enregistrement est un état du
  // transport — le curseur qui déroule EST l'horloge de la prise
  // (un second compteur serait une duplication symptomatique).
  return (
    <button
      onClick={onToggleRec}
      aria-pressed={recording}
      className={`px-2 py-1 text-xs font-bold rounded flex items-center gap-1.5 ${
        recording
          ? 'bg-stagespace-danger text-white animate-pulse'
          : 'bg-stagespace-danger/15 text-stagespace-danger hover:bg-stagespace-danger/25'
      }`}
      title={
        recording
          ? 'Stop recording — materialize the take at the punch-in point and stop the transport'
          : 'Record — punch in at the cursor: the transport rolls, busking (slot plays, cues, gestures, drags, macros) is captured into the score'
      }
    >
      {recording ? '⏹' : '⏺'}
    </button>
  );
};

export const ScoreTransport: React.FC<{
  playing: boolean;
  /// Démarrage en vol (UX-005) — feedback immédiat anti double-appui.
  playPending: boolean;
  displayCursor: number;
  durationMs: number;
  loopStartMs?: number;
  loopEndMs?: number;
  pxPerSec: number;
  laneH: number;
  onPlayStop: () => void;
  onSetDurationMs: (ms: number) => void;
  onSetLoop: (startMs: number | undefined, endMs: number | undefined) => void;
  onZoom: (dir: 1 | -1) => void;
  onLaneH: (h: number) => void;
  /// ★ re-capture : snapshot de l'état de la partition au curseur → cue.
  onCaptureCue: () => void;
  /// ✓ preflight : résolution sèche → rapport des refs mortes/couvertures.
  onValidate: () => void;
  /// TC chase — le transport suit le timecode entrant.
  tcChase: boolean;
  onTcChase: () => void;
  /// Pas de snap magnétique (ms) — 0 = libre.
  snapMs: number;
  onSnapMs: (ms: number) => void;
  /// Auto-scroll du playhead en lecture.
  follow: boolean;
  onFollow: () => void;
  /// ⏮/⏭ — seek début / fin de partition.
  onSeek: (ms: number) => void;
  /// ⏺ recorder — capture busking → clips de la partition. Toggle :
  /// en enregistrement, le bouton devient « stop & materialize ».
  recording: boolean;
  onToggleRec: () => void;
  /// Curseurs additionnels (S4 poly-temporel) — chips de gestion.
  scoreCursors: { id: string; clockRate: number }[];
  onAddCursor: () => void;
  onRemoveCursor: (id: string) => void;
  onCursorRate: (id: string, rate: number) => void;
}> = ({
  playing, playPending, displayCursor, durationMs, loopStartMs, loopEndMs,
  pxPerSec, laneH, onPlayStop, onSetDurationMs, onSetLoop,
  onZoom, onLaneH, onCaptureCue, onValidate, tcChase, onTcChase,
  snapMs, onSnapMs, follow, onFollow, onSeek,
  scoreCursors, onAddCursor, onRemoveCursor, onCursorRate,
  recording, onToggleRec,
}) => (
  <div className="flex items-center gap-3 px-3 py-1.5 border-b border-gray-800 bg-gray-900/60">
    <RecButton recording={recording} onToggleRec={onToggleRec} />
    <button
      onClick={() => onSeek(0)}
      className="px-1.5 py-1 text-xs rounded bg-gray-800 text-gray-400 hover:text-gray-200"
      title="Back to start (Home)"
    >⏮</button>
    <button
      onClick={onPlayStop}
      disabled={playPending}
      className={`px-3 py-1 text-xs font-bold rounded ${playing ? 'bg-stagespace-danger hover:opacity-90 text-white' : 'bg-stagespace-live hover:opacity-90 text-gray-950'} ${playPending ? 'opacity-60 animate-pulse cursor-wait' : ''}`}
      title={playPending ? 'Starting — resolving the arrangement…' : undefined}
    >
      {playPending ? '⏵ …' : playing ? '■ STOP' : '⏵ PLAY'}
    </button>
    <button
      onClick={() => onSeek(durationMs)}
      className="px-1.5 py-1 text-xs rounded bg-gray-800 text-gray-400 hover:text-gray-200"
      title="Go to end (End)"
    >⏭</button>
    <button
      onClick={onFollow}
      className={`px-1.5 py-1 text-[10px] font-bold rounded ${follow ? 'bg-stagespace-accent/80 text-white' : 'bg-gray-800 text-gray-500 hover:text-gray-300'}`}
      title="Follow — auto-scroll: the playhead stays visible during playback"
    >⇉</button>
    <span className={`font-mono text-sm w-28 ${tcChase ? 'text-stagespace-live' : 'text-gray-300'}`} title={tcChase ? 'Position — timecode display (chase active)' : 'Position'}>
      {tcChase ? fmtTc(displayCursor) : fmtMs(displayCursor)}
    </span>
    <span className="text-[10px] text-gray-500">/ {fmtMs(durationMs)}</span>
    <label className="text-[10px] text-gray-500 flex items-center gap-1">
      duration
      <div className="w-20">
        <NumField
          min={1} step={1} unit="s" decimals={0}
          value={durationMs / 1000}
          onChange={(v) => v !== null && onSetDurationMs(v * 1000)}
          aria-label="duration"
        />
      </div>
    </label>
    {/* Loop region — rebouclage hard-wrap du transport [start, end) */}
    {(() => {
      const loopOn = loopStartMs != null && loopEndMs != null;
      const boundIn = (label: string, val: number, onSet: (v: number) => void) => (
        <label className="text-[10px] text-gray-500 flex items-center gap-1">
          {label}
          <div className="w-16">
            <NumField
              min={0} step={1} decimals={1} unit="s"
              value={val / 1000}
              onChange={(v) => v !== null && v >= 0 && onSet(v * 1000)}
              aria-label={label}
            />
          </div>
        </label>
      );
      return (
        <span className="flex items-center gap-1.5">
          <button
            onClick={() => onSetLoop(loopOn ? undefined : 0, loopOn ? undefined : durationMs)}
            title="Loop region — transport wraps (hard-wrap)"
            className={`px-2 py-0.5 text-[10px] font-bold rounded ${loopOn ? 'bg-stagespace-target/80 text-white' : 'bg-gray-800 text-gray-500 hover:text-gray-300'}`}
          >
            ⟲ LOOP
          </button>
          {loopOn && (
            <>
              {boundIn('from', loopStartMs, (v) => onSetLoop(Math.min(v, loopEndMs - 50), loopEndMs))}
              {boundIn('to', loopEndMs, (v) => onSetLoop(loopStartMs, Math.max(v, loopStartMs + 50)))}
            </>
          )}
        </span>
      );
    })()}
    <button
      onClick={onCaptureCue}
      className="px-2 py-0.5 text-[10px] font-bold rounded bg-stagespace-accent/20 text-stagespace-accent hover:bg-stagespace-accent/30"
      title="Re-capture: materialize the score state AT THE CURSOR as a new cue — clips → moves, curves → values, inverse of flatten"
    >
      ★ cue
    </button>
    <button
      onClick={onValidate}
      className="px-2 py-0.5 text-[10px] font-bold rounded bg-gray-800 text-gray-300 hover:bg-gray-700"
      title="Preflight — dry resolution: dead refs, muted coverage, curves without targets, before playing"
    >
      ✓ check
    </button>
    <button
      onClick={onTcChase}
      className={`px-2 py-0.5 text-[10px] font-bold rounded ${tcChase ? 'bg-stagespace-live/25 text-stagespace-live' : 'bg-gray-800 text-gray-500 hover:text-gray-300'}`}
      title="Chase timecode — transport follows incoming TC (/stagespace/timecode): locate when stopped, rebase while playing, start when TC rolls"
    >
      TC
    </button>
    <div className="flex-1" />
    <div className="flex items-center gap-1 pr-2 border-r border-gray-800">
      {scoreCursors.map((c) => (
        <span key={c.id} className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-stagespace-osc/10 ring-1 ring-stagespace-osc/40" title={`Cursor ${c.id} — independent playback of the same score (canon/stratum). Rate applies continuously, without a cut.`}>
          <span className="w-1.5 h-1.5 rounded-full bg-stagespace-osc" />
          <span className="text-[10px] text-stagespace-osc font-mono">{c.id}</span>
          <input
            type="number"
            min={0.05}
            max={20}
            step={0.01}
            defaultValue={c.clockRate}
            key={`${c.id}-${c.clockRate}`}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v >= 0.05 && v <= 20) onCursorRate(c.id, v);
            }}
            className="w-12 bg-transparent text-[10px] text-gray-300 text-right outline-none"
            title="Playback rate (1 = real time, 2 = double speed — canon by augmentation)"
          />
          <span className="text-[9px] text-gray-500">×</span>
          <button
            onClick={() => onRemoveCursor(c.id)}
            className="text-[10px] text-gray-500 hover:text-stagespace-danger px-0.5"
            title="Remove this cursor — its moves fade out, other playbacks continue"
          >×</button>
        </span>
      ))}
      <button
        onClick={onAddCursor}
        className="px-1.5 py-0.5 text-[10px] rounded bg-gray-800 text-gray-400 hover:text-stagespace-osc hover:bg-stagespace-osc/10"
        title="Add a playback cursor — the same score read in parallel (canon, speed strata, phase shifts). Enters at the score start."
      >+ cursor</button>
    </div>
    <label className="text-[10px] text-gray-500 flex items-center gap-1" title="Magnetic snap — drag grid (clips, keyframes, bounds, markers)">
      snap
      <select
        value={snapMs}
        onChange={(e) => onSnapMs(Number(e.target.value))}
        className="bg-gray-800 border border-gray-700 rounded px-1 py-0.5 text-[10px]"
      >
        <option value={0}>free</option>
        <option value={10}>10ms</option>
        <option value={25}>25ms</option>
        <option value={50}>50ms</option>
        <option value={100}>100ms</option>
        <option value={250}>250ms</option>
        <option value={500}>500ms</option>
        <option value={1000}>1s</option>
      </select>
    </label>
    {/* Zoom horizontal — boutons + readout */}
    <span className="flex items-center gap-1" title="Horizontal zoom (ctrl+wheel on the timeline — anchored)">
      <button onClick={() => onZoom(-1)} className="px-2 py-0.5 text-xs bg-gray-800 rounded hover:bg-gray-700">−</button>
      <button onClick={() => onZoom(1)} className="px-2 py-0.5 text-xs bg-gray-800 rounded hover:bg-gray-700">+</button>
      <span className="text-[10px] text-gray-500 w-10 text-right">{pxPerSec.toFixed(0)}px/s</span>
    </span>
    {/* Zoom vertical — MÊME contrôle que l'horizontal : boutons −/+ à
        pas régulier (8px — les chips font 18px, les hauteurs restent
        rondes) + readout, borné 24–96px. */}
    <span className="flex items-center gap-1" title="Vertical zoom — track height">
      <span className="text-[9px] text-gray-500">⇳</span>
      <button
        onClick={() => onLaneH(Math.max(24, laneH - 8))}
        disabled={laneH <= 24}
        className="px-2 py-0.5 text-xs bg-gray-800 rounded hover:bg-gray-700 disabled:opacity-40"
      >−</button>
      <button
        onClick={() => onLaneH(Math.min(96, laneH + 8))}
        disabled={laneH >= 96}
        className="px-2 py-0.5 text-xs bg-gray-800 rounded hover:bg-gray-700 disabled:opacity-40"
      >+</button>
      <span className="text-[10px] text-gray-500 w-10 text-right">{laneH}px</span>
    </span>
  </div>
);
