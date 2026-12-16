/// Write-through recording — la prise écrit DIRECTEMENT dans le document
/// score au fil des actions, estampillées du curseur score-time LIVE
/// (`liveMasterCursorMs`) à l'instant du geste. Plus de reconstruction
/// wall-clock au punch-out : wrap, seek et varispeed sont dissous par
/// construction, la timeline montre la prise qui se forme, et le
/// hot-swap existant propage chaque écriture au backend qui joue —
/// live-looping véritable (design score-sequencer.md §Write-through).
///
/// Le buffer d'entrées (`rehearsalState.entries`) survit comme JOURNAL
/// de la prise (debug, ring rétroactif futur) — il n'est plus la source
/// de la matérialisation.
import {
  useScoreStore, liveMasterCursorMs, GLOBALFX_LANE, SPATIALFX_LANE,
} from '../store/useScoreStore';
import type { ScoreKeyframe } from '../store/useScoreStore';
import { useCuelistStore } from '../store/useCuelistStore';
import type { RecRef } from './liveActionsShared';

/// Tolérance du dedup d'unisson — re-frapper le même slot à moins de
/// 200ms d'un clip existant du même slot est un RENFORCEMENT musical
/// (jouer à l'unisson de la boucle), jamais une intention de duplication.
/// Une règle invisible, pas un mode (design cité).
export const UNISON_TOLERANCE_MS = 200;

interface WTState {
  active: boolean;
  /// Clips ouverts écrits par cette prise — slotId → clipId (appariement
  /// ouvert/fermé identique à l'ancien convertisseur différé).
  openSlots: Map<string, string>;
}
const wt: WTState = { active: false, openSlots: new Map() };

export const writeThroughActive = (): boolean => wt.active;

/// Clips actuellement ouverts par la prise — exposés au RENDU pour la
/// durée vivante (la région qui s'étire avec le curseur, acte 14 P1 :
/// un clip ouvert a durationMs null et se classait « ponctuel » — rien
/// ne grandissait, la prise était invisible pendant le jeu). Lecture
/// non réactive assumée : le rAF du curseur réévalue le rendu à chaque
/// frame pendant la lecture, et la clôture mute le store (re-render).
export function writeThroughOpenClipIds(): ReadonlySet<string> {
  return new Set(wt.openSlots.values());
}

/// Punch-in — initialise l'état et ouvre la transaction undo (la prise
/// entière = UN pas de Ctrl+Z). Idempotent : un double punch-in ne doit
/// pas imbriquer les transactions — la profondeur ne serait plus jamais
/// refermée par l'unique punch-out.
export function writeThroughBegin(): void {
  if (wt.active) return;
  wt.active = true;
  wt.openSlots.clear();
  useScoreStore.getState()._beginUndoTransaction();
}

/// Distance d'unisson — linéaire, et circulaire dans la boucle quand
/// elle existe : frapper à l'unisson du clip du passage PRÉCÉDENT (de
/// l'autre côté du wrap) est le même renforcement.
function unisonDistance(a: number, b: number): number {
  const linear = Math.abs(a - b);
  const s = useScoreStore.getState();
  const loopLen = (s.loopEndMs ?? 0) - (s.loopStartMs ?? 0);
  if (loopLen <= 0) return linear;
  const d = linear % loopLen;
  return Math.min(d, loopLen - d);
}

/// Le même slot déjà écrit dans la fenêtre d'unisson ? Le dedup porte
/// sur TOUTE la partition — les clips préexistants comme ceux de la
/// prise en cours (un seul mécanisme couvre boucle et double-tap).
function unisonClipExists(slotId: string, atMs: number): boolean {
  return useScoreStore.getState().clips.some(
    (c) => c.ref.type === 'slot' && c.ref.slotId === slotId
      && unisonDistance(c.startMs, atMs) <= UNISON_TOLERANCE_MS,
  );
}

function closeSlotAt(slotId: string, atMs: number): void {
  const clipId = wt.openSlots.get(slotId);
  if (!clipId) return;
  wt.openSlots.delete(slotId);
  const sc = useScoreStore.getState();
  const clip = sc.clips.find((c) => c.id === clipId);
  if (!clip) return;
  // Durée dans le pass — hard-wrap : un clip traversant le wrap meurt
  // de toute façon au wrap (les moves score du cycle sont coupés) — la
  // fermeture naturelle est alors la fin de boucle, pas un curseur
  // reparti en arrière. Cas linéaire : borne à 1ms.
  let dur = atMs - clip.startMs;
  if (dur <= 0) {
    const loopEnd = sc.loopEndMs ?? 0;
    dur = loopEnd > clip.startMs ? loopEnd - clip.startMs : 1;
  }
  sc.resizeClip(clipId, Math.max(1, dur));
}

function closeAllAt(atMs: number): void {
  for (const id of [...wt.openSlots.keys()]) closeSlotAt(id, atMs);
}

function openSlotAt(slotId: string, atMs: number): void {
  // Re-trigger = redémarrage net — le clip ouvert du même slot se
  // referme d'abord (une instance écrite par slot, cohérent avec la
  // sémantique d'adoption runtime).
  closeSlotAt(slotId, atMs);
  if (unisonClipExists(slotId, atMs)) return; // renforcement — pas de doublon
  const clip = useScoreStore.getState().addClip({ type: 'slot', slotId }, atMs);
  wt.openSlots.set(slotId, clip.id);
}

/// Append de keyframes streamés — insertion puis tri (les positions
/// arrivent en ordre mural mais le curseur peut repartir en arrière au
/// wrap : le tri structure la courbe, l'entrelacement overdub
/// multi-passages reste une limite documentée de v1). Logique partagée
/// lanes/clips : la coalescence micro-burst et l'ancre de tenue sont
/// les mêmes partout — seules diffèrent les tables lues et écrites.
function appendStreamedPoint(
  existing: ScoreKeyframe[],
  t: number,
  v: number,
  write: (kfs: ScoreKeyframe[]) => void,
): void {
  // Coalescence micro-burst : un drag émet à ~30-60Hz — deux points à
  // moins de 30ms n'ajoutent rien de musical, le second écrase le premier.
  const last = existing[existing.length - 1];
  if (last && Math.abs(last.t - t) < 30) {
    write([...existing.slice(0, -1), { t, v, interp: 'linear' }]);
    return;
  }
  // Ancre de tenue — un NOUVEAU geste après un trou (>250ms) : la valeur
  // a tenu pendant le silence (latch naturel des positions/macros — rien
  // ne les ramène), la courbe doit le dire — sinon l'interpolation
  // linéaire dérive de la fin du geste 1 vers le début du geste 2
  // pendant tout le trou. L'ancre porte la valeur tenue 1ms avant la
  // reprise : transition perceptuellement instantanée, tenue exacte.
  if (last && t - last.t > 250 && last.t < t - 1) {
    const anchor = { t: t - 1, v: last.v, interp: 'linear' as const };
    write([...existing, anchor, { t, v, interp: 'linear' }]);
    return;
  }
  write([...existing, { t, v, interp: 'linear' }]);
}

function appendLanePoint(laneId: string, param: string, t: number, v: number): void {
  const sc = useScoreStore.getState();
  const read = (lane: string, p: string): ScoreKeyframe[] => {
    if (lane.startsWith('obj-')) return sc.objectCurves?.[lane]?.[p] ?? [];
    if (lane === GLOBALFX_LANE) return sc.globalFxCurves?.[p] ?? [];
    if (lane === SPATIALFX_LANE) return sc.spatialFxCurves?.[p] ?? [];
    return sc.modulationCurves?.[p] ?? [];
  };
  appendStreamedPoint(read(laneId, param), t, v, (kfs) => sc.setLaneCurve(laneId, param, kfs));
}

/// Append dans une courbe de CLIP (params-gestes) — temps relatifs au
/// début du clip, même coalescence/ancre que les lanes.
function appendClipPoint(clipId: string, param: string, t: number, v: number): void {
  const sc = useScoreStore.getState();
  const existing = sc.clips.find((c) => c.id === clipId)?.curves?.[param] ?? [];
  appendStreamedPoint(existing, Math.max(0, t), v, (kfs) => sc.setClipCurve(clipId, param, kfs));
}

/// Écriture d'une action captée — appelée depuis `rec()` AVANT
/// l'exécution de l'action, au plus près du geste audible. La position
/// d'écriture est le curseur LIVE de maintenant — l'horodatage mural de
/// l'entrée (journal) n'intervient pas.
export function writeThroughEntry(name: string, args: number[], ref?: RecRef): void {
  if (!wt.active) return;
  const at = Math.max(0, Math.round(liveMasterCursorMs()));
  const r = ref ?? {};
  switch (name) {
    case 'doSlot':
      if (r.slotId) openSlotAt(r.slotId, at);
      break;
    case 'doSlotStop':
      if (r.slotId) closeSlotAt(r.slotId, at);
      break;
    case 'doGo':
    case 'doSolo':
      closeAllAt(at);
      if (r.slotId) openSlotAt(r.slotId, at);
      break;
    case 'doUnsolo':
      for (const id of r.slotIds ?? []) {
        if (wt.openSlots.has(id)) continue;
        if (unisonClipExists(id, at)) continue;
        const clip = useScoreStore.getState().addClip({ type: 'slot', slotId: id }, at);
        wt.openSlots.set(id, clip.id);
      }
      break;
    case 'doPanic':
      closeAllAt(at);
      useScoreStore.getState().addClip({ type: 'panic' }, at);
      break;
    case 'doStop':
      closeAllAt(at);
      useScoreStore.getState().addClip({ type: 'stopAll' }, at);
      break;
    case 'doCueNext':
    case 'doCuePrev':
    case 'doCueRecall':
    case 'doCueRecallById': {
      if (!r.cueId) break;
      // Full tue les moves non listés — les clips ouverts se ferment ;
      // Tracking les préserve (même sémantique que l'ancien convertisseur).
      const cue = useCuelistStore.getState().cues.find((c) => c.id === r.cueId);
      if (cue?.mode !== 'Tracking') closeAllAt(at);
      useScoreStore.getState().addClip({ type: 'cue', cueId: r.cueId }, at);
      break;
    }
    case 'doSetPosition': {
      const pos = r.positions ?? {};
      for (const [tidStr, p] of Object.entries(pos)) {
        const tid = Number(tidStr);
        if (!Number.isFinite(tid) || !p) continue;
        appendLanePoint(`obj-${tid}`, 'pos.x', at, p[0]);
        appendLanePoint(`obj-${tid}`, 'pos.y', at, p[1]);
        appendLanePoint(`obj-${tid}`, 'pos.z', at, p[2]);
      }
      break;
    }
    case 'doClearPosition':
      useScoreStore.getState().addClip({ type: 'manualClear' }, at, {
        trackIds: r.trackId != null ? [r.trackId] : undefined,
      });
      break;
    case 'doPark':
      useScoreStore.getState().addClip({ type: 'park' }, at, {
        trackIds: r.trackId != null ? [r.trackId] : undefined,
      });
      break;
    case 'doUnpark':
      useScoreStore.getState().addClip({ type: 'unpark' }, at, {
        trackIds: r.trackId != null ? [r.trackId] : undefined,
      });
      break;
    case 'doThrow':
      useScoreStore.getState().addClip({ type: 'throw', vel: r.vel ?? [0, 0, 0] }, at, {
        trackIds: r.trackId != null ? [r.trackId] : undefined,
      });
      break;
    case 'doAttention':
      useScoreStore.getState().addClip({ type: 'attention' }, at, {
        trackIds: r.trackId != null ? [r.trackId] : undefined,
      });
      break;
    case 'doGesture': {
      const n = r.macro ?? '';
      if (n === 'explode' || n === 'converge' || n === 'orbit' || n === 'front') {
        useScoreStore.getState().addClip({ type: 'gesture', name: n, strength: r.strength ?? 3 }, at);
      }
      break;
    }
    case 'doMacro':
      if (r.macro) appendLanePoint(GLOBALFX_LANE, r.macro, at, args[0] ?? 0);
      break;
    case 'doSpatial':
      appendLanePoint(SPATIALFX_LANE, 'spatial', at, args[0] ?? 1);
      break;
    case 'doModulationEdit':
      // La clé complète `mod:<src>><ch>[@<obj>][#<n>]:<field>` est
      // construite à la capture (identité + occurrence de la table du
      // moment) — le write-through ne fait que poser le keyframe.
      if (r.modKey) appendLanePoint(SPATIALFX_LANE, r.modKey, at, args[0] ?? 0);
      break;
    case 'doParamStream': {
      // Params-gestes — la courbe `param:<node>:<key>` va dans le clip
      // OUVERT du slot dans cette prise, en temps relatif au début du
      // clip. Pas de clip ouvert = le slot n'a pas été (re)triggeré
      // dans cette prise — l'overdub sur un clip préexistant est un
      // incrément documenté, pas un cas caché.
      if (!r.slotId || !r.paramKey) break;
      const clipId = wt.openSlots.get(r.slotId);
      if (!clipId) break;
      const clip = useScoreStore.getState().clips.find((c) => c.id === clipId);
      if (!clip) break;
      appendClipPoint(clipId, r.paramKey, at - clip.startMs, args[0] ?? 0);
      break;
    }
    default:
      // Config système / non convertible — jamais écrit, jamais perdu :
      // le journal les conserve et le toast de clôture les signale.
      break;
  }
  // Extension de partition — la prise peut dépasser la fin actuelle
  // (overdub au-delà du contenu) : la duration suit le curseur.
  const sc = useScoreStore.getState();
  if (at + 1000 > sc.durationMs) sc.setDurationMs(at + 1000);
}

/// Punch-out — referme les clips encore ouverts au curseur de clôture
/// (le STOP de l'opérateur est la fin du take) et clôt la transaction.
export function writeThroughEnd(): void {
  if (!wt.active) return;
  closeAllAt(Math.max(0, Math.round(liveMasterCursorMs())));
  wt.openSlots.clear();
  wt.active = false;
  useScoreStore.getState()._endUndoTransaction();
}

/// Abandon sans clôture propre (changement de show, clear) — la
/// transaction DOIT être refermée pour ne pas suspendre l'undo à vie.
export function writeThroughAbort(): void {
  if (!wt.active) return;
  wt.openSlots.clear();
  wt.active = false;
  useScoreStore.getState()._endUndoTransaction();
}
