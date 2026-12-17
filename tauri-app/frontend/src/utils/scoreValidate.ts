/// Preflight du score (docs/score-sequencer.md — « score_validate ») :
/// résolution SÈCHE de la partition — détecte avant le show ce qui ne
/// s'exécutera pas comme attendu. Aucune commande backend, aucun
/// effet : lecture pure du doc + du contexte patch (slots, cuelist,
/// mapping OSC).
///
/// Niveaux : `error` = ça ne jouera pas (ref morte, partition vide,
/// loop invalide) ; `warning` = ça jouera mais probablement pas comme
/// voulu (couverture muette, courbe sans cible, clip jamais tiré).
import { useScoreStore, laneIdOf, type ScoreClipDoc } from '../store/useScoreStore';
import { usePoseStore } from '../store/usePoseStore';
import { useGraphStore } from '../store/useGraphStore';
import { useCuelistStore } from '../store/useCuelistStore';
import { effectiveTrackIds } from './scoreResolve';
import { fmtMs } from '../components/score/scoreUtils';
import {
  CLIP_PARAM_DEFS, GLOBALFX_PARAM_DEFS, OBJECT_LANE_DEFS,
} from '../components/score/scoreParams';

export interface ScoreIssue {
  level: 'error' | 'warning';
  message: string;
}

const CLIP_IDS = new Set(CLIP_PARAM_DEFS.map((d) => d.id));
const GLOBALFX_IDS = new Set(GLOBALFX_PARAM_DEFS.map((d) => d.id));
const OBJECT_IDS = new Set(OBJECT_LANE_DEFS.map((d) => d.id));

const where = (c: ScoreClipDoc) => `${c.ref.type} @${fmtMs(c.startMs)}`;

/// Évalue la partition et retourne les problèmes triés
/// (erreurs d'abord). Vide = partition saine.
export function validateScore(): ScoreIssue[] {
  const doc = useScoreStore.getState();
  const gs = useGraphStore.getState();
  const cues = useCuelistStore.getState().cues;
  const issues: ScoreIssue[] = [];
  const err = (m: string) => issues.push({ level: 'error', message: m });
  const warn = (m: string) => issues.push({ level: 'warning', message: m });
  const poseNames = () => new Set(usePoseStore.getState().poses.map((p) => p.name));
  const muted = (lane: string) => doc.laneStates?.[lane]?.muted === true;

  const hasContent =
    doc.clips.length > 0 ||
    [doc.globalFxCurves, doc.modulationCurves, doc.spatialFxCurves, doc.objectCurves]
      .some((m) => Object.keys(m ?? {}).length > 0) ||
    Object.keys(doc.oscCurves ?? {}).length > 0;
  if (!hasContent) {
    err('Empty score — nothing will play');
    return issues;
  }
  if (doc.loopStartMs != null && doc.loopEndMs != null && doc.loopStartMs >= doc.loopEndMs) {
    err(`Invalid loop region (${fmtMs(doc.loopStartMs)} ≥ ${fmtMs(doc.loopEndMs)})`);
  }

  const end = doc.durationMs;
  const validTid = (tid: number) => gs.manualOscIds.includes(tid);
  const zoneNamesInstalled = new Set<string>();
  let zonesTablesCount = 0;
  let modsInstalled = false;

  for (const c of doc.clips) {
    if (c.startMs >= end) warn(`${where(c)} never fires (beyond score duration ${fmtMs(end)})`);
    // Courbes clip-scoped hors clips slot → ignorées au tir.
    if (c.ref.type !== 'slot' && c.curves && Object.keys(c.curves).length) {
      warn(`${where(c)}: clip-scoped curves ignored (not a slot clip)`);
    }
    switch (c.ref.type) {
      case 'slot': {
        const slot = gs.moveSlots.find((s) => s.id === (c.ref as { slotId: string }).slotId);
        if (!slot) {
          err(`${where(c)} orphan — move "${(c.ref as { slotId: string }).slotId}" deleted from the bank`);
          break;
        }
        if (!slot.graphJson) warn(`${where(c)} → move "${slot.name}" without graph (nothing spawns)`);
        const eff = effectiveTrackIds(c);
        const unmuted = eff.filter((tid) => !muted(laneIdOf(tid)));
        if (eff.length === 0) warn(`${where(c)}: empty coverage — no object targeted`);
        else if (unmuted.length === 0) warn(`${where(c)}: coverage fully muted — silent clip`);
        const missing = eff.filter((tid) => !validTid(tid));
        if (missing.length) warn(`${where(c)}: T${missing.join(',T')} outside OSC patch — ignored at spawn`);
        if (slot.anchorMode === 'follow' && slot.anchorTarget != null && !validTid(slot.anchorTarget)) {
          warn(`${where(c)}: follow anchor → T${slot.anchorTarget} outside patch`);
        }
        if (c.curves) {
          for (const p of Object.keys(c.curves)) {
            if (!CLIP_IDS.has(p) && !p.startsWith('param:') && !p.startsWith('merge:')) {
              warn(`${where(c)}: unknown clip-scoped curve "${p}" — ignored`);
            }
          }
        }
        break;
      }
      case 'cue':
      case 'cueArm': {
        const cueId = (c.ref as { cueId: string }).cueId;
        if (!cues.some((q) => String(q.id) === String(cueId))) {
          err(`${where(c)} orphan — cue deleted from cuelist`);
        }
        break;
      }
      case 'solo': {
        const n = (c.ref as { n: number }).n;
        if (!gs.moveSlots.some((s) => s.oscIndex === n)) {
          warn(`${where(c)}: solo slot ${n} — no slot has this oscIndex (not-found nack at fire)`);
        }
        break;
      }
      case 'soundcheck':
      case 'unsolo':
      case 'cueGo':
      case 'view':
        break;
      case 'pose': {
        // Preflight poses (design §8) — la pose est référencée par nom,
        // résolue au fire : pose absente ou morph sans source valide =
        // warnings, même passe que les refs orphelines.
        const r = c.ref as { name: string; mode: string; fromPose?: string };
        const names = poseNames();
        if (!names.has(r.name)) {
          warn(`${where(c)}: pose '${r.name}' missing from table — not-found at fire`);
        }
        if (r.mode === 'morph') {
          if (!r.fromPose) {
            err(`${where(c)}: morph without source pose — clip rejected at fire`);
          } else if (!names.has(r.fromPose)) {
            warn(`${where(c)}: source pose '${r.fromPose}' missing — morph impossible at fire`);
          }
        }
        break;
      }
      case 'positions': {
        const posRef = c.ref as { positions: Record<number, unknown> };
        const missing = Object.keys(posRef.positions).map(Number).filter((tid) => !validTid(tid));
        if (missing.length) warn(`${where(c)}: T${missing.join(',T')} outside OSC patch — positions ignored`);
        break;
      }
      case 'osc': {
        const ref = c.ref as { addr: string; target?: string; args: string };
        const addr = ref.addr.trim();
        if (!addr) {
          err(`${where(c)}: empty OSC address — clip skipped at fire`);
        } else {
          if (!addr.startsWith('/')) warn(`${where(c)}: address "${addr}" without leading '/' — rejected by most OSC receivers`);
          if (addr.startsWith('/stagespace/')) {
            warn(`${where(c)}: reserved address "${addr}" — rejected at fire if target is our own input port (show-control loop)`);
          }
        }
        const t = (ref.target ?? '').trim();
        if (t && !/^[^\s:]+:\d+$/.test(t)) warn(`${where(c)}: invalid target "${t}" — expected host:port`);
        break;
      }
      case 'zones':
        zonesTablesCount += 1;
        for (const z of (c.ref as { zones: { name?: string }[] }).zones) {
          if (z.name) zoneNamesInstalled.add(z.name);
        }
        break;
      case 'chanMods':
        modsInstalled = true;
        break;
      default:
        break;
    }
  }

  // ── Courbes de lanes ──
  for (const [lane, params] of Object.entries(doc.objectCurves ?? {})) {
    const tid = Number(lane.replace(/^obj-/, ''));
    if (!validTid(tid)) warn(`Lane ${lane}: T${tid} outside OSC patch — curves without target`);
    for (const p of Object.keys(params)) {
      if (!OBJECT_IDS.has(p)) warn(`Lane ${lane}: unknown param "${p}" — curve ignored`);
    }
  }
  for (const p of Object.keys(doc.globalFxCurves ?? {})) {
    if (!GLOBALFX_IDS.has(p)) warn(`GLOBALFX: unknown param "${p}" — curve ignored`);
  }
  for (const p of Object.keys(doc.spatialFxCurves ?? {})) {
    if (p === 'ksmooth' || p === 'spatial') continue;
    const zm = p.match(/^zone:([^:]+):/);
    if (zm) {
      if (zonesTablesCount === 0) warn(`SPATIALFX "${p}": no zones clip — curve without table to patch`);
      else if (!zoneNamesInstalled.has(zm[1])) {
        warn(`SPATIALFX "${p}": no zone named "${zm[1]}" in installed tables — semantic name key (Z2)`);
      }
      continue;
    }
    if (p.startsWith('mod:')) {
      if (!modsInstalled) warn(`SPATIALFX "${p}": no chanMods clip — curve without rule to patch`);
      continue;
    }
    warn(`SPATIALFX: unknown param "${p}" — curve ignored`);
  }
  // modulationCurves : clés libres par design (SignalOsc) — pas de vérif.
  for (const [addr, lane] of Object.entries(doc.oscCurves ?? {})) {
    if (!addr.startsWith('/')) warn(`OSC automation "${addr}": not an OSC address (must start with /)`);
    else if (addr.startsWith('/stagespace/')) warn(`OSC automation "${addr}": reserved show-control prefix — loopback refused at emission`);
    if (!lane.keyframes.length) warn(`OSC automation "${addr}": no keyframe — emits nothing`);
  }

  return issues.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
}
