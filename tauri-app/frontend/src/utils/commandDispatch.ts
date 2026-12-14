/// Dispatch de la console à commandes — exécute une commande parsée
/// contre le vivant. Doctrine namespace : la grammaire parle track_id
/// (opérateur), les do*/invoke parlent obj_index (wire) — conversion
/// obligatoire par manualOscIds. La sélection tapée EST manipSelection
/// — la même que le marquee, ni la command line ni la souris ne sont
/// propriétaires (design note COMMAND §2).
///
/// Erreurs : en clair, avant toute exécution partielle — une commande
/// qui nomme des cibles inexistantes n'exécute rien.
import type { ParsedCommand } from './commandParser';
import { useGraphStore } from '../store/useGraphStore';
import { useCuelistStore } from '../store/useCuelistStore';
import { usePoseStore } from '../store/usePoseStore';
import {
  doSetPosition, doClearPosition, doPark, doUnpark, doAttention, doThrow,
  doSetTrackPosition, doPoseCapture, doPoseSnap, doPoseGoto,
  doSoundcheck, doSpatial, doGesture,
} from './liveActionsSpatial';
import {
  doCueRecallById, doCueGo, doCueNext, doCuePrev, doStop, doPanic,
} from './liveActionsTransport';
import { doSlot, doSlotStop, doSolo, doUnsolo, doMacro } from './liveActionsSlots';
import { storeProgrammerCapture, updateArmedOrCurrentCue } from './cueCapture';
import { safeInvoke } from './tauri';

export interface DispatchResult {
  ok: boolean;
  /// Feedback affiché dans la ligne — succès ou erreur en clair.
  echo: string;
}

const FROM = 'commandline';

/// Release applicable selon la source de contrôle — miroir de la table
/// du menu multi : chaque membre reçoit la libération que son état
/// commande, jamais une libération aveugle.
function releaseOf(src: string): 'clear' | 'unpark' | 'attention' | null {
  switch (src) {
    case 'manual':
    case 'hold':
      return 'clear';
    case 'park':
      return 'unpark';
    case 'freeze':
      return 'attention';
    default:
      return null;
  }
}

/// Premier nom capture-N libre — même règle que le menu multi.
function nextCaptureName(): string {
  const taken = new Set(usePoseStore.getState().poses.map((p) => p.name));
  for (let n = 1; ; n++) {
    if (!taken.has(`capture-${n}`)) return `capture-${n}`;
  }
}

/// Conversion track_id → obj_index avec validation — une track hors
/// patch est une erreur qui bloque TOUTE la commande (pas d'exécution
/// partielle silencieuse).
function resolveTracks(trackIds: number[]): { objs: number[] } | { error: string } {
  const ids = useGraphStore.getState().manualOscIds;
  const objs: number[] = [];
  const unknown: number[] = [];
  for (const t of trackIds) {
    const idx = ids.indexOf(t);
    if (idx < 0) unknown.push(t);
    else objs.push(idx);
  }
  if (unknown.length) return { error: `unknown track${unknown.length > 1 ? 's' : ''} ${unknown.join(', ')} — not in the patch` };
  return { objs };
}

/// La cible effective d'un verbe trk : explicite (target) ou sélection
/// courante (manipSelection — déjà en obj_index).
function effectiveObjs(cmd: ParsedCommand): { objs: number[] } | { error: string } {
  if (Array.isArray(cmd.target)) return resolveTracks(cmd.target);
  const sel = [...useGraphStore.getState().manipSelection];
  if (sel.length === 0) return { error: 'no selection — select first (trk 1+3) or name targets' };
  return { objs: sel };
}

async function dispatchTrkVerb(cmd: ParsedCommand): Promise<DispatchResult> {
  const eff = effectiveObjs(cmd);
  if ('error' in eff) return { ok: false, echo: eff.error };
  const objs = eff.objs;
  const gs = useGraphStore.getState();
  const n = objs.length;

  switch (cmd.verb) {
    case 'pos': {
      const [x, y, z] = cmd.args as [number, number, number];
      for (const o of objs) doSetPosition(o, x, y, z);
      return { ok: true, echo: `pos ${x} ${y} ${z} — ${n} track${n > 1 ? 's' : ''}` };
    }
    case 'park':
      for (const o of objs) doPark(o, FROM);
      return { ok: true, echo: `parked ${n} track${n > 1 ? 's' : ''}` };
    case 'unpark':
      for (const o of objs) doUnpark(o, FROM);
      return { ok: true, echo: `unparked ${n} track${n > 1 ? 's' : ''}` };
    case 'release': {
      let count = 0;
      for (const o of objs) {
        const kind = releaseOf(gs.objectStates[o] ?? 'track');
        if (kind === 'clear') { doClearPosition(o); count++; }
        else if (kind === 'unpark') { doUnpark(o, FROM); count++; }
        else if (kind === 'attention') { doAttention(null, FROM); count++; }
      }
      return count
        ? { ok: true, echo: `released ${count}/${n} track${n > 1 ? 's' : ''}` }
        : { ok: false, echo: `nothing to release — ${n} track${n > 1 ? 's are' : ' is'} not held` };
    }
    case 'origin': {
      const members = objs
        .map((o) => ({ obj: o, track: gs.manualOscIds[o], pos: gs.emittedPositions[o] }))
        .filter((m): m is { obj: number; track: number; pos: [number, number, number] } =>
          m.track != null && m.pos != null,
        );
      if (!members.length) return { ok: false, echo: 'no live position for any member — origins cannot be invented' };
      for (const m of members) doSetTrackPosition(m.track, m.pos[0], m.pos[1], m.pos[2]);
      return {
        ok: true,
        echo: members.length < n
          ? `origins set — ${members.length}/${n} tracks (${n - members.length} had no live position)`
          : `origins set — ${members.length} track${members.length > 1 ? 's' : ''}`,
      };
    }
    case 'throw': {
      const [vx, vy, vz] = cmd.args as [number, number, number];
      for (const o of objs) doThrow(o, vx, vy, vz);
      return { ok: true, echo: `thrown — ${n} track${n > 1 ? 's' : ''}` };
    }
    case 'attention':
      if (objs.length !== 1) return { ok: false, echo: 'attention is mono — exactly one track (change blindness)' };
      doAttention(objs[0], FROM);
      return { ok: true, echo: `attention — only trk ${gs.manualOscIds[objs[0]]} moves` };
    default:
      return { ok: false, echo: `unimplemented trk verb '${cmd.verb}'` };
  }
}

/// Résolution cue — numéro (cue_number puis position 1-based, doctrine
/// OSC) ou nom exact. Retourne la cue ou une erreur.
function resolveCue(target: number[] | string): { cue: { id: string; name: string } } | { error: string } {
  const cues = useCuelistStore.getState().cues;
  if (typeof target === 'string') {
    const cue = cues.find((c) => c.name === target);
    if (!cue) return { error: `cue '${target}' not found` };
    return { cue };
  }
  const n = target[0];
  const cue = cues.find((c) => c.cue_number != null && c.cue_number === String(n)) ?? cues[n - 1];
  if (!cue) return { error: `cue ${n} not found — ${cues.length} cue${cues.length > 1 ? 's' : ''} in the list` };
  return { cue };
}

async function dispatchCue(cmd: ParsedCommand): Promise<DispatchResult> {
  if (!cmd.target) {
    switch (cmd.verb) {
      case 'go': doCueGo(FROM); return { ok: true, echo: 'go' };
      case 'next': doCueNext(FROM); return { ok: true, echo: 'next cue' };
      case 'prev': doCuePrev(FROM); return { ok: true, echo: 'previous cue' };
      default: return { ok: false, echo: `cue verb '${cmd.verb}' needs a target` };
    }
  }
  const r = resolveCue(cmd.target);
  if ('error' in r) return { ok: false, echo: r.error };
  // Sélection console — cue nue = arm
  if (cmd.selectOnly || cmd.verb === 'arm') {
    useCuelistStore.getState().armCue(r.cue.id);
    return { ok: true, echo: `armed '${r.cue.name}'` };
  }
  if (cmd.verb === 'recall') {
    const fade = cmd.args.length ? Number(cmd.args[0]) : undefined;
    doCueRecallById(r.cue.id, fade, FROM);
    return { ok: true, echo: `recall '${r.cue.name}'` };
  }
  return { ok: false, echo: `unimplemented cue verb '${cmd.verb}'` };
}

async function dispatchPose(cmd: ParsedCommand): Promise<DispatchResult> {
  if (cmd.verb === 'capture') {
    // Capture — la sélection courante si non vide (filtrée aux tracks
    // patchées), sinon toutes les tracks connues. Auto-nommée ou nommée.
    const gs = useGraphStore.getState();
    const sel = [...gs.manipSelection];
    const tracks = sel.length
      ? sel.map((o) => gs.manualOscIds[o]).filter((t): t is number => t != null)
      : undefined;
    const name = cmd.args.length ? String(cmd.args[0]) : nextCaptureName();
    const pose = await doPoseCapture(name, tracks, FROM);
    if (!pose) return { ok: false, echo: `capture '${name}' failed — see the toast (nothing to capture?)` };
    const nc = Object.keys(pose.positions).length;
    return { ok: true, echo: `captured '${name}' — ${nc} track${nc > 1 ? 's' : ''}` };
  }
  const name = String(cmd.target);
  const pose = usePoseStore.getState().poses.find((p) => p.name === name);
  if (!pose) return { ok: false, echo: `pose '${name}' not found` };
  switch (cmd.verb) {
    case 'snap': {
      const ok = await doPoseSnap(name, FROM);
      return ok ? { ok: true, echo: `snap '${name}'` } : { ok: false, echo: `snap '${name}' failed — see the toast` };
    }
    case 'goto': {
      const dur = cmd.args.length ? Number(cmd.args[0]) : undefined;
      const ok = await doPoseGoto(name, dur, undefined, FROM);
      return ok
        ? { ok: true, echo: `goto '${name}'${dur != null ? ` — ${dur}s` : ''}` }
        : { ok: false, echo: `goto '${name}' failed — see the toast` };
    }
    case 'morph': return { ok: false, echo: 'morph needs two poses — use the pose inspector' };
    default: return { ok: false, echo: `unimplemented pose verb '${cmd.verb}'` };
  }
}

async function dispatchSlot(cmd: ParsedCommand): Promise<DispatchResult> {
  const ids = Array.isArray(cmd.target) ? cmd.target : [];
  const gs = useGraphStore.getState();
  const missing = ids.filter((n) => !gs.moveSlots.some((s) => s.oscIndex === n));
  if (missing.length) return { ok: false, echo: `slot ${missing.join(', ')} not found` };
  for (const n of ids) {
    if (cmd.verb === 'play') doSlot(n, FROM);
    else if (cmd.verb === 'stop') doSlotStop(n, FROM);
    else if (cmd.verb === 'solo') doSolo(n, FROM);
  }
  return { ok: true, echo: `${cmd.verb} — slot${ids.length > 1 ? 's' : ''} ${ids.join(', ')}` };
}

export async function dispatchCommand(cmd: ParsedCommand): Promise<DispatchResult> {
  // ── Sélection pure trk — remplit manipSelection (obj_index) ──
  if (cmd.selectOnly && cmd.entity === 'trk') {
    const r = resolveTracks(cmd.target as number[]);
    if ('error' in r) return { ok: false, echo: r.error };
    useGraphStore.getState().setManipSelection(new Set(r.objs));
    return { ok: true, echo: `selected ${r.objs.length} track${r.objs.length > 1 ? 's' : ''}` };
  }
  if (cmd.entity === 'trk' || (!cmd.entity && cmd.verb && ['pos', 'park', 'unpark', 'release', 'origin', 'throw', 'attention'].includes(cmd.verb))) {
    return dispatchTrkVerb(cmd);
  }
  if (cmd.entity === 'cue') return dispatchCue(cmd);
  if (cmd.entity === 'pose') return dispatchPose(cmd);
  if (cmd.entity === 'slot') return dispatchSlot(cmd);

  // ── Verbes globaux ──────────────────────────────────────
  switch (cmd.verb) {
    case 'go': doCueGo(FROM); return { ok: true, echo: 'go' };
    case 'stop': doStop(); return { ok: true, echo: 'all moves stopped' };
    case 'panic': doPanic(); return { ok: true, echo: 'panic' };
    case 'unsolo': doUnsolo(FROM); return { ok: true, echo: 'unsolo' };
    case 'clear':
      await safeInvoke('release_all_held');
      return { ok: true, echo: 'programmer cleared — all held released' };
    case 'store': {
      const name = cmd.args.length ? String(cmd.args[0]) : `cue ${useCuelistStore.getState().cues.length + 1}`;
      try {
        return { ok: true, echo: await storeProgrammerCapture(name) };
      } catch (e) {
        return { ok: false, echo: `store failed: ${e instanceof Error ? e.message : String(e)}` };
      }
    }
    case 'update':
      try {
        return { ok: true, echo: await updateArmedOrCurrentCue() };
      } catch (e) {
        return { ok: false, echo: e instanceof Error ? e.message : String(e) };
      }
    case 'explode':
    case 'converge':
    case 'orbit':
    case 'front': {
      const k = cmd.args.length ? Number(cmd.args[0]) : 1;
      doGesture(cmd.verb, k, FROM);
      return { ok: true, echo: `${cmd.verb}${cmd.args.length ? ` ×${k}` : ''}` };
    }
    case 'spatial':
      doSpatial(Number(cmd.args[0]));
      return { ok: true, echo: `spatial ×${cmd.args[0]}` };
    case 'macro':
      void doMacro(String(cmd.args[0]), Number(cmd.args[1]));
      return { ok: true, echo: `macro ${cmd.args[0]} = ${cmd.args[1]}` };
    case 'soundcheck': {
      const sub = cmd.args.length ? String(cmd.args[0]) : undefined;
      if (sub && !['start', 'stop', 'next', 'prev'].includes(sub)) {
        return { ok: false, echo: `soundcheck '${sub}' — start/stop/next/prev` };
      }
      doSoundcheck(sub);
      return { ok: true, echo: `soundcheck ${sub ?? 'start'}` };
    }
    default:
      return { ok: false, echo: `unimplemented command '${cmd.verb}'` };
  }
}
