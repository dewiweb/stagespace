/// Picker d'ajout de clip — conductor → événements-barrières
/// (cues, stopAll, panic) ; globalfx → markers ; lane objet →
/// slots. La couverture du clip suit l'assignation : slot → ses
/// trackIds, cue → le blast radius dérivé du snapshot.
import React from 'react';
import { GLOBALFX_LANE, CONDUCTOR_LANE, OSC_LANE } from '../../store/useScoreStore';
import { useModalGuard } from '../../utils/modalGuard';
import { usePoseStore } from '../../store/usePoseStore';
import type { ScoreClipDoc } from '../../store/useScoreStore';
import type { MoveSlot } from '../../store/slices/moveSlotsTypes';
import type { Cue } from '../../types/generated/Cue';
import { extractDuration } from '../../store/slices/moveSlotsTypes';
import { CLIP_HOVER } from './scoreUtils';

export interface ScorePickerState {
  laneId: string;
  x: number;
  y: number;
  /// Position d'insertion — "ajouter un clip ici" du menu contextuel
  /// pose le clip à cet instant ; absent = curseur (comportement +).
  startMs?: number;
}

const PoseSection: React.FC<{ onPick: (ref: ScoreClipDoc['ref']) => void }> = ({ onPick }) => {
  const poses = usePoseStore((s) => s.poses);
  const refreshPoses = usePoseStore((s) => s.refreshPoses);
  React.useEffect(() => { refreshPoses(); }, [refreshPoses]);
  if (!poses.length) return null;
  return (
    <>
      <div className="px-3 py-0.5 text-[9px] text-gray-600 uppercase mt-1">Poses — named position recalls</div>
      {poses.map((p) => (
        <button
          key={p.name}
          className={"w-full text-left px-3 py-1 text-xs " + CLIP_HOVER.pose}
          title={`Pose '${p.name}' (${Object.keys(p.positions).length} tracks) — creates a goto clip; mode (snap/goto/morph), duration and easing are edited in the inspector`}
          onClick={() => onPick({ type: 'pose', name: p.name, mode: 'goto', duration: 2, easing: 'smooth' })}
        >◆ {p.name}</button>
      ))}
    </>
  );
};

export const ScoreClipPicker: React.FC<{
  picker: ScorePickerState;
  moveSlots: MoveSlot[];
  cues: Cue[];

  onPick: (ref: ScoreClipDoc['ref'], opts?: { durationMs?: number; trackIds?: number[]; repeatEveryMs?: number }) => void;
  /// Appelé quand Esc est pressé alors que le picker est au sommet de
  /// la stack de modals — le picker est monté/démonté, useModalGuard
  /// suffit (pas de panic global quand il est ouvert).
  onClose: () => void;
}> = ({ picker, moveSlots, cues, onPick, onClose }) => {
  useModalGuard(onClose);
  return (
  <div
    className="fixed z-50 bg-gray-900 border border-gray-700 rounded shadow-xl py-1 max-h-64 overflow-auto min-w-52"
    style={{ left: picker.x, top: picker.y }}
    onClick={(e) => e.stopPropagation()}
  >
    {picker.laneId === CONDUCTOR_LANE ? (
      <>
        <button className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.stopAll}`} onClick={() => onPick({ type: 'stopAll' })}>
          ■ STOP ALL — cut all moves
        </button>
        <button className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.panic}`} onClick={() => onPick({ type: 'panic' })}>
          ■ PANIC — emergency stop (origins)
        </button>
        <div className="px-3 py-0.5 text-[9px] text-gray-600 uppercase mt-1">Gestures — global impulse</div>
        {(['explode', 'converge', 'orbit', 'front'] as const).map((g) => (
          <button
            key={g}
            className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.gesture}`}
            title={`Ballistic gesture "${g}" on all emitted objects (/stagespace/gesture)`}
            onClick={() => onPick({ type: 'gesture', name: g, strength: 3 })}
          >
            ◈ {g.toUpperCase()}
          </button>
        ))}
        <div className="px-3 py-0.5 text-[9px] text-gray-600 uppercase mt-1">Control — targets = coverage</div>
        <button
          className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.park}`}
          title="Freeze covered objects — exempt from recalls (/stagespace/park). Empty = whole patch."
          onClick={() => onPick({ type: 'park' })}
        >◉ PARK — freeze covered objects</button>
        <button
          className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.unpark}`}
          title="Release covered objects; empty coverage = release all (/stagespace/unpark)"
          onClick={() => onPick({ type: 'unpark' })}
        >◯ UNPARK — release</button>
        <button
          className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.throw}`}
          title="Ballistic throw (m/s) of covered objects (/stagespace/throw) — velocity editable in the inspector"
          onClick={() => onPick({ type: 'throw', vel: [3, 0, 0] })}
        >↷ THROW — launch</button>
        <button
          className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.manualClear}`}
          title="Release covered manual positions; empty coverage = all (/stagespace/position/clearall)"
          onClick={() => onPick({ type: 'manualClear' })}
        >◇ MANUAL OFF — hand control back</button>
        <button
          className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.attention}`}
          title="Stasis: freeze everything except the 1st covered object; empty coverage = release (/stagespace/attention)"
          onClick={() => onPick({ type: 'attention' })}
        >◎ ATTENTION — stasis</button>
        <div className="px-3 py-0.5 text-[9px] text-gray-600 uppercase mt-1">Live actions — the score presses the button</div>
        <button
          className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.soundcheck}`}
          title="Cyclic per-object probe (/stagespace/soundcheck start) — position ping in turn, spatial identification"
          onClick={() => onPick({ type: 'soundcheck', action: 'start' })}
        >♪ SOUNDCHECK — start (cyclic probe)</button>
        <button
          className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.soundcheck}`}
          title="Stop the probe (/stagespace/soundcheck stop) — clears the current ping"
          onClick={() => onPick({ type: 'soundcheck', action: 'stop' })}
        >♪ SOUNDCHECK — stop</button>
        {moveSlots.length > 0 && (
          <div className="px-3 py-0.5 text-[9px] text-gray-600 mt-0.5">Solo — cuts other slots, plays this one</div>
        )}
        {moveSlots.map((s) => (
          <button
            key={`solo-${s.id}`}
            className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.solo} truncate`}
            title={`Solo slot "${s.name}" (oscIndex ${s.oscIndex}) — fade out other playing slots, then play it (/stagespace/solo)`}
            onClick={() => onPick({ type: 'solo', n: s.oscIndex })}
          >◈ SOLO {s.oscIndex} — {s.name}</button>
        ))}
        <button
          className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.unsolo}`}
          title="Replay slots stopped by the last solo (/stagespace/unsolo)"
          onClick={() => onPick({ type: 'unsolo' })}
        >◈ UNSOLO — restore mix</button>
        <div className="px-3 py-0.5 text-[9px] text-gray-600 mt-0.5">Surface — switch operator screen</div>
        {(['atelier', 'conduite', 'jeu', 'score'] as const).map((v) => (
          <button
            key={v}
            className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.view}`}
            title={`Switch operator surface → ${v} (/stagespace/view)`}
            onClick={() => onPick({ type: 'view', surface: v })}
          >▣ VIEW — {v.toUpperCase()}</button>
        ))}
        <button
          className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.cueGo}`}
          title="GO — fire the armed cue (or the next one if none armed): console model (/stagespace/cue/go)"
          onClick={() => onPick({ type: 'cueGo' })}
        >▶ CUE GO — fire armed cue</button>
        <PoseSection onPick={onPick} />
        {cues.length > 0 && <div className="px-3 py-0.5 text-[9px] text-gray-600 uppercase mt-1">Cues — barrier recall · ⇥ = arm without firing</div>}
        {cues.map((c, i) => (
          <div key={c.id} className="flex items-stretch">
            <button
              className={`flex-1 text-left px-3 py-1 text-xs ${CLIP_HOVER.cue} truncate`}
              onClick={() => onPick({ type: 'cue', cueId: String(c.id) })}
            >
              ◆ CUE {c.cue_number ?? i + 1} {c.name}
            </button>
            <button
              className={`px-2 text-xs ${CLIP_HOVER.cueArm} text-stagespace-conduite`}
              title="Arm this cue without firing it (/stagespace/cue/arm — console model, GO fires it next)"
              onClick={() => onPick({ type: 'cueArm', cueId: String(c.id) })}
            >⇥</button>
          </div>
        ))}
        {cues.length === 0 && (
          <div className="px-3 py-2 text-[10px] text-gray-500">No cues — capture one in Atelier</div>
        )}
      </>
    ) : picker.laneId === OSC_LANE ? (
      <>
        <div className="px-3 py-0.5 text-[9px] text-gray-600 uppercase mt-1">OSC-out — external message</div>
        <button
          className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.osc}`}
          title="Arbitrary OSC message emitted at fire time — address/args/target editable in the inspector (default = the show OSC output)"
          onClick={() => onPick({ type: 'osc', addr: '/cue/go', args: '' })}
        >→OSC message — lights/video/consoles</button>
      </>
    ) : picker.laneId === GLOBALFX_LANE ? null : (
      <>
        {moveSlots.length > 0 && <div className="px-3 py-0.5 text-[9px] text-gray-600 uppercase">Moves</div>}
        {moveSlots.map((s) => (
          <button
            key={s.id}
            title={`Assignment: tracks ${s.trackIds.join(', ') || '—'}`}
            className={`w-full text-left px-3 py-1 text-xs ${CLIP_HOVER.slot} truncate`}
            onClick={() => {
              const dur = s.graphJson ? extractDuration(s.graphJson.nodes) * 1000 : 30_000;
              onPick({ type: 'slot', slotId: s.id }, {
                durationMs: dur,
                // trackIds omis = suivi live : la couverture dérive
                // du slot à chaque play (réassignations reflétées).
                // Défaut score = tuile du motif : un move LOOPÉ
                // s'insère déjà en copies liées (une par cycle,
                // période = durée du graphe) — étendre le clip
                // en ajoute. oneshot → clip simple, pas de tuile.
                repeatEveryMs: s.loopMode !== 'oneshot' ? dur : undefined,
              });
            }}
          >
            ⬤ {s.name}
          </button>
        ))}
        {moveSlots.length === 0 && (
          <div className="px-3 py-2 text-[10px] text-gray-500">No slots — create one in Atelier</div>
        )}
      </>
    )}
  </div>
  );
};
