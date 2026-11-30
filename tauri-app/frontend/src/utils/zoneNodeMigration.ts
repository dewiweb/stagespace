import type { Edge } from '@xyflow/react';
import type { GraphNode } from '../components/nodeParamSchema';
import type { ZoneParams } from '../store/slices/spatialFxSlice';
import type { ModulationParams } from '../store/slices/spatialFxSlice';
import { parseChannelsSpec } from '../store/slices/spatialFxSlice';

/// ─── Z2 — Migration des nodes Zone/Velocity du graphe global ───
/// Les nodes Zone/Velocity étaient des passagers clandestins du pipeline de
/// transforms (cf. design-note-zones-first-class) : extraits avant compile,
/// figés, jamais éditables. Au load d'un show qui en contient, ils sont
/// convertis en entités de la collection nommée (éditable en live) et
/// retirés du graphe — le document sauvegardé ensuite est migré.
///
/// Fidélité : les conversions reflètent exactement `Zone::from_node_params`
/// et `ChannelModulation::from_node_params` côté rust, y compris les flex
/// parsers (nombres ou strings CSV) et la conversion track_id → obj_index
/// avec sentinel « ne matche rien » pour les filtres non résolus (jamais
/// d'élargissement silencieux à « tous les objets »).

/// Sentinel « ne matche rien » — miroir du usize::MAX backend : une zone
/// dont le filtre track ne résout rien ne doit pas affecter toute la scène.
const NO_MATCH_SENTINEL = Number.MAX_SAFE_INTEGER;

// ─── Flex parsers — miroir de rust-engines/src/node_params.rs ───

function flexF64(v: unknown): number | null {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const s = v.trim();
    if (s === '') return null;
    const n = parseFloat(s);
    return isNaN(n) ? null : n;
  }
  return null;
}

function flexVec3(v: unknown): [number, number, number] | null {
  const fromArr = (a: unknown[]): [number, number, number] | null => {
    if (a.length !== 3) return null;
    const x = flexF64(a[0]);
    const y = flexF64(a[1]);
    const z = flexF64(a[2]);
    return x !== null && y !== null && z !== null ? [x, y, z] : null;
  };
  if (Array.isArray(v)) return fromArr(v);
  if (typeof v === 'string') {
    const s = v.trim();
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) return fromArr(parsed);
    } catch {
      // pas du JSON — CSV simple
    }
    const parts = s.split(',').map((p) => p.trim());
    if (parts.length === 3) return fromArr(parts);
  }
  return null;
}

function flexBool(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    switch (v.trim().toLowerCase()) {
      case 'true':
      case '1':
      case 'yes':
      case 'on':
        return true;
      case 'false':
      case '0':
      case 'no':
      case 'off':
        return false;
    }
  }
  return null;
}

function flexUsizeList(v: unknown): number[] | null {
  const fromArr = (a: unknown[]): number[] =>
    a.map((x) => (typeof x === 'number' ? Math.trunc(x) : NaN)).filter((n) => !isNaN(n) && n >= 0);
  if (Array.isArray(v)) return fromArr(v);
  if (typeof v === 'string') {
    const s = v.trim();
    if (s === '') return null;
    return s
      .split(/[,\s]+/)
      .filter(Boolean)
      .map((p) => parseInt(p, 10))
      .filter((n) => !isNaN(n) && n >= 0);
  }
  return null;
}

function flexUsize(v: unknown): number | null {
  if (typeof v === 'number') return Math.trunc(v);
  if (typeof v === 'string') {
    const n = parseInt(v.trim(), 10);
    return isNaN(n) ? null : n;
  }
  return null;
}

/// Channels node → map — le graphe persiste soit un objet soit une string
/// "gain=1,spread=0.5" (flex_f64_map côté rust).
function flexChannels(v: unknown): Record<string, number> {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const out: Record<string, number> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      const n = flexF64(val);
      if (n !== null) out[k] = n;
    }
    return out;
  }
  if (typeof v === 'string') return parseChannelsSpec(v);
  return {};
}

/// Conversion track_id → obj_index — même règle que l'extraction backend :
/// pas de filtre déclaré = tous les objets (null) ; filtre déclaré mais
/// non résolu = sentinel (jamais « tous »).
function remapTracks(tracks: number[] | null, oscIds: number[]): number[] | null {
  if (!tracks || tracks.length === 0) return null;
  const out = tracks
    .map((t) => oscIds.indexOf(t))
    .filter((i) => i >= 0);
  return out.length > 0 ? out : [NO_MATCH_SENTINEL];
}

function remapTrack(track: number | null, oscIds: number[]): number | null {
  if (track === null) return null;
  const idx = oscIds.indexOf(track);
  return idx >= 0 ? idx : NO_MATCH_SENTINEL;
}

export interface ZoneNodeMigrationResult {
  nodes: GraphNode[];
  edges: Edge[];
  zones: ZoneParams[];
  modulations: ModulationParams[];
  /// Provenance parallèle à zones/modulations — id du node d'origine.
  /// Clé de déduplication inter-conteneurs : le même node répliqué dans
  /// le graphe global ET dans N copies de cues/score n'est migré qu'une
  /// fois (la première occurrence rencontrée gagne).
  zoneNodeIds: string[];
  modulationNodeIds: string[];
  /// Descriptions lisibles des entités migrées — pour le warning opérateur.
  migratedDescriptions: string[];
}

/// Convertit les nodes Zone/Velocity d'un graphe global en entités de la
/// collection. `oscIds` = mapping courant (index = obj_index, valeur =
/// track_id) — celui du show en cours de chargement, pas du store.
export function migrateGlobalGraphEffects(
  nodes: GraphNode[],
  edges: Edge[],
  oscIds: number[],
): ZoneNodeMigrationResult {
  const zones: ZoneParams[] = [];
  const modulations: ModulationParams[] = [];
  const zoneNodeIds: string[] = [];
  const modulationNodeIds: string[] = [];
  const migratedDescriptions: string[] = [];
  const migratedIds = new Set<string>();

  for (const node of nodes) {
    const type = node.data?.type as string | undefined;
    const params = (node.data?.params ?? {}) as Record<string, unknown>;
    // Nom propre traçable : le label custom si l'utilisateur l'avait nommé,
    // sinon l'id du node (design note §4 — « nommées d'après le node id »).
    const label = node.data?.label as string | undefined;
    const name = label && label !== type ? label : node.id;

    if (type === 'Zone') {
      const shapeStr = String(params.shape ?? 'sphere').toLowerCase();
      const channels = flexChannels(params.channels);
      const effectStr = params.effect != null ? String(params.effect).toLowerCase() : null;
      const strength = flexF64(params.effect_strength) ?? 1.0;
      let effect: ZoneParams['effect'] = null;
      if (effectStr && effectStr !== 'none') {
        if (effectStr === 'repel') effect = { kind: 'repel', strength };
        else if (effectStr === 'attract') effect = { kind: 'attract', strength };
        else if (effectStr === 'dampen') effect = { kind: 'dampen', strength };
        else if (effectStr === 'vortex') effect = { kind: 'vortex', strength };
      }
      // Une zone invalide (sans canal ni effet, ou box incomplète) n'est pas
      // migrée en silence — l'extraction backend l'aurait rejetée en erreur
      // de compile ; le warning la rend visible au lieu de la perdre.
      const baseValid =
        shapeStr === 'sphere' ||
        (shapeStr === 'box' && flexVec3(params.min) !== null && flexVec3(params.max) !== null);
      const contentValid = Object.keys(channels).length > 0 || effect !== null;
      if (!baseValid || !contentValid) {
        migratedDescriptions.push(`⚠ zone node « ${name} » INVALID — not migrated (needs shape+min/max and at least one channel or effect)`);
        migratedIds.add(node.id);
        continue;
      }
      const objects = remapTracks(flexUsizeList(params.objects), oscIds);
      zones.push({
        shape: shapeStr === 'box' ? 'box' : 'sphere',
        a: shapeStr === 'box' ? flexVec3(params.min)! : (flexVec3(params.center) ?? [0, 0, 0]),
        radius: shapeStr === 'sphere' ? (flexF64(params.radius) ?? 1.0) : null,
        b: shapeStr === 'box' ? flexVec3(params.max)! : null,
        falloff: Math.max(flexF64(params.falloff) ?? 0, 0),
        channels,
        objects,
        effect,
        // Graphe = design par définition — jamais live_only (mirroir rust).
        live_only: false,
        enabled: flexBool(params.enabled) ?? true,
        name,
      });
      zoneNodeIds.push(node.id);
      migratedDescriptions.push(`zone « ${name} »`);
      migratedIds.add(node.id);
    } else if (type === 'Velocity') {
      const channel = params.channel != null ? String(params.channel) : null;
      if (!channel) {
        migratedDescriptions.push(`⚠ velocity node « ${name} » INVALID — not migrated (requires 'channel')`);
        migratedIds.add(node.id);
        continue;
      }
      // Miroir du swap min/max rust — un node mal borné ne doit pas tuer le
      // merge ; on corrige au parsing plutôt que de rejeter.
      let min = flexF64(params.min);
      let max = flexF64(params.max);
      if (min !== null && max !== null && min > max) [min, max] = [max, min];
      modulations.push({
        source: (params.source != null ? String(params.source) : 'speed') as ModulationParams['source'],
        channel,
        scale: flexF64(params.scale) ?? 1.0,
        offset: flexF64(params.offset) ?? 0,
        min,
        max,
        object_index: remapTrack(flexUsize(params.object), oscIds),
        listener: flexVec3(params.listener) ?? [0, 0, 0],
        live_only: false,
        name,
      });
      modulationNodeIds.push(node.id);
      migratedDescriptions.push(`modulation « ${name} »`);
      migratedIds.add(node.id);
    }
  }

  if (migratedIds.size === 0) {
    return { nodes, edges, zones, modulations, zoneNodeIds, modulationNodeIds, migratedDescriptions };
  }
  return {
    nodes: nodes.filter((n) => !migratedIds.has(n.id)),
    edges: edges.filter((e) => !migratedIds.has(e.source) && !migratedIds.has(e.target)),
    zones,
    modulations,
    zoneNodeIds,
    modulationNodeIds,
    migratedDescriptions,
  };
}

// ─── Conversion vers les formes structurelles persistées ───
// raw.spatialFx stocke l'état backend (Zone/ChannelModulation structural),
// pas les payloads IPC — le replay passe par zoneToParams/modulationToParams
// locales au slice. Les entités migrées doivent donc revêtir cette forme.

import type { Zone } from '../types/generated/Zone';
import type { ChannelModulation } from '../types/generated/ChannelModulation';
import type { KinematicSource } from '../types/generated/KinematicSource';
import type { SpatialChannel } from '../types/generated/SpatialChannel';

/// ZoneParams (payload IPC) → Zone (état structural backend). L'id reste
/// vide : il est généré au add_zone du replay — l'identité naît au runtime,
/// le nom est la trace de l'origine (node migré).
export function zoneParamsToStructural(params: ZoneParams): Zone {
  return {
    id: '',
    name: params.name ?? '',
    shape:
      params.shape === 'box'
        ? { shape: 'box', min: params.a, max: params.b ?? params.a }
        : { shape: 'sphere', center: params.a, radius: params.radius ?? 1.0 },
    falloff: params.falloff ?? 0,
    channels: params.channels as Zone['channels'],
    objects: params.objects ?? null,
    enabled: params.enabled ?? true,
    effect: params.effect ?? null,
    live_only: false,
  };
}

const MOD_SOURCE_TO_STRUCT: Record<string, KinematicSource> = {
  speed: 'Speed',
  accel: 'Acceleration',
  jerk: 'Jerk',
  angvel: 'AngularSpeed',
};

/// Capitalisation du canal — wire lowercase → enum rust ('gain' → 'Gain').
function channelToStruct(channel: string): SpatialChannel {
  return (channel[0].toUpperCase() + channel.slice(1).toLowerCase()) as SpatialChannel;
}

/// ModulationParams (payload IPC) → ChannelModulation (état structural).
/// min/max absents (null) → bornes infinies de la forme backend.
export function modulationParamsToStructural(params: ModulationParams): ChannelModulation {
  return {
    id: '',
    name: params.name ?? '',
    object: params.object_index ?? null,
    source: MOD_SOURCE_TO_STRUCT[params.source] ?? 'Speed',
    channel: channelToStruct(params.channel),
    scale: params.scale,
    offset: params.offset ?? 0,
    min: params.min ?? -Infinity,
    max: params.max ?? Infinity,
    listener: params.listener ?? [0, 0, 0],
    live_only: false,
  } as ChannelModulation;
}
