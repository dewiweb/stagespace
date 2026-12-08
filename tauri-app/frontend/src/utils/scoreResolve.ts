/// Résolution des clips du score → payloads backend (S2/S3). Le
/// document référence les entités vivantes (slotId/cueId) ; au
/// `playScore` on construit les payloads que le backend exécutera
/// seul — la lecture ne dépend alors plus de la webview.
/// Slots : request via le builder partagé (`buildSlotActivation`) —
/// L'ASSIGNATION DU CLIP (trackIds) remplace celle du slot :
/// restreindre la couverture filtre les osc_ids/track_indices du
/// spawn, l'étendre ajoute des tracks au move (comme une
/// réassignation dans l'Atelier). Cues : snapshot tel quel (le
/// store garde l'objet Cue backend depuis store_cue) — la
/// couverture trackIds est info visuelle, le recall reste global.
import { useGraphStore } from '../store/useGraphStore';
import { usePoseStore } from '../store/usePoseStore';
import { useCuelistStore } from '../store/useCuelistStore';
import { normalizeSlot } from '../store/slices/moveSlotsTypes';
import { buildSlotActivation } from './slotActivation';
import { CONDUCTOR_LANE, MODULATION_LANE, OSC_LANE, SPATIALFX_LANE, laneIdOf, clipLaneIds } from '../store/useScoreStore';
import type { ScoreDoc, ScoreClipDoc } from '../store/useScoreStore';

/// Une lane wire — `id` (`obj-<trackId>`/lane globale) + mode. Le
/// backend coupe les moves précédents par lane en mode exclusive
/// uniquement.
export interface ResolvedLane {
  id: string;
  stacked?: boolean;
}

export interface ResolvedScoreClip {
  id: string;
  /// Lanes occupées — `obj-<trackId>` pour slot, lane `conductor`
  /// pour cue/markers/événements, lanes globales pour les
  /// clips-porteurs. Le backend y enregistre ses moves actifs.
  lanes: ResolvedLane[];
  start_ms: number;
  duration_ms?: number;
  repeat_every_ms?: number;
  /// Fades clip-local (ms) — override des fades du slot ; absent =
  /// le backend prend l'animation du slot.
  fade_in_ms?: number;
  fade_out_ms?: number;
  /// Courbes clip-scoped (S3) — param → keyframes {t relatif, v
  /// absolue}, écrites live sur les macros per-move du worker.
  curves?: Record<string, { t: number; v: number }[]>;
  payload: Record<string, unknown>;
}

export interface ResolveResult {
  clips: ResolvedScoreClip[];
  errors: string[];
  /// Courbes des lanes objet résolues en obj_index (`obj-<trackId>` →
  /// `manualOscIds.indexOf(trackId)`) — lanes mutées ou non patchées
  /// skippées. Wire : `score_timeline_load.object_curves`.
  objectCurves: Record<number, Record<string, { t: number; v: number }[]>>;
}


/// Tout ms du wire est `u64` côté serde — arrondi défensif à la
/// frontière pour les documents legacy/chargés (le store arrondit
/// déjà à la mutation, mais un .hfg écrit avant ce fix peut porter
/// des fractions — R4).
const wireMs = (v: number): number => Math.max(0, Math.round(v));
const roundKfs = (kfs: { t: number; v: number }[]) => kfs.map((k) => ({ ...k, t: wireMs(k.t) }));

export async function resolveScoreClips(doc: ScoreDoc): Promise<ResolveResult> {
  const gs = useGraphStore.getState();
  const cs = useCuelistStore.getState();
  const ctx = { holProject: gs.holProject, manualOscIds: gs.manualOscIds };
  const laneState = (laneId: string) => doc.laneStates?.[laneId];
  const clips: ResolvedScoreClip[] = [];
  const errors: string[] = [];

  // Courbes des lanes objet — `obj-<trackId>` → obj_index (règle
  // namespace : le wire parle obj_index). Lane mutée → skip ; track
  // non patchée → skip (rien à écrire côté merge).
  const objectCurves: ResolveResult['objectCurves'] = {};
  for (const [laneId, params] of Object.entries(doc.objectCurves ?? {})) {
    const trackId = Number(laneId.replace(/^obj-/, ''));
    const obj = gs.manualOscIds.indexOf(trackId);
    if (obj < 0 || laneState(laneId)?.muted) continue;
    const entries = Object.entries(params).filter(([, kfs]) => kfs.length);
    if (entries.length) objectCurves[obj] = Object.fromEntries(entries.map(([p, kfs]) => [p, roundKfs(kfs)]));
  }

  for (const c of doc.clips) {
    // Événements de la lane conductor : barrières d'état (cue/stopAll/
    // panic) + gestes et contrôle (park/unpark/throw/manualClear/
    // attention/gesture) — gouvernés par le mute de la lane conductor.
    // Leur couverture trackIds est la CIBLE sémantique (objets
    // concernés), filtrée par les lanes objet mutées : une lane mutée
    // = le score n'y touche pas.
    const isConductor =
      c.ref.type === 'cue' || c.ref.type === 'stopAll' || c.ref.type === 'panic' ||
      c.ref.type === 'gesture' || c.ref.type === 'park' || c.ref.type === 'unpark' ||
      c.ref.type === 'throw' || c.ref.type === 'manualClear' || c.ref.type === 'attention' ||
      c.ref.type === 'soundcheck' || c.ref.type === 'solo' || c.ref.type === 'unsolo' ||
      c.ref.type === 'view' || c.ref.type === 'cueArm' || c.ref.type === 'cueGo' ||
      c.ref.type === 'pose';
    // Mute : les barrières (transitions d'état globales) sont gouvernées
    // par la lane conductor — leur couverture trackIds n'est qu'un
    // blast radius visuel, elle ne mute pas l'événement. Un slot perd
    // les objets dont la lane est mutée — couverture vide → skippé.
    // Couverture effective : explicite si gelée, sinon dérivation
    // live de l'entité (réassignation Atelier reflétée dans le score).
    const activeTids = effectiveTrackIds(c).filter((tid) => !laneState(laneIdOf(tid))?.muted);
    if (isConductor) {
      if (laneState(CONDUCTOR_LANE)?.muted) continue;
    } else if (c.ref.type === 'modGraph') {
      // Pas de couverture objet — muté par sa propre lane.
      if (laneState(MODULATION_LANE)?.muted) continue;
    } else if (c.ref.type === 'postGraph' || c.ref.type === 'chanMods' || c.ref.type === 'zones') {
      // Surcouche spatial FX — mutée par sa propre lane.
      if (laneState(SPATIALFX_LANE)?.muted) continue;
    } else if (c.ref.type === 'osc') {
      // Lane OSC-out — mutée par sa propre lane (pas de couverture
      // objet : la cible est externe).
      if (laneState(OSC_LANE)?.muted) continue;
    } else if (activeTids.length === 0) {
      continue;
    }
    const lanes: ResolvedLane[] = clipLaneIds(c, activeTids).map(
      (id) => ({ id, ...(laneState(id)?.mode === 'stacked' ? { stacked: true } : {}) }),
    );
    const base = {
      id: c.id, lanes, start_ms: wireMs(c.startMs),
      repeat_every_ms: c.repeatEveryMs === undefined ? undefined : wireMs(c.repeatEveryMs),
      fade_in_ms: c.fadeInMs === undefined ? undefined : wireMs(c.fadeInMs),
      fade_out_ms: c.fadeOutMs === undefined ? undefined : wireMs(c.fadeOutMs),
      ...(c.curves && Object.keys(c.curves).length
        ? { curves: Object.fromEntries(Object.entries(c.curves).map(([p, kfs]) => [p, roundKfs(kfs)])) }
        : {}),
    };
    switch (c.ref.type) {
      case 'slot': {
        const raw = gs.moveSlots.find((s) => s.id === (c.ref as { slotId: string }).slotId);
        if (!raw) { errors.push(`Clip ${c.id}: slot introuvable — supprimé ?`); break; }
        // L'assignation du clip remplace celle du slot — sous-ensemble
        // ou extension, le spawn ne couvre que les objets du clip.
        const slot = normalizeSlot({ ...raw, trackIds: activeTids });
        try {
          const graphJson = slot.graphJson ?? (await presetGraph(slot));
          const { request, globalMacros } = await buildSlotActivation(
            slot, graphJson, ctx, `sc-${c.id}`,
          );
          clips.push({
            ...base,
            duration_ms: c.durationMs === undefined ? undefined : wireMs(c.durationMs),
            payload: {
              kind: 'Slot',
              data: { request, macros: globalMacros },
            },
          });
        } catch (e) {
          errors.push(`Clip "${slot.name}": ${e}`);
        }
        break;
      }
      case 'cue': {
        const cueId = (c.ref as { cueId: string }).cueId;
        const cue = cs.cues.find((q) => String(q.id) === String(cueId));
        if (!cue) { errors.push(`Clip ${c.id}: cue introuvable — supprimée ?`); break; }
        // Wire : `Cue.id`/`cue_number` sont String côté backend — un
        // snapshot à id numérique (vieux show, seed, édit manuel)
        // ferait échouer la désérialisation de TOUTE la partition.
        clips.push({
          ...base,
          payload: {
            kind: 'Cue',
            data: {
              ...cue,
              id: String(cue.id),
              cue_number: cue.cue_number == null ? cue.cue_number : String(cue.cue_number),
              // Champs requis côté Rust sans serde(default) — un snapshot
              // partiel (seed, vieux show, édit manuel) ne doit pas faire
              // échouer le load de toute la partition.
              name: cue.name ?? '',
              description: cue.description ?? '',
              graph: cue.graph ?? { nodes: [], edges: [] },
              timestamp: cue.timestamp ?? 0,
            },
          },
        });
        break;
      }
      case 'stopAll':
        clips.push({ ...base, payload: { kind: 'StopAll' } });
        break;
      case 'panic':
        clips.push({ ...base, payload: { kind: 'Panic' } });
        break;
      case 'positions': {
        // track_id → obj_index à la résolution (règle namespace : le
        // backend ne connaît que l'espace objet) ; seules les pistes
        // non mutées (activeTids) sont envoyées.
        const entries = (Object.entries(c.ref.positions) as [string, [number, number, number]][])
          .map(([t, p]) => ({ tid: Number(t), obj: gs.manualOscIds.indexOf(Number(t)), p }))
          .filter((e) => e.obj >= 0 && activeTids.includes(e.tid));
        if (!entries.length) break;
        clips.push({
          ...base,
          payload: { kind: 'Positions', data: { positions: entries.map((e) => [e.obj, e.p]) } },
        });
        break;
      }
      case 'modGraph':
        clips.push({
          ...base,
          payload: { kind: 'SignalGraph', data: { graph: c.ref.graph } },
        });
        break;
      case 'postGraph':
        clips.push({
          ...base,
          payload: { kind: 'PostGraph', data: { graph: c.ref.graph } },
        });
        break;
      case 'chanMods':
        clips.push({
          ...base,
          payload: { kind: 'ChanMods', data: { modulations: c.ref.modulations } },
        });
        break;
      case 'zones':
        clips.push({
          ...base,
          payload: { kind: 'Zones', data: { zones: c.ref.zones } },
        });
        break;
      case 'gesture':
        clips.push({
          ...base,
          payload: { kind: 'Gesture', data: { name: c.ref.name, strength: c.ref.strength } },
        });
        break;
      case 'pose':
        // Référentiel — le nom seul voyage ; la résolution (contenu de
        // la pose, mapping track→obj, positions live) se fait au fire
        // dans le scheduler backend. Pas de validation bloquante ici :
        // une pose absente est un warning du check, pas une erreur de
        // résolution (la table peut changer après le load).
        clips.push({
          ...base,
          payload: {
            kind: 'Pose',
            data: {
              name: c.ref.name,
              mode: c.ref.mode,
              from_pose: c.ref.fromPose ?? null,
              duration: c.ref.duration ?? null,
              easing: c.ref.easing ?? null,
            },
          },
        });
        break;
      case 'park':
      case 'throw': {
        // Cibles matérialisées — couverture suivie = tout le patch
        // non muté ; gelée = la liste. Vide → no-op backend (logué).
        const objects = activeTids
          .map((tid) => gs.manualOscIds.indexOf(tid))
          .filter((i) => i >= 0);
        // Couverture mutée à vide → rien à viser : le clip saute
        // plutôt que de tirer un événement sans cible.
        if (!objects.length) break;
        clips.push({
          ...base,
          payload: c.ref.type === 'park'
            ? { kind: 'Park', data: { objects } }
            : { kind: 'Throw', data: { objects, vel: c.ref.vel } },
        });
        break;
      }
      case 'unpark':
      case 'manualClear': {
        // Cibles TOUJOURS matérialisées — couverture suivie = tout le
        // patch non muté, gelée = la liste. Un [] envoyé au backend se
        // lirait "release globale" : une couverture mutée à vide doit
        // sauter le clip, pas dé-parker/vider tout le patch.
        const objects = activeTids
          .map((tid) => gs.manualOscIds.indexOf(tid))
          .filter((i) => i >= 0);
        if (!objects.length) break;
        clips.push({
          ...base,
          payload: c.ref.type === 'unpark'
            ? { kind: 'Unpark', data: { objects } }
            : { kind: 'ManualClear', data: { objects } },
        });
        break;
      }
      case 'attention': {
        // Couverture gelée entièrement mutée → clip sauté (un obj null
        // lâcherait un release déguisé). Suivie → null = release
        // honnête, la forme "tout" du contrôle.
        if (c.trackIds !== undefined && !activeTids.length) break;
        // 1er objet couvert = le survivant (stase des autres) ;
        // aucun = release.
        const obj = activeTids.length ? gs.manualOscIds.indexOf(activeTids[0]) : -1;
        clips.push({
          ...base,
          payload: { kind: 'Attention', data: { obj: obj >= 0 ? obj : null } },
        });
        break;
      }
      case 'osc': {
        const addr = c.ref.addr.trim();
        if (!addr) break; // validateScore le signale — rien à émettre
        clips.push({
          ...base,
          payload: {
            kind: 'OscOut',
            data: {
              target: c.ref.target?.trim() ? c.ref.target.trim() : null,
              addr,
              args: parseOscArgs(c.ref.args),
            },
          },
        });
        break;
      }
      // Actions live — le score « appuie sur le bouton » : le backend
      // re-émet `score-live-action`, l'UI dispatche vers les do*.
      case 'soundcheck':
        clips.push({ ...base, payload: { kind: 'LiveAction', data: { name: 'soundcheck', arg: c.ref.action } } });
        break;
      case 'solo':
        clips.push({ ...base, payload: { kind: 'LiveAction', data: { name: 'solo', arg: String(c.ref.n) } } });
        break;
      case 'unsolo':
        clips.push({ ...base, payload: { kind: 'LiveAction', data: { name: 'unsolo', arg: null } } });
        break;
      case 'view':
        clips.push({ ...base, payload: { kind: 'LiveAction', data: { name: 'view', arg: c.ref.surface } } });
        break;
      case 'cueArm': {
        // cueId → cue_number (le vocabulaire de doCueArm) ; cue morte
        // → validateScore le signale, le clip saute honnêtement.
        const cue = cs.cues.find((q) => String(q.id) === String((c.ref as { cueId: string }).cueId));
        if (!cue) break;
        clips.push({
          ...base,
          payload: {
            kind: 'LiveAction',
            data: { name: 'cueArm', arg: cue.cue_number == null ? null : String(cue.cue_number) },
          },
        });
        break;
      }
      case 'cueGo':
        clips.push({ ...base, payload: { kind: 'LiveAction', data: { name: 'cueGo', arg: null } } });
        break;
    }
  }
  return { clips, errors, objectCurves };
}

/// Mini-langage `args` d'un clip OSC-out : tokens séparés par espace,
/// `"…"`/`'…'` = string, `true`/`false` = bool, nombre = int/float
/// (le backend untagge `42`→int, `1.5`→float), mot nu = string.
export function parseOscArgs(text: string): (number | string | boolean)[] {
  const out: (number | string | boolean)[] = [];
  for (const m of text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
    const [, dq, sq, bare] = m;
    if (dq !== undefined) { out.push(dq); continue; }
    if (sq !== undefined) { out.push(sq); continue; }
    if (bare === 'true') { out.push(true); continue; }
    if (bare === 'false') { out.push(false); continue; }
    const n = Number(bare);
    out.push(Number.isFinite(n) ? n : bare);
  }
  return out;
}

/// Couverture EFFECTIVE d'un clip — `trackIds` explicite si présent,
/// sinon dérivation live de l'entité référencée : slot → slot.trackIds
/// (une réassignation Atelier se reflète dans le score), cue → blast
/// radius du snapshot courant, markers → []. Utilisée pour lanes,
/// mute, rendu et blast radius — la seule source de vérité.
export function effectiveTrackIds(c: ScoreClipDoc): number[] {
  if (c.trackIds !== undefined) return c.trackIds;
  const gs = useGraphStore.getState();
  switch (c.ref.type) {
    case 'slot': {
      const slotId = (c.ref as { slotId: string }).slotId;
      return gs.moveSlots.find((s) => s.id === slotId)?.trackIds ?? [];
    }
    case 'cue': {
      const cs = useCuelistStore.getState();
      const cue = cs.cues.find((q) => String(q.id) === String((c.ref as { cueId: string }).cueId));
      return cue ? cueCoverage(cue, gs.manualOscIds) : [];
    }
    case 'positions':
      // Les positions sont portées en track_id (espace opérateur).
      return Object.keys((c.ref as { positions: Record<number, [number, number, number]> }).positions)
        .map(Number).filter((t) => Number.isFinite(t));
    case 'pose': {
      // Couverture = distribution de la pose CIBLE (morph : c'est B qui
      // définit les objets distribués, pas A). Dérivation live du
      // contenu courant — la pose est référentielle (relue au fire) :
      // éditer la pose déplace le blast radius sur les lanes, à juste
      // titre. Pose inconnue ou supprimée → vide (warning de validation).
      const name = (c.ref as { name: string }).name;
      const pose = usePoseStore.getState().poses.find((x) => x.name === name);
      return pose ? Object.keys(pose.positions).map(Number).filter((t) => Number.isFinite(t)) : [];
    }
    case 'park':
    case 'unpark':
    case 'throw':
    case 'manualClear':
      // Couverture suivie (`trackIds` undefined) = tous les objets
      // patchés — la cible "tout le monde" du geste/contrôle.
      return gs.manualOscIds;
    case 'attention':
      // Stase : couverture suivie = aucun objet → release. La cible
      // est le 1er objet d'une couverture gelée.
      return [];
    default:
      return [];
  }
}

/// Couverture dérivée d'une cue — union des track-objets que son
/// snapshot touche : scope `track_indices` + tracks des moves
/// stockés + positions manuelles. En obj_index dans la snapshot →
/// conversion track_id via la liste `manualOscIds` (règle namespace :
/// les lanes parlent track_id, jamais obj_index).
export function cueCoverage(
  cue: {
    track_indices?: number[];
    moves?: { track_indices?: number[] }[];
    manual_positions?: object;
    zones?: { objects?: number[] | null }[] | null;
    channel_modulations?: { object?: number | null }[] | null;
  },
  manualOscIds: number[],
): number[] {
  const objIdx = new Set<number>([
    ...(cue.track_indices ?? []),
    ...(cue.moves ?? []).flatMap((m) => m.track_indices ?? []),
    ...Object.keys(cue.manual_positions ?? {}).map(Number),
    // Objets scopés des zones/règles manuelles — une zone restreinte
    // ne touche que ses objets listés.
    ...(cue.zones ?? []).flatMap((z) => z.objects ?? []),
    ...(cue.channel_modulations ?? []).flatMap((m) => (m.object != null ? [m.object] : [])),
  ]);
  return [...objIdx]
    .map((i) => manualOscIds[i])
    .filter((tid): tid is number => tid != null)
    .sort((a, b) => a - b);
}

/// Slot sans graphe sauvegardé → le graphe du preset template (même
/// règle de fallback que playSlot).
async function presetGraph(slot: ReturnType<typeof normalizeSlot>) {
  const { SHAPE_PRESETS } = await import('./shapePresets');
  const preset = SHAPE_PRESETS.find((p) => p.id === slot.templateId) ?? SHAPE_PRESETS[0];
  const built = preset.build(slot.trackIds.length);
  return { nodes: built.nodes, edges: built.edges };
}
