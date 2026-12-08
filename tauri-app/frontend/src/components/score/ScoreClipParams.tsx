/// Panneau des paramètres du clip sélectionné — le contenu de
/// l'ancien bandeau inspector remonté dans la zone haute du score :
/// couverture (objets pilotés, réassignation), début/durée/fades/
/// repeat, champs par type de ref (geste/throw/osc/soundcheck/solo/
/// view), duplication.
import React from 'react';
import { NumField } from '../ui/NumField';
import type { ScoreClipDoc } from '../../store/useScoreStore';
import type { MoveSlot } from '../../store/slices/moveSlotsTypes';
import { effectiveTrackIds } from '../../utils/scoreResolve';
import { graphHasStatefulEngine, STATEFUL_PLAYBACK_HINT } from '../../utils/graphMigration';

/// Champ de lecture du slot éditable en mode score.
type SlotEditField = 'loopMode' | 'direction' | 'endMode' | 'anchorMode' | 'anchorTarget' | 'anchorPose' | 'speed';

export const ScoreClipParams: React.FC<{
  clip: ScoreClipDoc;
  /// Slot référencé (clip slot) — ses params de lecture s'affichent
  /// en lecture seule pendant la lecture, éditables transport stoppé.
  slot?: MoveSlot;
  /// Le slot a été édité depuis la dernière résolution — la spec
  /// jouée est l'ancienne ; la nouvelle s'applique au prochain play.
  slotPending?: boolean;
  /// Transport en lecture — le bloc slot est gelé (lecture seule).
  playing?: boolean;
  /// Édition d'un param de lecture du slot (partagé Jeu/Atelier).
  onSlotEdit?: (field: SlotEditField, value: string | number) => void;
  clipLabel: (c: ScoreClipDoc) => string;
  /// Objets patchés + déjà couverts (pour le select d'assignation).
  manualOscIds: number[];
  covered: Set<number>;
  durationMs: number;
  onMoveClip: (id: string, startMs: number) => void;
  onResizeClip: (id: string, durationMs: number | undefined) => void;
  onSetClipFades: (id: string, inMs: number | undefined, outMs: number | undefined) => void;
  onSetClipRepeat: (id: string, everyMs: number | undefined) => void;
  onSetClipTrackIds: (id: string, trackIds: number[] | undefined) => void;
  onDuplicateClip: (id: string) => void;
  /// Réécrit la référence du clip (geste → strength, throw → vel).
  onUpdateRef: (id: string, ref: ScoreClipDoc['ref']) => void;
}> = ({
  clip: c, slot, slotPending, playing, onSlotEdit, clipLabel, manualOscIds, covered, durationMs,
  onMoveClip, onResizeClip, onSetClipFades, onSetClipRepeat, onSetClipTrackIds, onDuplicateClip, onUpdateRef,
}) => {
  /// Groupe de boutons segmenté — même pattern que le drawer
  /// Playback de Jeu, version compacte du panneau.
  const seg = (label: string, opts: readonly { v: string; label: string }[], cur: string,
    onPick: (v: string) => void, title?: string, warn?: string,
    disabledVs?: readonly string[], disabledHint?: string) => (
    <div className="flex items-center gap-1" title={title}>
      <span className="w-20 text-gray-500 shrink-0">{label}</span>
      <span className="flex gap-0.5">
        {opts.map((o) => {
          const blocked = disabledVs?.includes(o.v) ?? false;
          return (
          <button
            key={o.v}
            disabled={blocked}
            title={blocked ? disabledHint : undefined}
            onClick={() => onPick(o.v)}
            className={`px-1.5 py-0.5 rounded border ${blocked
              ? 'bg-gray-800/40 border-gray-800 text-gray-700 cursor-not-allowed'
              : cur === o.v
                ? 'bg-stagespace-accent/30 border-stagespace-accent text-stagespace-info'
                : 'bg-gray-800 border-gray-700 text-gray-500 hover:text-gray-300'}`}
          >{o.label}</button>
          );
        })}
      </span>
      {warn && <span className="text-stagespace-warning">{warn}</span>}
    </div>
  );
  /// Champ numérique secondes → ms (vide = undefined).
  const numIn = (label: string, val: number | undefined, onSet: (v: number | undefined) => void, title?: string) => (
    <label className="flex items-center gap-1" title={title}>
      <span className="w-20 text-gray-500">{label}</span>
      <div className="w-24">
        {/* NumField contrôlé — supprime le pattern key-reset : la valeur
            externe est la vérité à tout instant. Scrub live = feedback
            immédiat sur la timeline (mieux que le blur-commit). */}
        <NumField
          min={0}
          step={0.5}
          unit="s"
          nullable
          value={val != null ? val / 1000 : null}
          onChange={(v) => onSet(v === null ? undefined : Math.max(0, v * 1000))}
          aria-label={label}
        />
      </div>
    </label>
  );
  /// Champ numérique BRUT (unité du paramètre — pas des secondes) :
  /// strength de geste, composantes de vélocité de throw.
  const rawIn = (label: string, val: number, onSet: (v: number) => void, title?: string) => (
    <label className="flex items-center gap-1" title={title}>
      <span className="w-20 text-gray-500">{label}</span>
      <div className="w-24">
        <NumField
          step={0.5}
          value={val}
          onChange={(v) => v !== null && onSet(v)}
          aria-label={label}
        />
      </div>
    </label>
  );
  /// Champ texte (adresse OSC, args, cible) — commit au blur/Enter.
  const textIn = (label: string, val: string, onSet: (v: string) => void, title: string, placeholder = '') => (
    <label className="flex items-center gap-1" title={title}>
      <span className="w-20 text-gray-500">{label}</span>
      <input
        key={`${c.id}-${label}-${val}`}
        type="text" defaultValue={val} placeholder={placeholder}
        onBlur={(e) => onSet(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        className="flex-1 bg-gray-800 border border-gray-700 rounded px-1 py-0.5 text-[10px] font-mono"
      />
    </label>
  );
  // Événements à cibles — la couverture trackIds porte la sémantique
  // (objets visés), pas un simple blast radius visuel. `positions`
  // filtre ses entrées par la couverture, donc éditable aussi.
  const TARGETED = new Set(['park', 'unpark', 'throw', 'manualClear', 'attention', 'positions']);
  const eff = effectiveTrackIds(c);
  const following = c.trackIds === undefined;
  const coverEditable = c.ref.type === 'slot' || TARGETED.has(c.ref.type);
  const coverShown = coverEditable || c.ref.type === 'cue';
  const label = clipLabel(c);

  return (
    <div className="flex-1 min-w-0 overflow-y-auto px-3 py-2 text-[10px] text-gray-400">
      <div className="font-bold text-gray-200 mb-2">{label}</div>
      <div className="flex flex-col gap-1.5 max-w-md">
        {/* Couverture — les objets pilotés par ce clip. × retire
            l'objet (réassignation) ; slot → + ajoute un objet.
            Cue : lecture seule — le recall est global, la couverture
            affichée n'est qu'un blast radius informatif. */}
        {coverShown && (
          <div className="flex items-start gap-1" title={!coverEditable
            ? 'Visual blast radius — cue recall is global; coverage does not filter it'
            : following
              ? (TARGETED.has(c.ref.type)
                ? 'Followed target — all patched objects (freeze to restrict)'
                : 'Live-followed coverage — derived from the entity (reassignments reflected)')
              : 'Frozen coverage — explicit clip override'}>
            <span className="w-20 text-gray-500 shrink-0">obj:</span>
            <span className="flex flex-wrap items-center gap-1">
              {eff.map((tid) => (
                <span key={tid} className={`px-1 rounded bg-gray-800 border border-gray-700 flex items-center ${following || !coverEditable ? 'opacity-60' : ''}`}>
                  {tid}
                  {coverEditable && !following && (
                    <button
                      className="ml-0.5 text-gray-500 hover:text-stagespace-danger"
                      title={`Remove object ${tid} from coverage`}
                      onClick={() => onSetClipTrackIds(c.id, eff.filter((x) => x !== tid))}
                    >×</button>
                  )}
                </span>
              ))}
              {coverEditable && (following ? (
                <button
                  className="px-1 rounded text-stagespace-derived hover:bg-gray-800"
                  title="Live-followed coverage — click to freeze as explicit override"
                  onClick={() => onSetClipTrackIds(c.id, eff)}
                >⇄</button>
              ) : (
                <button
                  className="px-1 rounded text-stagespace-warning hover:bg-gray-800"
                  title="Explicit override — click to return to live follow"
                  onClick={() => onSetClipTrackIds(c.id, undefined)}
                >⇄</button>
              ))}
              {coverEditable && !following && (
                <select
                  className="bg-gray-800 border border-gray-700 rounded text-[10px]"
                  value=""
                  onChange={(e) => {
                    const tid = Number(e.target.value);
                    if (tid) onSetClipTrackIds(c.id, [...eff, tid]);
                  }}
                  title="Assign an additional object to this clip"
                >
                  <option value="">+</option>
                  {[...new Set([...manualOscIds, ...covered])]
                    .filter((tid) => !eff.includes(tid))
                    .sort((a, b) => a - b)
                    .map((tid) => <option key={tid} value={tid}>{tid}</option>)}
                </select>
              )}
            </span>
          </div>
        )}
        {numIn('start', c.startMs, (v) => v != null && onMoveClip(c.id, v))}
        {numIn('duration', c.durationMs, (v) => onResizeClip(c.id, v && v > 0 ? v : undefined))}
        {c.ref.type === 'slot' && numIn('fade in', c.fadeInMs,
          (v) => onSetClipFades(c.id, v, c.fadeOutMs),
          'Clip-local fade-in — empty = inherit slot fade')}
        {c.ref.type === 'slot' && numIn('fade out', c.fadeOutMs,
          (v) => onSetClipFades(c.id, c.fadeInMs, v),
          'Clip-local fade-out (tail after the end) — empty = inherit slot fade')}
        {/* Params de lecture du slot — résolus live dans la request
            au play/hot-swap. Éditables transport stoppé (le slot est
            partagé avec Jeu/Atelier et tous les clips qui le
            référencent) ; gelés en lecture seule pendant la lecture —
            la spec jouée est celle résolue au play. Les valeurs
            conflictuelles avec le mode score (ancre ≠ origin = non
            déterministe ; hold = résidu) sont signalées en ambre. */}
        {c.ref.type === 'slot' && slot && (
          <div
            className={`mt-1 border-t pt-1.5 flex flex-col gap-1 ${slotPending ? 'border-stagespace-derived/50' : 'border-gray-800'}`}
            title={playing
              ? "Slot playback params — frozen while playing, editing resumes at stop"
              : "Slot playback params — shared with the operator surfaces and every clip on this slot"}
          >
            {slotPending && (
              <div className="flex items-center gap-1">
                <span className="w-20 text-stagespace-derived/70">⏳</span>
                <span className="text-stagespace-derived">slot edited — applies on next play</span>
              </div>
            )}
            {playing || !onSlotEdit ? (
              <>
                <div className="flex items-center gap-1">
                  <span className={`w-20 ${slotPending ? 'text-stagespace-derived/70' : 'text-gray-600'}`}>playback</span>
                  <span className={slotPending ? 'text-stagespace-derived' : 'text-gray-500'}>
                    {slot.loopMode}
                    {' · '}{slot.direction === 'ping_pong' ? 'ping-pong' : slot.direction}
                    {' · '}{(slot.macros?.speed ?? 1).toFixed(2)}×
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <span className={`w-20 ${slotPending ? 'text-stagespace-derived/70' : 'text-gray-600'}`}>end</span>
                  <span className={slot.endMode === 'hold' ? 'text-stagespace-warning' : slotPending ? 'text-stagespace-derived' : 'text-gray-500'}>
                    {slot.endMode ?? 'revert'}
                    {slot.endMode === 'hold' && ' — position stays held after the window'}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <span className={`w-20 ${slotPending ? 'text-stagespace-derived/70' : 'text-gray-600'}`}>anchor</span>
                  <span className={(slot.anchorMode ?? 'origin') !== 'origin' ? 'text-stagespace-warning' : slotPending ? 'text-stagespace-derived' : 'text-gray-500'}>
                    {slot.anchorMode ?? 'origin'}
                    {(slot.anchorMode ?? 'origin') !== 'origin' && ' — captures position at fire time (non-deterministic)'}
                  </span>
                </div>
              </>
            ) : (
              <>
                {seg('mode', [{ v: 'loop', label: 'loop' }, { v: 'oneshot', label: 'oneshot' }],
                  slot.loopMode, (v) => onSlotEdit('loopMode', v),
                  'Move playback mode — loop repeats within the window, oneshot plays once')}
                {seg('direction', [{ v: 'forward', label: '→' }, { v: 'backward', label: '←' }, { v: 'ping_pong', label: '⇄' }],
                  slot.direction, (v) => onSlotEdit('direction', v),
                  'Direction — ping-pong only affects loop',
                  undefined,
                  graphHasStatefulEngine(slot.graphJson?.nodes) ? ['backward', 'ping_pong'] : undefined,
                  STATEFUL_PLAYBACK_HINT)}
                {rawIn('speed', slot.macros?.speed ?? 1,
                  (v) => onSlotEdit('speed', Math.max(0.05, v)),
                  'Move playback rate (×) — warps real duration vs clip window')}
                {seg('end', [{ v: 'revert', label: 'revert' }, { v: 'hold', label: 'hold' }],
                  slot.endMode ?? 'revert', (v) => onSlotEdit('endMode', v),
                  'One-shot end — hold freezes the last position (residue after the window)',
                  slot.endMode === 'hold' ? '— residue after the window' : undefined)}
                {seg('anchor', [{ v: 'origin', label: 'origin' }, { v: 'current', label: 'current' }, { v: 'follow', label: 'follow' }, { v: 'pose', label: 'pose' }],
                  slot.anchorMode ?? 'origin', (v) => onSlotEdit('anchorMode', v),
                  'Move anchor — ≠ origin captures position at fire time (non-deterministic)',
                  (slot.anchorMode ?? 'origin') !== 'origin' ? '— non-deterministic' : undefined)}
                {slot.anchorMode === 'follow' && (
                  <label className="flex items-center gap-1" title="Followed target track (track number)">
                    <span className="w-20 text-gray-500">target</span>
                    <div className="w-20">
                      <NumField
                        min={0}
                        step={1}
                        decimals={0}
                        nullable
                        value={slot.anchorTarget ?? null}
                        onChange={(v) => onSlotEdit('anchorTarget', v ?? 0)}
                        aria-label="Target track"
                      />
                    </div>
                  </label>
                )}
                {slot.anchorMode === 'pose' && (
                  <label className="flex items-center gap-1" title="Start pose — trajectory starts where the pose places objects">
                    <span className="w-20 text-gray-500">pose</span>
                    <input
                      key={`${c.id}-anchorpose-${slot.anchorPose ?? 'x'}`}
                      type="text" defaultValue={slot.anchorPose ?? ''}
                      onBlur={(e) => onSlotEdit('anchorPose', e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                      className="w-28 bg-gray-800 border border-gray-700 rounded px-1 py-0.5 text-[10px]"
                    />
                  </label>
                )}
              </>
            )}
          </div>
        )}
        {(() => {
          const ref = c.ref;
          if (ref.type === 'gesture') {
            return rawIn('strength', ref.strength,
              (v) => onUpdateRef(c.id, { ...ref, strength: v }),
              'Initial impulse velocity (m/s) — OSC default: 3');
          }
          if (ref.type === 'pose') {
            return (
              <>
                {seg('mode', [{ v: 'snap', label: 'snap' }, { v: 'goto', label: 'goto' }, { v: 'morph', label: 'morph' }],
                  ref.mode, (v) => onUpdateRef(c.id, { ...ref, mode: v as 'snap' | 'goto' | 'morph' }),
                  'snap = instant manual writes; goto = animated ramp to the pose; morph = ramp from the source pose')}
                {textIn('pose', ref.name,
                  (v) => onUpdateRef(c.id, { ...ref, name: v }),
                  'Target pose name — resolved at fire time with its current contents (live reference)')}
                {ref.mode === 'morph' && textIn('from', ref.fromPose ?? '',
                  (v) => onUpdateRef(c.id, { ...ref, fromPose: v || undefined }),
                  'Morph source pose — objects start there even if physically elsewhere; missing from source = live start')}
                {ref.mode !== 'snap' && rawIn('duration (s)', ref.duration ?? 2,
                  (v) => onUpdateRef(c.id, { ...ref, duration: v }),
                  'Ramp duration in seconds')}
                {ref.mode !== 'snap' && seg('easing', [{ v: 'smooth', label: 'smooth' }, { v: 'linear', label: 'linear' }, { v: 'ease_in', label: 'in' }, { v: 'ease_out', label: 'out' }],
                  ref.easing ?? 'smooth', (v) => onUpdateRef(c.id, { ...ref, easing: v }),
                  'Ramp curve — smooth = smoothstep (soft start/end)')}
              </>
            );
          }
          if (ref.type === 'throw') {
            return (
              <div className="flex items-start gap-1">
                <span className="w-20 text-gray-500 shrink-0">velocity</span>
                <span className="flex gap-1">
                  {(['x', 'y', 'z'] as const).map((axis, i) => (
                    <label key={axis} className="flex items-center gap-0.5" title={`${axis} velocity component (m/s)`}>
                      {axis}
                      <div className="w-16">
                        <NumField
                          step={0.5}
                          value={ref.vel[i]}
                          onChange={(v) => {
                            if (v === null) return;
                            const vel: [number, number, number] = [...ref.vel];
                            vel[i] = v;
                            onUpdateRef(c.id, { ...ref, vel });
                          }}
                          aria-label={`${axis} velocity component (m/s)`}
                        />
                      </div>
                    </label>
                  ))}
                </span>
              </div>
            );
          }
          if (ref.type === 'osc') {
            return (
              <>
                {textIn('addr', ref.addr,
                  (v) => onUpdateRef(c.id, { ...ref, addr: v }),
                  'OSC address emitted at fire time — e.g. /light/go, /video/cue/12. /stagespace/* addresses to our own input port are rejected at fire time (show-control loop)',
                  '/cue/go')}
                {textIn('args', ref.args,
                  (v) => onUpdateRef(c.id, { ...ref, args: v }),
                  'Arguments — space-separated tokens: "text"/\'text\' = string, true/false = bool, 42 = int, 1.5 = float',
                  '1 "fade" 0.5')}
                {textIn('→ host:port', ref.target ?? '',
                  (v) => onUpdateRef(c.id, { ...ref, target: v || undefined }),
                  'Override target "host:port" — empty = the show OSC output (the spatial renderer)',
                  'host:port')}
              </>
            );
          }
          if (ref.type === 'soundcheck') {
            return (
              <label className="flex items-center gap-1" title="Cyclic probe action (/stagespace/soundcheck)">
                <span className="w-20 text-gray-500">action</span>
                <select
                  className="bg-gray-800 border border-gray-700 rounded px-1 py-0.5 text-[10px]"
                  value={ref.action}
                  onChange={(e) => onUpdateRef(c.id, { ...ref, action: e.target.value as typeof ref.action })}
                >
                  {(['start', 'stop', 'next', 'prev'] as const).map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
              </label>
            );
          }
          if (ref.type === 'solo') {
            return rawIn('slot', ref.n,
              (v) => onUpdateRef(c.id, { ...ref, n: v }),
              'oscIndex of the slot to solo (/stagespace/solo <n>) — fades out other playing slots');
          }
          if (ref.type === 'view') {
            return (
              <label className="flex items-center gap-1" title="Target operator surface (/stagespace/view)">
                <span className="w-20 text-gray-500">surface</span>
                <select
                  className="bg-gray-800 border border-gray-700 rounded px-1 py-0.5 text-[10px]"
                  value={ref.surface}
                  onChange={(e) => onUpdateRef(c.id, { ...ref, surface: e.target.value as typeof ref.surface })}
                >
                  {(['atelier', 'conduite', 'jeu', 'score'] as const).map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
              </label>
            );
          }
          return null;
        })()}
        {numIn('⟳ every', c.repeatEveryMs, (v) => {
          // Repeat exige une fenêtre (durationMs) — un clip
          // ouvert qui devient bouclé prend le reste du score
          // comme fenêtre.
          if (v != null && v > 0 && c.durationMs == null) {
            onResizeClip(c.id, Math.max(v, durationMs - c.startMs));
          }
          onSetClipRepeat(c.id, v && v > 0 ? v : undefined);
        }, 'Pattern tile — linked copies of the move every N s within the window (default = one cycle for looping moves)')}
        <div>
          <button
            className="hover:text-gray-200 border border-gray-700 rounded px-2 py-0.5"
            title="Duplicate clip (independent copy, offset by its duration)"
            onClick={() => onDuplicateClip(c.id)}
          >⧉ duplicate</button>
        </div>
      </div>
    </div>
  );
};
