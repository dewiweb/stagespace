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
import { useSoundcheckStore } from './liveActionsSpatial';
import { doClearAllPositions } from './liveActionsSpatial';
import { storeProgrammerCapture, updateArmedOrCurrentCue } from './cueCapture';

export interface DispatchResult {
  ok: boolean;
  /// Feedback affiché dans la ligne — succès ou erreur en clair.
  echo: string;
}

/// Provenance par défaut — la console elle-même. Les commandes
/// machine (passthrough OSC) passent leur provenance réseau : la tape
/// rehearsal et le log attribuent justement.
const DEFAULT_FROM = 'commandline';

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

async function dispatchTrkVerb(cmd: ParsedCommand, from: string): Promise<DispatchResult> {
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
      for (const o of objs) doPark(o, from);
      return { ok: true, echo: `parked ${n} track${n > 1 ? 's' : ''}` };
    case 'unpark':
      for (const o of objs) doUnpark(o, from);
      return { ok: true, echo: `unparked ${n} track${n > 1 ? 's' : ''}` };
    case 'release': {
      let count = 0;
      for (const o of objs) {
        const kind = releaseOf(gs.objectStates[o] ?? 'track');
        if (kind === 'clear') { doClearPosition(o); count++; }
        else if (kind === 'unpark') { doUnpark(o, from); count++; }
        else if (kind === 'attention') { doAttention(null, from); count++; }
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
      doAttention(objs[0], from);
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

async function dispatchCue(cmd: ParsedCommand, from: string): Promise<DispatchResult> {
  if (!cmd.target) {
    switch (cmd.verb) {
      case 'go': doCueGo(from); return { ok: true, echo: 'go' };
      case 'next': doCueNext(from); return { ok: true, echo: 'next cue' };
      case 'prev': doCuePrev(from); return { ok: true, echo: 'previous cue' };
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
    doCueRecallById(r.cue.id, fade, from);
    return { ok: true, echo: `recall '${r.cue.name}'` };
  }
  return { ok: false, echo: `unimplemented cue verb '${cmd.verb}'` };
}

async function dispatchPose(cmd: ParsedCommand, from: string): Promise<DispatchResult> {
  if (cmd.verb === 'capture') {
    // Capture — la sélection courante si non vide (filtrée aux tracks
    // patchées), sinon toutes les tracks connues. Auto-nommée ou nommée.
    const gs = useGraphStore.getState();
    const sel = [...gs.manipSelection];
    const tracks = sel.length
      ? sel.map((o) => gs.manualOscIds[o]).filter((t): t is number => t != null)
      : undefined;
    const name = cmd.args.length ? String(cmd.args[0]) : nextCaptureName();
    const pose = await doPoseCapture(name, tracks, from);
    if (!pose) return { ok: false, echo: `capture '${name}' failed — see the toast (nothing to capture?)` };
    const nc = Object.keys(pose.positions).length;
    return { ok: true, echo: `captured '${name}' — ${nc} track${nc > 1 ? 's' : ''}` };
  }
  const name = String(cmd.target);
  const pose = usePoseStore.getState().poses.find((p) => p.name === name);
  if (!pose) return { ok: false, echo: `pose '${name}' not found` };
  switch (cmd.verb) {
    case 'snap': {
      const ok = await doPoseSnap(name, from);
      return ok ? { ok: true, echo: `snap '${name}'` } : { ok: false, echo: `snap '${name}' failed — see the toast` };
    }
    case 'goto': {
      const dur = cmd.args.length ? Number(cmd.args[0]) : undefined;
      const ok = await doPoseGoto(name, dur, undefined, from);
      return ok
        ? { ok: true, echo: `goto '${name}'${dur != null ? ` — ${dur}s` : ''}` }
        : { ok: false, echo: `goto '${name}' failed — see the toast` };
    }
    case 'morph': return { ok: false, echo: 'morph needs two poses — use the pose inspector' };
    case 'update': {
      const res = await usePoseStore.getState().updatePose(name);
      if (!res) return { ok: false, echo: `update '${name}' failed — see the toast` };
      const kept = res.kept ? ` — ${res.kept} kept` : '';
      return { ok: true, echo: `updated '${name}' — ${res.updated} position${res.updated > 1 ? 's' : ''} refreshed${kept}` };
    }
    case 'duplicate': {
      const copy = await usePoseStore.getState().duplicatePose(name);
      return copy
        ? { ok: true, echo: `duplicated '${name}' as '${copy}'` }
        : { ok: false, echo: `duplicate '${name}' failed — see the toast` };
    }
    case 'delete': {
      const ok = await usePoseStore.getState().deletePose(name);
      return ok
        ? { ok: true, echo: `deleted '${name}'` }
        : { ok: false, echo: `delete '${name}' failed — see the toast` };
    }
    default: return { ok: false, echo: `unimplemented pose verb '${cmd.verb}'` };
  }
}

async function dispatchSlot(cmd: ParsedCommand, from: string): Promise<DispatchResult> {
  const ids = Array.isArray(cmd.target) ? cmd.target : [];
  const gs = useGraphStore.getState();
  const missing = ids.filter((n) => !gs.moveSlots.some((s) => s.oscIndex === n));
  if (missing.length) return { ok: false, echo: `slot ${missing.join(', ')} not found` };
  for (const n of ids) {
    if (cmd.verb === 'play') doSlot(n, from);
    else if (cmd.verb === 'stop') doSlotStop(n, from);
    else if (cmd.verb === 'solo') doSolo(n, from);
  }
  return { ok: true, echo: `${cmd.verb} — slot${ids.length > 1 ? 's' : ''} ${ids.join(', ')}` };
}


// ── H1 — Le clear à deux portées (arbitrage owner) ───────────────
// `clear` nu = la sélection (positions, canaux, modulations ciblées) ;
// `clear clear` = le programmer entier — l'idiome du verbe doublé,
// comme dd/yy appliquent le verbe à la portée maximale. Park survit
// TOUJOURS aux deux portées — c'est sa raison d'être (la « version
// renforcée » du design console) ; l'écho le dit. Les zones ne sont
// jamais scopées — elles n'ont pas d'objet propre, leur libération
// fine est `zone <name> release`.

export interface ClearReport {
  positions: number;
  channels: number;
  modulations: number;
  parkedKept: number;
}

function echoClear(report: ClearReport, scope: string): string {
  const parts: string[] = [];
  if (report.positions) parts.push(`${report.positions} position${report.positions > 1 ? 's' : ''}`);
  if (report.channels) parts.push(`${report.channels} channel${report.channels > 1 ? 's' : ''}`);
  if (report.modulations) parts.push(`${report.modulations} modulation${report.modulations > 1 ? 's' : ''}`);
  const kept = report.parkedKept ? ` — ${report.parkedKept} parked kept` : '';
  if (!parts.length) return `nothing held ${scope}${kept}`;
  return `cleared ${parts.join(', ')}${kept}`;
}

/// Portée maximale — partagée avec le bouton release-all de la table
/// programmer (même sémantique, deux entrées).
export async function clearEverything(from: string = DEFAULT_FROM): Promise<string> {
  const gs = useGraphStore.getState();
  const positions = Object.entries(gs.objectStates).filter(([, s]) => s === 'manual' || s === 'hold').length;
  doClearAllPositions();
  const modulations = gs.modulations.filter((m) => m.held).length;
  const channels = gs.heldChannels.length;
  await gs.releaseAllHeld();
  doAttention(null, from);
  const parkedKept = Object.values(gs.objectStates).filter((s) => s === 'park').length;
  return echoClear({ positions, channels, modulations, parkedKept }, 'in the programmer');
}

async function clearScope(objs: number[]): Promise<{ report: ClearReport }> {
  const gs = useGraphStore.getState();
  const inScope = new Set(objs);
  const report: ClearReport = { positions: 0, channels: 0, modulations: 0, parkedKept: 0 };
  for (const o of objs) {
    const st = gs.objectStates[o] ?? 'track';
    if (st === 'manual' || st === 'hold') { doClearPosition(o); report.positions++; }
    else if (st === 'park') report.parkedKept++;
  }
  for (const [o, ch] of gs.heldChannels) {
    if (inScope.has(o)) { await gs.releaseChannel(o, ch); report.channels++; }
  }
  for (const m of gs.modulations) {
    if (m.held && m.object != null && inScope.has(m.object)) {
      await gs.releaseModulation(m.id);
      report.modulations++;
    }
  }
  return { report };
}


/// Résolution zone/mod — nom exact ou index 1-based dans la liste
/// (doctrine cue). Liste vivante lue au moment de la dispatch.
function resolveHeldEntity(
  kind: 'zone' | 'mod',
  target: number[] | string,
): { items: { id: string; name: string }[] } | { error: string } {
  const gs = useGraphStore.getState();
  const list = kind === 'zone' ? gs.zones : gs.modulations;
  if (typeof target === 'string') {
    const found = list.find((z) => z.name === target);
    if (!found) return { error: `${kind} '${target}' not found` };
    return { items: [found] };
  }
  const items: { id: string; name: string }[] = [];
  const missing: number[] = [];
  for (const n of target) {
    const z = list[n - 1];
    if (z) items.push(z);
    else missing.push(n);
  }
  if (missing.length) {
    return { error: `${kind} ${missing.join(', ')} not found — ${list.length} ${kind}${list.length > 1 ? 's' : ''} in the list` };
  }
  return { items };
}

async function dispatchHeldEntity(cmd: ParsedCommand, kind: 'zone' | 'mod'): Promise<DispatchResult> {
  if (!cmd.target) return { ok: false, echo: `${kind} verb '${cmd.verb}' needs a target` };
  const r = resolveHeldEntity(kind, cmd.target);
  if ('error' in r) return { ok: false, echo: r.error };
  const gs = useGraphStore.getState();
  const names: string[] = [];
  for (const item of r.items) {
    if (cmd.verb === 'release') {
      if (kind === 'zone') await gs.releaseZone(item.id);
      else await gs.releaseModulation(item.id);
    } else if (cmd.verb === 'delete') {
      if (kind === 'zone') await gs.removeZone(item.id);
      else await gs.removeModulation(item.id);
    }
    names.push(item.name || `#${r.items.indexOf(item) + 1}`);
  }
  const label = names.length > 1 ? `${names.length} ${kind}s` : `'${names[0]}'`;
  return { ok: true, echo: `${cmd.verb === 'release' ? 'released' : 'deleted'} ${kind} ${label}` };
}

export async function dispatchCommand(cmd: ParsedCommand, from: string = DEFAULT_FROM): Promise<DispatchResult> {
  // ── Sélection pure trk — remplit manipSelection (obj_index) ──
  if (cmd.selectOnly && cmd.entity === 'trk') {
    const r = resolveTracks(cmd.target as number[]);
    if ('error' in r) return { ok: false, echo: r.error };
    useGraphStore.getState().setManipSelection(new Set(r.objs));
    return { ok: true, echo: `selected ${r.objs.length} track${r.objs.length > 1 ? 's' : ''}` };
  }
  if (cmd.entity === 'trk' || (!cmd.entity && cmd.verb && ['pos', 'park', 'unpark', 'release', 'origin', 'throw'].includes(cmd.verb))) {
    return dispatchTrkVerb(cmd, from);
  }
  if (cmd.entity === 'cue') return dispatchCue(cmd, from);
  if (cmd.entity === 'pose') return dispatchPose(cmd, from);
  if (cmd.entity === 'slot') return dispatchSlot(cmd, from);
  if (cmd.entity === 'zone') return dispatchHeldEntity(cmd, 'zone');
  if (cmd.entity === 'mod') return dispatchHeldEntity(cmd, 'mod');

  // ── Verbes globaux ──────────────────────────────────────
  switch (cmd.verb) {
    case 'go': doCueGo(from); return { ok: true, echo: 'go' };
    case 'stop': doStop(); return { ok: true, echo: 'all moves stopped' };
    case 'panic': doPanic(); return { ok: true, echo: 'panic' };
    case 'unsolo': doUnsolo(from); return { ok: true, echo: 'unsolo' };
    case 'clear': {
      if (cmd.args.length) {
        return { ok: true, echo: await clearEverything(from) };
      }
      const sel = [...useGraphStore.getState().manipSelection];
      if (sel.length === 0) {
        return { ok: false, echo: `nothing selected — 'clear' releases the selection, 'clear clear' the whole programmer` };
      }
      const { report } = await clearScope(sel);
      return { ok: true, echo: echoClear(report, 'in the selection') };
    }
    case 'disarm': {
      const cs = useCuelistStore.getState();
      if (!cs.armedCueId) return { ok: false, echo: 'nothing armed' };
      const name = cs.cues.find((c) => c.id === cs.armedCueId)?.name;
      cs.armCue(null);
      return { ok: true, echo: `disarmed${name ? ` '${name}'` : ''}` };
    }
    case 'attention':
      doAttention(null, from);
      return { ok: true, echo: 'attention off — stasis released' };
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
      doGesture(cmd.verb, k, from);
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
      const effective = sub ?? (useSoundcheckStore.getState().running ? 'stop' : 'start');
      doSoundcheck(effective);
      return { ok: true, echo: `soundcheck ${effective}` };
    }
    default:
      return { ok: false, echo: `unimplemented command '${cmd.verb}'` };
  }
}
