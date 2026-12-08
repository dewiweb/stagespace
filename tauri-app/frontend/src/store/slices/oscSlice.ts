import { StateCreator } from 'zustand';
import { safeInvoke as invoke } from '../../utils/tauri';
// Types générés depuis Rust via ts-rs — ne pas éditer les miroirs.
import type { Transform } from '../../types/generated/Transform';
import type { MappingDestination } from '../../types/generated/MappingDestination';
import type { OscMapping } from '../../types/generated/OscMapping';
import type { OscInStatsSnapshot } from '../../types/generated/OscInStatsSnapshot';
import type { MacroTarget } from '../../types/generated/MacroTarget';
import type { SpatialChannel } from '../../types/generated/SpatialChannel';
import type { ObjectRef } from '../../types/generated/ObjectRef';
import type { MappingSource } from '../../types/generated/MappingSource';
import type { ModParamField } from '../../types/generated/ModParamField';

export type { MappingDestination, OscMapping };
export type OscTransform = Transform;
export type OscInStats = OscInStatsSnapshot;

/// Macros spatiales pilotables par OSC IN — utilisé pour typer la sortie du
/// parser textuel (le backend valide au désérialiser).
export type { MacroTarget };

const DEFAULT_TRANSFORM: OscTransform = {
  scale: 1,
  offset: 0,
  min: null,
  max: null,
  smooth: 0,
  deadzone: 0,
};

/// Parse une destination textuelle :
/// `handler:name`, `macro:scale`, `channel:gain:3`, `position:2` —
/// un nom nu est traité comme un handler (comportement historique).
/// Cibles valides — miroirs des contrats générés MacroTarget.ts /
/// SpatialChannel.ts (tenir en phase). `speed` est volontairement absent :
/// per-move, pas global — la composition vit côté frontend (macrosSlice).
const VALID_MACRO_TARGETS = ['scale', 'shift_x', 'shift_y', 'shift_z', 'yaw', 'pitch', 'roll', 'radius_scale', 'height_offset'] as const;
const VALID_CHANNELS = ['gain', 'spread', 'distance', 'presence', 'yaw', 'aperture', 'lfe'] as const;

/// Valide une spec de destination saisie à la main — retourne un message
/// d'erreur lisible ou null si valide. Ne couvre que ce que le backend
/// rejetterait par variante d'enum inconnue (rejet IPC silencieux sinon) ;
/// le reste tombe dans le fallback handler documenté de parseDestination.
export function validateDestinationSpec(spec: string): string | null {
  const parts = spec.split(':');
  if (parts[0] === 'macro' && parts[1] && !(VALID_MACRO_TARGETS as readonly string[]).includes(parts[1])) {
    return `macro:${parts[1]} is not a merge macro — valid: ${VALID_MACRO_TARGETS.join(', ')}`;
  }
  if (parts[0] === 'channel' && parts[1] && !(VALID_CHANNELS as readonly string[]).includes(parts[1].toLowerCase())) {
    return `channel:${parts[1]} unknown — valid: ${VALID_CHANNELS.join(', ')}`;
  }
  return null;
}

export function parseDestination(spec: string): MappingDestination {
  const parts = spec.split(':');
  if (parts[0] === 'handler' && parts[1]) {
    return { kind: 'handler', name: parts[1] };
  }
  if (parts[0] === 'macro' && parts[1]) {
    return { kind: 'macro', name: parts[1] as MacroTarget };
  }
  if (parts[0] === 'channel' && parts[1] && parts[2] !== undefined) {
    const channel = (parts[1][0].toUpperCase() + parts[1].slice(1).toLowerCase()) as SpatialChannel;
    const object: ObjectRef = parts[2].startsWith('*') ? parts[2] : parseInt(parts[2], 10);
    return { kind: 'channel', channel, object };
  }
  if (parts[0] === 'position' && parts[1] !== undefined) {
    const object: ObjectRef = parts[1].startsWith('*') ? parts[1] : parseInt(parts[1], 10);
    return { kind: 'position', object };
  }
  // modparam:<rule>:<field> — pilote scale/offset/min/max d'une règle de
  // modulation cinématique, adressée par id stable ou par nom propre.
  if (parts[0] === 'modparam' && parts[1] && parts[2]) {
    const field = parts[2].toLowerCase() as ModParamField;
    if (['scale', 'offset', 'min', 'max'].includes(field)) {
      return { kind: 'modulation_param', rule: parts[1], field };
    }
  }
  return { kind: 'handler', name: spec };
}

/// Parse une transform textuelle en paires `key=value` :
/// `scale=2 offset=1 min=0 max=1 smooth=0.5 deadzone=0.1`
/// Un nombre nu est traité comme scale (ex. "x*2+1" legacy → non supporté,
/// utiliser scale=2 offset=1).
export function parseTransform(spec: string | null): OscTransform {
  if (!spec) return { ...DEFAULT_TRANSFORM };
  const t = { ...DEFAULT_TRANSFORM };
  for (const token of spec.split(/[\s,]+/).filter(Boolean)) {
    const [key, raw] = token.split('=');
    const v = parseFloat(raw);
    if (!isNaN(v) && key in t) {
      (t as Record<string, number | null>)[key] = v;
    }
  }
  return t;
}

export function describeDestination(d: MappingDestination): string {
  switch (d.kind) {
    case 'handler':
      return `handler:${d.name}`;
    case 'macro':
      return `macro:${d.name}`;
    case 'channel':
      return `channel:${d.channel}:${d.object}`;
    case 'position':
      return `position:${d.object}`;
    case 'modulation_param':
      return `modparam:${d.rule}:${d.field}`;
  }
}

export interface OscSlice {
  // OSC IN
  oscMappings: Map<string, OscMapping>;
  oscValues: Map<string, number[]>;
  setOscValues: (values: Map<string, number[]> | ((prev: Map<string, number[]>) => Map<string, number[]>)) => void;
  addOscMapping: (address: string, destination: string, transform: string | null, source?: MappingSource) => Promise<void>;
  removeOscMapping: (address: string) => Promise<void>;
  setOscMappingEnabled: (address: string, enabled: boolean) => Promise<void>;
  listOscMappings: () => Promise<Array<OscMapping>>;
  /// Re-pull backend → store UI. Nécessaire après un show load (les
  /// mappings sont restaurés côté backend directement) et au montage du
  /// panneau — sinon la liste affiche un état vide alors que les mappings
  /// restaurés sont actifs (panneau trompeur, mappings invisibles).
  refreshOscMappings: () => Promise<void>;
  getOscValue: (handler: string) => Promise<number[]>;
  getAllOscValues: () => Promise<Record<string, number[]>>;
  /// OSC learn : capture le prochain message entrant (bouge le fader)
  /// puis crée le mapping vers `destination`. null si timeout.
  learnAddOscMapping: (destination: string, transform: string | null) => Promise<string | null>;
  setOscInEnabled: (enabled: boolean) => Promise<void>;
  suppressOscIn: (durationMs: number) => Promise<void>;
}

export const createOscSlice: StateCreator<OscSlice, [], [], OscSlice> = (set, get) => ({
  oscMappings: new Map(),
  oscValues: new Map(),
  setOscValues: (values) =>
    set({ oscValues: typeof values === 'function' ? values(get().oscValues) : values }),

  addOscMapping: async (address, destination, transform, source) => {
    const mapping: OscMapping = {
      address,
      destination: parseDestination(destination),
      transform: parseTransform(transform),
      enabled: true,
      source: source ?? 'value',
    };
    await invoke('osc_add_mapping', { mapping });
    const mappings = await get().listOscMappings();
    set({ oscMappings: new Map(mappings.map((m) => [m.address, m])) });
  },

  removeOscMapping: async (address) => {
    await invoke('osc_remove_mapping', { address });
    const mappings = await get().listOscMappings();
    set({ oscMappings: new Map(mappings.map((m) => [m.address, m])) });
  },

  setOscMappingEnabled: async (address, enabled) => {
    await invoke('osc_set_mapping_enabled', { address, enabled });
    const mappings = await get().listOscMappings();
    set({ oscMappings: new Map(mappings.map((m) => [m.address, m])) });
  },

  listOscMappings: async () => {
    try {
      return await invoke('osc_list_mappings');
    } catch (e) {
      console.error('Failed to list OSC mappings:', e);
      return [];
    }
  },
  refreshOscMappings: async () => {
    const mappings = (await get().listOscMappings().catch(() => [])) ?? [];
    set({ oscMappings: new Map(mappings.map((m) => [m.address, m])) });
  },

  getOscValue: async (handler) => {
    try {
      return await invoke<number[]>('osc_get_value', { handler });
    } catch (e) {
      console.error('Failed to get OSC value:', e);
      return [];
    }
  },

  getAllOscValues: async () => {
    try {
      return await invoke<Record<string, number[]>>('osc_get_all_values');
    } catch (e) {
      console.error('Failed to get all OSC values:', e);
      return {};
    }
  },

  learnAddOscMapping: async (destination, transform) => {
    const { learnOscAddress } = await import('../../utils/oscLearn');
    const learned = await learnOscAddress();
    if (!learned) return null;
    await get().addOscMapping(learned.address, destination, transform);
    return learned.address;
  },

  setOscInEnabled: async (enabled) => {
    await invoke('osc_set_in_enabled', { enabled });
  },

  suppressOscIn: async (durationMs) => {
    await invoke('osc_suppress_in', { durationMs });
  },
});
