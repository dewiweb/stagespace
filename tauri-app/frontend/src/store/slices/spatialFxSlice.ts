import { StateCreator } from 'zustand';
import { nextInspectSeq } from '../../utils/inspectSeq';
import { safeInvoke as invoke } from '../../utils/tauri';
// Types générés depuis Rust via ts-rs — ne pas éditer les miroirs.
import type { SpatialChannel } from '../../types/generated/SpatialChannel';
import type { SpatialChannels as RustSpatialChannels } from '../../types/generated/SpatialChannels';
import type { KinematicSource } from '../../types/generated/KinematicSource';
import type { Zone } from '../../types/generated/Zone';
import type { ZoneShape } from '../../types/generated/ZoneShape';
import type { ZoneEffect } from '../../types/generated/ZoneEffect';
import type { ChannelModulation } from '../../types/generated/ChannelModulation';

export type { Zone, ZoneShape, ChannelModulation };

/// Noms sérialisés côté Rust : SpatialChannel → "Gain" | "Spread" | …
export type SpatialChannelName = SpatialChannel;

export const SPATIAL_CHANNELS: SpatialChannelName[] = [
  'Gain', 'Spread', 'Distance', 'Presence', 'Yaw', 'Aperture', 'Lfe',
];

/// Tous les champs sont optionnels (Option<f64> côté Rust — le backend
/// sérialise null ; le frontend peut construire des objets partiels).
export type SpatialChannels = Partial<RustSpatialChannels>;

export type KinematicSourceName = KinematicSource;

/// Payload pour `add_zone` — shape textuelle + coins génériques a/b.
export interface ZoneParams {
  shape: 'sphere' | 'box';
  a: [number, number, number];
  radius?: number | null;
  b?: [number, number, number] | null;
  falloff?: number | null;
  channels: Record<string, number>;
  objects?: number[] | null;
  /// Effet positionnel — déplace les objets mergés blendé par l'influence
  /// SDF de la zone. Type complet généré depuis le backend (repel/attract/
  /// dampen/vortex memoryless + wind/rail/turbulence niveau 1).
  effect?: ZoneEffect | null;
  /// Marquage write-time de l'état *tenue* (programmer console) — absent =
  /// true côté backend (toucher = tenir). Seuls les chemins machine (replay
  /// au load de show) passent explicitement false.
  hold?: boolean | null;
  /// Actif/inactif — enable/disable live sans détruire la zone. Défaut true.
  enabled?: boolean | null;
  /// Identité stable — round-trip save/load : une zone restaurée garde son
  /// id. Absent à la création → généré côté backend.
  id?: string | null;
  /// Nom propre affiché dans le panneau.
  name?: string | null;
}

/// Payload pour `add_channel_modulation`.
export interface ModulationParams {
  source: 'speed' | 'accel' | 'jerk' | 'angvel';
  channel: string;
  scale: number;
  offset?: number | null;
  min?: number | null;
  max?: number | null;
  object_index?: number | null;
  /// Position du listener pour 'angvel' (défaut : origine)
  listener?: [number, number, number] | null;
  /// Marquage write-time de l'état *tenue* — absent = true côté backend
  /// (toucher = tenir). Seuls les chemins machine passent explicitement false.
  hold?: boolean | null;
  /// Identité stable — round-trip save/load. Absent à la création → généré.
  id?: string | null;
  /// Nom propre affiché dans le panneau.
  name?: string | null;
}

/// Parse "gain=0.5,spread=1" → { gain: 0.5, spread: 1 }.
export function parseChannelsSpec(spec: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const token of spec.split(/[,;\s]+/).filter(Boolean)) {
    const [name, raw] = token.split('=');
    const v = parseFloat(raw);
    if (name && !isNaN(v)) out[name.toLowerCase()] = v;
  }
  return out;
}

/// Parse "x,y,z" → [x, y, z] (null si invalide).
export function parseVec3(spec: string): [number, number, number] | null {
  const parts = spec.split(/[,\s]+/).filter(Boolean).map(parseFloat);
  return parts.length === 3 && parts.every((v) => !isNaN(v))
    ? [parts[0], parts[1], parts[2]]
    : null;
}

/// Parse "0,1,2" → [0, 1, 2] (null si vide → tous les objets).
/// BRUT — obj_indices backend. Pour la saisie opérateur, utiliser
/// `parseObjectsSpecUI` (l'UI parle track_id, cf. règle namespace AGENTS.md).
export function parseObjectsSpec(spec: string): number[] | null {
  const parts = spec
    .split(/[,\s]+/)
    .filter(Boolean)
    .map((s) => parseInt(s, 10));
  return parts.length > 0 && parts.every((v) => !isNaN(v)) ? parts : null;
}

// ─── Conversion namespace track_id ↔ obj_index ───
// L'opérateur voit des track numbers partout dans l'app (1-based, `/track/N`),
// le backend parle obj_index (0-based, position dans osc_ids). La conversion
// se fait à la frontière UI — jamais d'obj_index dans un champ opérateur.

/// Résultat du parse d'une saisie d'objets côté UI.
export interface ObjectsParseResult {
  /// obj_indices backend — `null` = champ vide = tous les objets.
  indices: number[] | null;
  /// Track numbers absents du mapping courant — l'entrée doit être rejetée
  /// (sinon on ciblerait silencieusement un autre objet, ou rien).
  unknownTracks: number[];
  /// Entrée non parseable (texte libre, `#` seul, nombres négatifs…).
  invalid: boolean;
}

/// Parse une saisie opérateur d'objets — les nombres simples sont des
/// TRACK numbers convertis via le mapping courant ; `#n` est un escape
/// hatch vers l'obj_index brut (c'est aussi le format d'affichage des
/// objets hors mapping — le round-trip affichage→saisie est lossless).
export function parseObjectsSpecUI(spec: string, manualOscIds: number[]): ObjectsParseResult {
  const tokens = spec.split(/[,\s]+/).filter(Boolean);
  if (tokens.length === 0) return { indices: null, unknownTracks: [], invalid: false };
  const indices: number[] = [];
  const unknownTracks: number[] = [];
  let invalid = false;
  for (const tok of tokens) {
    if (tok.startsWith('#')) {
      const n = parseInt(tok.slice(1), 10);
      if (isNaN(n) || n < 0 || String(n) !== tok.slice(1)) invalid = true;
      else indices.push(n);
      continue;
    }
    const track = parseInt(tok, 10);
    if (isNaN(track) || String(track) !== tok) {
      invalid = true;
      continue;
    }
    const idx = manualOscIds.indexOf(track);
    if (idx < 0) unknownTracks.push(track);
    else indices.push(idx);
  }
  return { indices, unknownTracks, invalid };
}

/// obj_index → label opérateur : le track number si mappé, `#n` sinon
/// (objet hors mapping courant — la zone/modulation le cible toujours,
/// le brut reste véridique).
export function objIndexLabel(objIndex: number, manualOscIds: number[]): string {
  const track = manualOscIds[objIndex];
  return track !== undefined ? String(track) : `#${objIndex}`;
}

/// Liste d'obj_indices → "1,3,#5" pour affichage dans les rows.
export function objIndicesLabel(indices: number[], manualOscIds: number[]): string {
  return indices.map((i) => objIndexLabel(i, manualOscIds)).join(',');
}

export function describeChannels(channels: SpatialChannels): string {
  return Object.entries(channels)
    .filter(([, v]) => v !== null && v !== undefined)
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');
}

/// Valeur live lisible — le readback montre des mesures calculées (bruit
/// cinématique dénormalisé, équilibres asymptotiques de zones) : sous
/// 0.005 c'est du silence perceptuel → 0 ; sinon 2 décimales sans zéros
/// de remplissage. `describeChannels` reste verbatim pour l'intent
/// (valeurs saisies par l'opérateur dans les rows zones/canaux).
export function formatLiveValue(v: number): string {
  if (Math.abs(v) < 0.005) return '0';
  return String(Math.round(v * 100) / 100);
}

/// Variante live de describeChannels — valeurs formatées par formatLiveValue.
export function describeLiveChannels(channels: SpatialChannels): string {
  return Object.entries(channels)
    .filter(([, v]) => v !== null && v !== undefined)
    .map(([k, v]) => `${k}=${formatLiveValue(v as number)}`)
    .join(' ');
}

/// Conversion full-fidelity Zone → ZoneParams pour `update_zone` — TOUTE
/// écriture passe par là : l'update remplace la zone entière côté backend,
/// un champ omis est silencieusement perdu (enabled, id, name étaient
/// effectivement perdus au re-place/resize avant l'unification).
/// `hold` n'est volontairement PAS propagé : l'écriture inspector est un
/// toucher opérateur, le backend applique le défaut console toucher = tenir.
/// `geometry` : transformations optionnelles — `center` déplace la zone
/// (box translatée, taille préservée), `radius` resize une sphère,
/// `scale` resize une box autour de son centre courant.
/// Conversion enum → fil pour l'IPC modulation — le pendant de
/// `zoneToParamsFull` : le store porte les variantes ts-rs ("Speed",
/// "Gain"), le fil attend les chaînes minuscules ("speed", "gain").
/// min/max null = borne absente (−∞/+∞) — round-trip exact. « Full »
/// concerne les champs de la règle — l'état tenu n'est PAS round-trippé
/// (voir plus bas) : ce helper sert le write-through opérateur.
export function modulationToParamsFull(mod: ChannelModulation): ModulationParams {
  const sourceMap: Record<KinematicSourceName, ModulationParams['source']> = {
    Speed: 'speed',
    Acceleration: 'accel',
    Jerk: 'jerk',
    AngularSpeed: 'angvel',
  };
  return {
    source: sourceMap[mod.source],
    channel: mod.channel.toLowerCase(),
    scale: mod.scale,
    offset: mod.offset,
    min: mod.min,
    max: mod.max,
    object_index: mod.object,
    listener: mod.listener,
    // hold volontairement ABSENT — même discipline que zoneToParamsFull :
    // le défaut backend (unwrap_or(true)) applique « toucher = tenir » —
    // l'édition opérateur tient l'entité, même née libre. Le release est
    // un geste explicite séparé, jamais un effet de bord du write-through.
    id: mod.id,
    name: mod.name || null,
  };
}

export function zoneToParamsFull(
  zone: Zone,
  geometry?: { center?: [number, number, number]; radius?: number; scale?: number },
): ZoneParams {
  const channels = Object.fromEntries(
    Object.entries(zone.channels).filter(([, v]) => v !== null && v !== undefined),
  ) as Record<string, number>;
  const common = {
    falloff: zone.falloff,
    channels,
    objects: zone.objects ?? null,
    effect: zone.effect ?? null,
    enabled: zone.enabled ?? true,
    id: zone.id ?? null,
    name: zone.name ?? null,
  };
  if (zone.shape.shape === 'sphere') {
    return {
      shape: 'sphere',
      a: geometry?.center ?? zone.shape.center,
      radius: Math.max(geometry?.radius ?? zone.shape.radius, 0.1),
      b: null,
      ...common,
    };
  }
  if (zone.shape.shape !== 'box') {
    // Type exhaustiveness — les shapes futures cassent ici plutôt que
    // de produire un payload muet.
    throw new Error(`zoneToParamsFull: unsupported shape`);
  }
  const min = zone.shape.min;
  const max = zone.shape.max;
  const s = geometry?.scale ?? 1;
  const cur = min.map((v, k) => (v + max[k]) / 2) as [number, number, number];
  const c = geometry?.center ?? cur;
  const half = (k: number) => Math.max(((max[k] - min[k]) / 2) * s, 0.1);
  return {
    shape: 'box',
    a: c.map((v, k) => v - half(k)) as [number, number, number],
    radius: null,
    b: c.map((v, k) => v + half(k)) as [number, number, number],
    ...common,
  };
}

/// Zone existante → ZoneParams pour update_zone. Le point `center` devient
/// le nouveau centre : sphère → center direct ; box → min/max translatés
/// autour du point, taille préservée. Canaux/falloff/objects inchangés.
export function zoneToParams(zone: Zone, center: [number, number, number]): ZoneParams {
  return zoneToParamsFull(zone, { center });
}

/// Variante avec resize : `radius` pour une sphère, `scale` (facteur sur
/// les demi-extents) pour une box — utilisé par la molette du mode edit.
export function zoneToParamsResized(zone: Zone, opts: { radius?: number; scale?: number }): ZoneParams {
  return zoneToParamsFull(zone, opts);
}

export function describeZoneShape(shape: ZoneShape): string {
  if (shape.shape === 'sphere') {
    return `sphere @(${shape.center.map((v) => v.toFixed(1)).join(',')}) r=${shape.radius}`;
  }
  return `box (${shape.min.map((v) => v.toFixed(1)).join(',')})→(${shape.max.map((v) => v.toFixed(1)).join(',')})`;
}

export interface SpatialFxSlice {
  zones: Zone[];
  /// Zone sélectionnée dans le viewer — pendant de selectedObjIndex pour
  /// les objets : c'est elle que le manipulate-mode dragge, que le clic
  /// droit vise, que le panneau reflète. Exclusion mutuelle avec la
  /// sélection objet gérée au setter (une seule intention à la fois).
  selectedZoneId: string | null;
  setSelectedZoneId: (id: string | null) => void;
  /// Contexte d'édition zone — STICKY pendant du editingSlotId des moves :
  /// c'est lui que l'inspector affiche, pas la sélection viewer (transiente).
  /// Posé automatiquement par toute sélection non-nulle ; ne s'efface que
  /// par fermeture explicite (× inspector), suppression de la zone, ou
  /// bascule vers l'édition d'un move. Le clic à vide dans le viewer
  /// n'efface QUE la sélection visuelle — on ne perd plus le fil de
  /// l'édition en regardant la scène.
  editingZoneId: string | null;
  editingModulationId: string | null;
  editingChannelObj: number | null;
  /// Récence du geste zone dans la course à l'inspector (superposition —
  /// le dernier geste délibéré gagne, rien n'est détruit dessous).
  zoneInspectSeq: number;
  modulationInspectSeq: number;
  channelInspectSeq: number;
  setEditingZoneId: (id: string | null) => void;
  modulations: ChannelModulation[];
  objectChannels: Record<number, SpatialChannels>;
  /// Paires (objet, canal) *tenues* — le programmer console pour les
  /// channels (décision owner) : badges du panneau, strip de release.
  heldChannels: Array<[number, string]>;
  /// Effets déclarés dans le graph global (nodes Zone/Velocity) — read-only,
  /// gérés via l'éditeur de graphe, pas les commandes manuelles.
  /// Lissage cinématique — miroir du backend pour persistance dans le show file
  kinematicSmoothing: number;
  refreshSpatialFx: () => Promise<void>;
  /// Crée la zone — retourne l'id stable généré côté backend : la création
  /// enchaîne immédiatement sur la sélection/inspection (create-zone-here,
  /// Add du panneau) sans deviner par géométrie.
  addZone: (params: ZoneParams) => Promise<string | null>;
  /// Remplace la zone d'identité `id` (édition en place — ordre préservé).
  /// L'id est stable contrairement à l'index qui décale à chaque suppression.
  updateZone: (id: string, params: ZoneParams) => Promise<void>;
  /// Miroir optimiste LOCAL d'une zone — aucune IPC : le write-through live
  /// (ZoneInspector) patch le store immédiatement pour que les contrôles
  /// restent réactifs pendant le drag, puis pousse au runtime debouncé
  /// (même discipline que les macros : setMacros + pushMacrosToRuntime).
  patchZoneLocal: (id: string, zone: Zone) => void;
  setEditingModulationId: (id: string | null) => void;
  setEditingChannelObj: (obj: number | null) => void;
  updateModulation: (id: string, params: ModulationParams) => Promise<void>;
  patchModulationLocal: (id: string, mod: ChannelModulation) => void;
  removeZone: (id: string) => Promise<void>;
  /// Release console — sortie du programmer sans destruction : l'entité
  /// redevient vulnérable au prochain recall. Trois niveaux : entité,
  /// ou tout le programmer (le « Clear » global).
  releaseZone: (id: string) => Promise<void>;
  releaseModulation: (id: string) => Promise<void>;
  releaseAllHeld: () => Promise<void>;
  releaseChannel: (objectIndex: number, channel: string) => Promise<void>;
  clearZones: () => Promise<void>;
  addModulation: (params: ModulationParams) => Promise<string | null>;
  removeModulation: (id: string) => Promise<void>;
  clearModulations: () => Promise<void>;
  setKinematicSmoothing: (smoothing: number) => Promise<void>;
  setSpatialChannel: (objectIndex: number, channel: string, value: number) => Promise<void>;
  clearSpatialChannel: (objectIndex: number, channel?: string) => Promise<void>;
  clearAllSpatialChannels: () => Promise<void>;
}

/// Unicité des noms de zones — l'adressage score `zone:<name>:<field>`
/// résout la première occurrence : un doublon serait une ambiguïté
/// silencieuse. Comparaison après trim (un nom différant par des espaces
/// est un piège visuel), casse significative. `excludeId` = la zone en
/// cours d'édition (elle peut garder son propre nom).
export function assertZoneNameUnique(
  zones: readonly { id: string; name: string }[],
  name: string | null | undefined,
  excludeId: string | null,
): void {
  const n = name?.trim();
  if (!n) return;
  if (zones.some((z) => z.id !== excludeId && z.name.trim() === n)) {
    throw new Error(`A zone named « ${n} » already exists — zone names must be unique (score curves address zones by name)`);
  }
}

export const createSpatialFxSlice: StateCreator<SpatialFxSlice, [], [], SpatialFxSlice> = (set, get) => ({
  zones: [],
  selectedZoneId: null,
  // Sélectionner une zone = intention de l'éditer — l'édition suit la
  // sélection à l'entrée (un seul geste), mais pas à la sortie : null
  // n'efface QUE la couche visuelle transiente. La fermeture de l'édition
  // est un acte explicite séparé (setEditingZoneId(null)).
  setSelectedZoneId: (id) =>
    set(id !== null
      ? { selectedZoneId: id, editingZoneId: id, zoneInspectSeq: nextInspectSeq() }
      : { selectedZoneId: null }),
  editingZoneId: null,
  editingModulationId: null,
  editingChannelObj: null,
  zoneInspectSeq: 0,
  channelInspectSeq: 0,
  modulationInspectSeq: 0,
  // Fermeture explicite de l'édition — emporte aussi la sélection viewer
  // (l'opérateur en a fini avec la zone) ; poser un id sélectionne au passage.
  setEditingZoneId: (id) =>
    set(id !== null
      ? { editingZoneId: id, selectedZoneId: id, zoneInspectSeq: nextInspectSeq() }
      : { editingZoneId: null, selectedZoneId: null }),
  // Même doctrine que la zone : sélectionner une modulation = intention
  // de l'éditer (un seul geste) ; la fermeture est explicite et emporte
  // la sélection visuelle.
  setEditingModulationId: (id) =>
    set(id !== null
      ? { editingModulationId: id, modulationInspectSeq: nextInspectSeq() }
      : { editingModulationId: null }),
  // Object channel — la paire (objet, canal) est sa propre clé stable ;
  // l'édition se cale sur l'objet (ses canaux listés dans l'inspector).
  setEditingChannelObj: (obj) =>
    set(obj !== null
      ? { editingChannelObj: obj, channelInspectSeq: nextInspectSeq() }
      : { editingChannelObj: null }),
  updateModulation: async (id, params) => {
    await invoke('update_channel_modulation', { id, params });
    await get().refreshSpatialFx();
  },
  patchModulationLocal: (id, mod) => {
    set({ modulations: get().modulations.map((m) => (m.id === id ? mod : m)) });
  },
  modulations: [],
  objectChannels: {},
  kinematicSmoothing: 0.5,
  heldChannels: [],

  refreshSpatialFx: async () => {
    const [zones, modulations, objectChannels, heldChannels] = await Promise.all([
      invoke<Zone[]>('list_zones').catch((e) => {
        console.error('Failed to list zones:', e);
        return [] as Zone[];
      }),
      invoke<ChannelModulation[]>('list_channel_modulations').catch((e) => {
        console.error('Failed to list modulations:', e);
        return [] as ChannelModulation[];
      }),
      invoke<Record<number, SpatialChannels>>('list_spatial_channels').catch((e) => {
        console.error('Failed to list spatial channels:', e);
        return {} as Record<number, SpatialChannels>;
      }),
      invoke<Array<[number, string]>>('list_held_channels').catch((e) => {
        console.error('Failed to list held channels:', e);
        return [] as Array<[number, string]>;
      }),
    ]);
    set({
      zones,
      modulations,
      objectChannels,
      heldChannels,
    });
  },

  addZone: async (params) => {
    // Unicité des noms (Z2) — l'adressage sémantique des courbes score
    // `zone:<name>:<field>` la suppose : un doublon rendrait la clé
    // ambiguë silencieusement. Les zones anonymes sont exemptes — elles
    // ne sont simplement pas adressables par le score.
    assertZoneNameUnique(get().zones, params.name, null);
    const id = await invoke<string>('add_zone', { params }).catch(() => null);
    await get().refreshSpatialFx();
    return typeof id === 'string' ? id : null;
  },

  updateZone: async (id, params) => {
    assertZoneNameUnique(get().zones, params.name, id);
    await invoke('update_zone', { id, params });
    await get().refreshSpatialFx();
  },

  patchZoneLocal: (id, zone) => {
    set({ zones: get().zones.map((z) => (z.id === id ? zone : z)) });
  },

  removeZone: async (id) => {
    await invoke('remove_zone', { id });
    // La zone détruite ne peut rester ni sélectionnée ni éditée — purge
    // centrale, aucun caller ne doit s'en souvenir.
    const s = get();
    if (s.selectedZoneId === id || s.editingZoneId === id) {
      set({
        selectedZoneId: s.selectedZoneId === id ? null : s.selectedZoneId,
        editingZoneId: s.editingZoneId === id ? null : s.editingZoneId,
      });
    }
    await get().refreshSpatialFx();
  },

  clearZones: async () => {
    await invoke('clear_zones');
    set({ selectedZoneId: null, editingZoneId: null });
    await get().refreshSpatialFx();
  },

  releaseZone: async (id) => {
    await invoke('release_zone', { id });
    await get().refreshSpatialFx();
  },

  releaseModulation: async (id) => {
    await invoke('release_modulation', { id });
    await get().refreshSpatialFx();
  },

  releaseAllHeld: async () => {
    await invoke('release_all_held');
    await get().refreshSpatialFx();
  },

  releaseChannel: async (objectIndex, channel) => {
    await invoke('release_channel', { objectIndex, channel });
    await get().refreshSpatialFx();
  },

  addModulation: async (params) => {
    const id = await invoke<string>('add_channel_modulation', { params }).catch(() => null);
    await get().refreshSpatialFx();
    return typeof id === 'string' ? id : null;
  },

  removeModulation: async (id) => {
    await invoke('remove_channel_modulation', { id });
    if (get().editingModulationId === id) set({ editingModulationId: null });
    await get().refreshSpatialFx();
  },

  clearModulations: async () => {
    await invoke('clear_channel_modulations');
    await get().refreshSpatialFx();
  },

  setKinematicSmoothing: async (smoothing) => {
    await invoke('set_kinematic_smoothing', { smoothing });
    set({ kinematicSmoothing: smoothing });
  },

  setSpatialChannel: async (objectIndex, channel, value) => {
    await invoke('set_spatial_channel', { objectIndex, channel, value });
    await get().refreshSpatialFx();
  },

  clearSpatialChannel: async (objectIndex, channel) => {
    await invoke('clear_spatial_channel', { objectIndex, channel: channel ?? null });
    await get().refreshSpatialFx();
  },

  clearAllSpatialChannels: async () => {
    await invoke('clear_all_spatial_channels');
    await get().refreshSpatialFx();
  },
});
