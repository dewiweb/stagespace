import { StateCreator } from 'zustand';
import type { Edge } from '@xyflow/react';
import type { GraphNode } from '../../components/nodeParamSchema';
import { safeInvoke as invoke, silentCatch } from '../../utils/tauri';
import { safeSetItem, safeParseStoredJson } from '../../utils/safeStorage';
import {
  SYNC_CLIENT_ID,
  markPushed,
  markApplied,
  isDuplicateSyncContent,
  envelopeComparable,
  beginApply,
  endApply,
  canonScore,
  markScoreSynced,
  hasDeferredSections,
  markSectionsDeferred,
  clearDeferredSections,
} from '../../utils/showSyncState';
import {
  diffSections,
  partitionSections,
  keysOfSections,
  type SectionId,
} from '../../utils/syncSections';
import { toast } from '../../utils/toast-helpers';
import type { MoveSlot } from './moveSlotsSlice';
import { normalizeSlot, saveSlotsToStorage } from './moveSlotsSlice';
import { backfillOscIndexes, saveSetlistToStorage } from './moveSlotsTypes';
import type { CueData } from '../useCuelistStore';
import type { HolProject } from '../types/index';
import type { OscMapping } from '../../types/generated/OscMapping';
import type { MacrosState } from './macrosSlice';
import { MACRO_NEUTRAL } from './macrosSlice';
import type {
  Zone,
  ZoneParams,
  ChannelModulation,
  ModulationParams,
  SpatialChannels,
} from './spatialFxSlice';

export interface PersistenceSlice {
  // Persistence (localStorage)
  saveGraph: (name: string) => Promise<void>;
  loadGraph: (name: string) => Promise<void>;
  deleteGraph: (name: string) => Promise<void>;
  listGraphs: () => Promise<string[]>;

  // Persistence sur disque (Tauri IPC) — .hfg = show complet depuis v2
  /// silent : écriture interne (autosave) — ne devient ni le chemin
  /// courant ni un recent, et ne nettoie pas le dirty flag.
  saveGraphToFile: (filePath: string, opts?: { silent?: boolean }) => Promise<void>;
  loadGraphFromFile: (filePath: string) => Promise<void>;
  /// Applique une enveloppe show déjà chargée (welcome screen, tests) —
  /// même chemin que loadGraphFromFile sans la lecture fichier.
  /// `skipSnapshotPush` : apply depuis un pair (sync) — ne pas repousser
  /// le snapshot qu'on vient de recevoir (écho).
  loadShowEnvelope: (envelope: ShowFileEnvelope, opts?: { skipSnapshotPush?: boolean }) => Promise<void>;
  /// Récupère le snapshot du show hébergé par le backend (remote UI) —
  /// `quiet` pour l'auto-pull au boot (pas de toast "rien à récupérer").
  pullShowFromHost: (opts?: { quiet?: boolean }) => Promise<boolean>;
}

// Le slice accède aux autres slices via get() — type étendu du store
type PersistenceStore = PersistenceSlice & {
  refreshOscMappings?: () => Promise<void>;
  nodes: GraphNode[];
  edges: Edge[];
  movements: { id: string }[];
  moveSlots: MoveSlot[];
  setlistOrder: string[];
  currentSetlistIndex: number;
  editingSlotId: string | null;
  holProject: HolProject | null;
  manualOscIds: number[];
  manualPositions: Record<number, [number, number, number]>;
  selectedTrackIds: Set<number>;
  oscAddress: string;
  oscPort: number;
  oscProfile: string;
  oscInPort: number;
  refWidth: string;
  refDepth: string;
  refHeight: string;
  setReferenceDims: (dims: { width?: string; depth?: string; height?: string }) => Promise<void>;
  zones: Zone[];
  modulations: ChannelModulation[];
  objectChannels: Record<number, SpatialChannels>;
  kinematicSmoothing: number;
  macros: MacrosState;
  refreshSpatialFx: () => Promise<void>;
  pushMacrosToRuntime: () => Promise<void>;
  // Internes undo — reset au load (l'historique pointait sur l'ancien show).
  _history: Array<{ nodes: GraphNode[]; edges: Edge[] }>;
  _historyIndex: number;
  canUndo: boolean;
  canRedo: boolean;
  // Fourni par la composition useGraphStore — baseline posée en fin de load.
  pushHistory?: () => void;
};

// ─── Enveloppe .hfg ───
// v0 : fichier brut {nodes, edges} (avant versioning)
// v1 : enveloppe {format: 'stagespace-graph', nodes, edges} — graphe seul
// v2 : enveloppe {format: 'stagespace-show', ...} — show complet :
//      graphe édité + graphe global + slots + setlist + cues + config OSC +
//      spatial FX + tracks (.hol / manuels)
const SHOW_FILE_FORMAT = 'stagespace-show';
const SHOW_FILE_VERSION = 2;

/// Construit l'enveloppe v2 du show courant — partagée entre
/// saveGraphToFile (export .hfg) et la sync remote (push snapshot).
/// Exportée pour utils/showSync.ts (pas de cycle : elle ne lit que
/// l'état passé en paramètre).
export async function buildShowEnvelope(s: PersistenceStore): Promise<ShowFileEnvelope> {
  // Le graphe global et les cues vivent dans des stores séparés —
  // import dynamique pour éviter les cycles d'import.
  const { useGlobalGraphStore } = await import('../useGlobalGraphStore');
  const { useSignalGraphStore } = await import('../useSignalGraphStore');
  const { useCuelistStore } = await import('../useCuelistStore');
  const { useScoreStore } = await import('../useScoreStore');
  const globalStore = useGlobalGraphStore.getState();
  const signalStore = useSignalGraphStore.getState();
  const cueStore = useCuelistStore.getState();
  const scoreStore = useScoreStore.getState();

  // OSC IN mappings : sérialisables — sinon ils sont perdus au load.
  let oscMappings: OscMapping[] | undefined;
  try {
    oscMappings = await invoke<OscMapping[]>('osc_list_mappings');
  } catch (e) {
    console.error('[buildShowEnvelope] osc_list_mappings failed:', e);
    toast.warning(`OSC IN mappings not saved — list failed: ${e}`);
  }

  // Poses — backend-owned : fetch pour la section enveloppe (pattern
  // oscMappings — la source de vérité est le backend, pas le store UI).
  let poses: import('../../types/generated/Pose').Pose[] | undefined;
  try {
    poses = await invoke<import('../../types/generated/Pose').Pose[]>('pose_list');
  } catch (e) {
    console.error('[buildShowEnvelope] pose_list failed:', e);
    toast.warning(`Poses not saved — list failed: ${e}`);
  }

  return {
    format: SHOW_FILE_FORMAT,
    version: SHOW_FILE_VERSION,
    savedAt: Date.now(),
    nodes: s.nodes,
    edges: s.edges,
    globalGraph: { nodes: globalStore.nodes, edges: globalStore.edges },
    // Copie canonique du graphe global — JAMAIS le buffer d'édition,
    // qui peut contenir la modulation d'un slot si l'utilisateur est en
    // contexte per-move au moment du save (corruption B6 : les cibles
    // `param:` d'un graphe de move sont incompilables en scope global).
    signalGraph: { nodes: signalStore.global.nodes, edges: signalStore.global.edges },
    // Strip runtime state : movementId n'a de sens que pendant la session —
    // un slot rechargé afficherait un fantôme "playing".
    slots: s.moveSlots.map((sl) => ({ ...sl, movementId: null })),
    setlistOrder: s.setlistOrder,
    currentSetlistIndex: s.currentSetlistIndex,
    editingSlotId: s.editingSlotId,
    cues: cueStore.cues,
    /// Score timeline (S2/S3) — document du séquenceur : clips +
    /// overrides de lanes (laneStates — les lanes elles-mêmes sont
    /// dérivées des track_ids patchés, non persistées).
    score: {
      laneStates: scoreStore.laneStates,
      clips: scoreStore.clips,
      durationMs: scoreStore.durationMs,
      loopStartMs: scoreStore.loopStartMs,
      loopEndMs: scoreStore.loopEndMs,
      globalFxCurves: scoreStore.globalFxCurves,
      modulationCurves: scoreStore.modulationCurves,
      objectCurves: scoreStore.objectCurves,
      spatialFxCurves: scoreStore.spatialFxCurves,
      curveEndModes: scoreStore.curveEndModes,
      markers: scoreStore.markers,
      // Arrangement poly-temporel — les lectures parallèles font
      // partie de la composition (positions exclues : transport).
      cursors: scoreStore.scoreCursors.map((c) => ({ id: c.id, clockRate: c.clockRate })),
    },
    oscMappings,
    poses,
    macros: s.macros,
    referenceVenue: (() => {
      const w = parseFloat(s.refWidth), d = parseFloat(s.refDepth), h = parseFloat(s.refHeight);
      return [w, d, h].every((v) => Number.isFinite(v) && v > 0)
        ? { width: w, depth: d, height: h }
        : undefined;
    })(),
    osc: {
      oscAddress: s.oscAddress,
      oscPort: s.oscPort,
      oscProfile: s.oscProfile,
      oscInPort: s.oscInPort,
    },
    spatialFx: {
      zones: s.zones,
      modulations: s.modulations,
      objectChannels: s.objectChannels,
      kinematicSmoothing: s.kinematicSmoothing,
    },
    tracks: {
      holProject: s.holProject,
      manualOscIds: s.manualOscIds,
      manualPositions: s.manualPositions,
      selectedTrackIds: Array.from(s.selectedTrackIds),
    },
  };
}

interface OscConfigData {
  oscAddress: string;
  oscPort: number;
  oscProfile: string;
  oscInPort: number;
}

interface TracksData {
  holProject: HolProject | null;
  manualOscIds: number[];
  manualPositions: Record<number, [number, number, number]>;
  selectedTrackIds: number[];
}

interface SpatialFxData {
  zones: Zone[];
  modulations: ChannelModulation[];
  objectChannels: Record<number, SpatialChannels>;
  kinematicSmoothing?: number;
}

export interface ShowFileEnvelope {
  format?: string;
  version?: number;
  savedAt?: number;
  // Graphe édité — top-level pour compat v0/v1
  nodes: GraphNode[];
  edges: Edge[];
  // v2 : show complet
  globalGraph?: { nodes: GraphNode[]; edges: Edge[] };
  /// Graph de modulation global (domaine signal → deltas de macros)
  signalGraph?: { nodes: GraphNode[]; edges: Edge[] };
  slots?: MoveSlot[];
  setlistOrder?: string[];
  currentSetlistIndex?: number;
  editingSlotId?: string | null;
  cues?: CueData[];
  /// Document du score timeline (S2) — pistes + clips (refs).
  score?: import('../useScoreStore').ScoreDoc;
  osc?: OscConfigData;
  spatialFx?: SpatialFxData;
  tracks?: TracksData;
  oscMappings?: OscMapping[];
  /// Poses — presets de positions nommés (P1, docs/position-presets-design.md).
  poses?: import('../../types/generated/Pose').Pose[];
  macros?: MacrosState;
  /// Géométrie de référence (A-VENUE) — la boîte pour laquelle le show
  /// a été composé, en mètres. Voyage avec le show : c'est ce qui permet
  /// l'adaptation automatique dans une salle différente. Absent dans
  /// les shows legacy → la référence courante est conservée (adaptation
  /// identité si égale à la salle — comportement 1.0 inchangé).
  referenceVenue?: { width: number; depth: number; height: number };
}

/// Valide l'enveloppe et retourne la version effective (0 = legacy brut).
/// Un `format` présent mais inconnu est REJETÉ (typo/format futur) — sinon il
/// serait traité en v0 et cues/slots/FX seraient silencieusement droppés.
function validateShowFile(raw: ShowFileEnvelope): number {
  if (!raw || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) {
    throw new Error('Invalid show file: missing nodes/edges');
  }
  if (raw.format !== undefined) {
    if (raw.format !== SHOW_FILE_FORMAT && raw.format !== 'stagespace-graph') {
      throw new Error(`Unrecognized show file format '${raw.format}'`);
    }
    if (raw.format === SHOW_FILE_FORMAT && raw.version === undefined) {
      throw new Error('Show file is missing its version field');
    }
    const v = raw.version ?? 0;
    if (v > SHOW_FILE_VERSION) {
      throw new Error(
        `Show file version ${v} is newer than supported (${SHOW_FILE_VERSION}) — update the app`,
      );
    }
    return v;
  }
  return 0; // legacy brut — accepté tel quel
}

/// Sections v2 : si présentes, elles doivent être des tableaux — sinon elles
/// seraient stockées verbatim et casseraient plus tard dans `.map`.
function validateSections(raw: ShowFileEnvelope) {
  const arrays: Array<[string, unknown]> = [
    ['slots', raw.slots],
    ['cues', raw.cues],
    ['setlistOrder', raw.setlistOrder],
    ['oscMappings', raw.oscMappings],
    ['poses', raw.poses],
  ];
  for (const [name, v] of arrays) {
    if (v !== undefined && !Array.isArray(v)) {
      throw new Error(`Invalid show file: '${name}' must be an array`);
    }
  }
  if (raw.tracks !== undefined && (typeof raw.tracks !== 'object' || raw.tracks === null)) {
    throw new Error("Invalid show file: 'tracks' must be an object");
  }
  if (raw.referenceVenue !== undefined && (typeof raw.referenceVenue !== 'object' || raw.referenceVenue === null)) {
    throw new Error("Invalid show file: 'referenceVenue' must be an object");
  }
  if (raw.spatialFx !== undefined && (typeof raw.spatialFx !== 'object' || raw.spatialFx === null)) {
    throw new Error("Invalid show file: 'spatialFx' must be an object");
  }
}

// ─── Conversions pour le restore des spatial FX ───

/// Zone (état backend) → ZoneParams (payload add_zone) — chemin MACHINE :
/// le replay au load passe `hold: false` explicitement, sinon le défaut
/// console toucher = tenir marquerait toutes les zones restaurées comme
/// tenues et bloquerait les recalls suivants.
function zoneToParams(z: Zone): ZoneParams {
  const channels: Record<string, number> = {};
  for (const [k, v] of Object.entries(z.channels ?? {})) {
    if (typeof v === 'number') channels[k] = v;
  }
  if (z.shape.shape === 'sphere') {
    return {
      shape: 'sphere',
      a: z.shape.center,
      radius: z.shape.radius,
      falloff: z.falloff,
      channels,
      objects: z.objects ?? null,
      effect: z.effect ?? null,
      hold: false,
      id: z.id ?? null,
      name: z.name ?? null,
    };
  }
  return {
    shape: 'box',
    a: z.shape.min,
    b: z.shape.max,
    falloff: z.falloff,
    channels,
    objects: z.objects ?? null,
    effect: z.effect ?? null,
    hold: false,
    id: z.id ?? null,
    name: z.name ?? null,
  };
}

const MOD_SOURCE_TO_WIRE: Record<string, ModulationParams['source']> = {
  Speed: 'speed',
  Acceleration: 'accel',
  Jerk: 'jerk',
  AngularSpeed: 'angvel',
};

/// ChannelModulation (état backend) → ModulationParams (payload add_channel_modulation)
function modulationToParams(m: ChannelModulation): ModulationParams {
  return {
    source: MOD_SOURCE_TO_WIRE[m.source] ?? 'speed',
    channel: m.channel.toLowerCase(),
    scale: m.scale,
    offset: m.offset,
    min: m.min,
    max: m.max,
    object_index: m.object,
    listener: m.listener ?? null,
    hold: false,
    id: m.id ?? null,
    name: m.name ?? null,
  };
}

/// Appliers sélectifs des sections live-safe en cours de jeu (tranche B —
/// docs/design/sync-section-aware.md). Miroir strict de loadShowEnvelope
/// section par section, avec les adaptations jeu-en-cours :
///
/// - cues : currentCueIndex n'est PAS touché — c'est l'état d'exécution
///   de l'opérateur local (cue armée) ; le réinitialiser en plein show
///   serait exactement le genre de disruption que la tranche proscrit ;
/// - slots : pas de projection éditeur (setCurrent) — re-projeter en jeu
///   arracherait le travail d'édition local ; les slots eux-mêmes sont
///   de la pure donnée (les moves en cours portent leur copie de graphe,
///   seuls les tirages futurs voient la nouvelle définition — comme une
///   édition live) ; la projection converge au prochain apply idle ;
/// - score : setScoreDoc SEUL — jamais stopScore (le transport continue),
///   jamais restoreScoreCursors (arrangement poly-temporel, convergé au
///   silence) ; le backend est DÉJÀ convergent — c'est le client éditeur
///   qui hot-swap la timeline à l'édition, l'apply distant n'a besoin
///   que du document pour la vue et la lecture future ;
/// - poses : remplacement backend — les poses sont de la donnée passive,
///   les goto en vol portent déjà leurs cibles ;
/// - editor : état d'affichage atelier pur, zéro impact playback.
///
/// La migration Z2 n'est PAS re-jouée ici : elle concerne les fichiers
/// legacy — une enveloppe de sync est produite par un pair qui tourne
/// sous la même version de l'app, donc déjà migrée.
async function applyLiveSafeSections(
  set: (partial: Partial<PersistenceStore>) => void,
  snap: ShowFileEnvelope,
  sections: ReadonlySet<SectionId>,
) {
  const raw = snap;

  if (sections.has('editor')) {
    if (raw.nodes) set({ nodes: raw.nodes as GraphNode[], edges: (raw.edges ?? []) as Edge[] });
  }

  if (sections.has('slots') && raw.slots) {
    const slots = backfillOscIndexes(raw.slots.map(normalizeSlot));
    const setlistOrder = raw.setlistOrder ?? slots.map((sl) => sl.id);
    set({
      moveSlots: slots,
      setlistOrder,
      currentSetlistIndex: raw.currentSetlistIndex ?? -1,
      editingSlotId: raw.editingSlotId ?? null,
    });
    saveSlotsToStorage(slots);
    saveSetlistToStorage(setlistOrder);
  }

  if (sections.has('cues') && raw.cues) {
    const { useCuelistStore } = await import('../useCuelistStore');
    useCuelistStore.setState({ cues: raw.cues });
    useCuelistStore.getState().saveToStorage();
  }

  if (sections.has('score') && 'score' in raw) {
    const { useScoreStore } = await import('../useScoreStore');
    useScoreStore.getState().setScoreDoc(raw.score);
  }

  if (sections.has('poses') && raw.poses !== undefined) {
    try {
      await invoke('pose_replace_all', { poses: raw.poses });
      const { usePoseStore } = await import('../usePoseStore');
      await usePoseStore.getState().refreshPoses();
    } catch (e) {
      console.error('Failed to restore poses (sync):', e);
      toast.error(`Synced but poses restore failed: ${e}`);
    }
  }
}

export const createPersistenceSlice: StateCreator<PersistenceStore, [], [], PersistenceSlice> = (set, get) => ({
  saveGraph: async (name) => {
    const { nodes, edges } = get();
    const graphData = { nodes, edges, timestamp: Date.now() };
    safeSetItem(`stagespace_graph_${name}`, JSON.stringify(graphData));
  },

  loadGraph: async (name) => {
    const key = `stagespace_graph_${name}`;
    let exists = false;
    try {
      exists = typeof localStorage !== 'undefined' && localStorage.getItem(key) !== null;
    } catch {
      // localStorage indisponible (mode privé, quota) — traité comme absent
    }
    if (!exists) throw new Error(`Graph "${name}" not found`);
    const graphData = safeParseStoredJson<{ nodes: GraphNode[]; edges: Edge[] } | null>(key, null);
    if (!graphData) throw new Error(`Graph "${name}" is corrupted (backup saved)`);
    set({ nodes: graphData.nodes, edges: graphData.edges });
  },

  deleteGraph: async (name) => {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(`stagespace_graph_${name}`);
  },

  listGraphs: async () => {
    if (typeof localStorage === 'undefined') return [];
    return Object.keys(localStorage)
      .filter((k) => k.startsWith('stagespace_graph_'))
      .map((k) => k.replace('stagespace_graph_', ''));
  },

  saveGraphToFile: async (filePath, opts) => {
    const envelope = await buildShowEnvelope(get());
    try {
      await invoke('save_graph_to_file', { filePath, graphJson: envelope });
    } catch (e) {
      console.error('Failed to save show file:', e);
      throw e;
    }
    // Snapshot backend : les UIs distantes (remote UI) récupèrent le show
    // via get_show_snapshot + l'event show-state-changed — sans ça elles
    // démarrent sur un store vide. Non bloquant : l'échec ne doit pas
    // gâcher un save réussi. markPushed seulement si le push a réussi —
    // sinon le marqueur "déjà poussé" bloquerait tout sync futur.
    await invoke('set_show_snapshot', { clientId: SYNC_CLIENT_ID, envelope })
      .then(() => markPushed(envelopeComparable(envelope)))
      .catch(silentCatch);
    // Document synchronisé avec le fichier — clean + recent (sauf
    // écriture interne type autosave : pas le vrai chemin du show).
    if (!opts?.silent) {
      const { useSessionStore } = await import('../useSessionStore');
      useSessionStore.getState().markClean(filePath);
    }
  },

  loadGraphFromFile: async (filePath) => {
    // Live-safety : refuser avant l'IPC — pas de lecture fichier inutile.
    if (get().movements.length > 0) {
      toast.warning('Cannot load a show during playback — stop all moves first.');
      throw new Error('Cannot load show during playback');
    }
    // Prise recorder en cours : le load remplacerait slots/cues que les
    // entries accumulées référencent (refs vivantes) — la matérialisation
    // écrirait des refs mortes dans le nouveau show, et la prise serait
    // corrompue sans même un toast. Refus net : l'opérateur clôt la prise
    // d'abord (⏹ — la matérialisation écrit dans le show EN COURS).
    const { useRecorderStore } = await import('../useRecorderStore');
    if (useRecorderStore.getState().scoreRecording) {
      toast.warning('Cannot load a show while recording — close the take first (⏹).');
      throw new Error('Cannot load show while recording');
    }
    const raw = await invoke<ShowFileEnvelope>('load_graph_from_file', { filePath });
    // Fichier legacy antérieur au séquenceur — pas de section score :
    // la vérité du fichier prime, le score courant est remplacé par un
    // document vide (distinction S8 : ici l'absence signifie « vide »,
    // pas « inconnu » comme dans la sync).
    if (!('score' in raw)) {
      const { emptyScoreDoc } = await import('../useScoreStore');
      raw.score = emptyScoreDoc();
    }
    await get().loadShowEnvelope(raw);
    const { useSessionStore } = await import('../useSessionStore');
    useSessionStore.getState().markClean(filePath);
  },

  loadShowEnvelope: async (raw, opts) => {
    // Live-safety : charger un show remplace slots, cues, config OSC et
    // spatial FX — refuser pendant le playback plutôt que corrompre
    // l'état de moves en cours.
    if (get().movements.length > 0) {
      toast.warning('Cannot load a show during playback — stop all moves first.');
      throw new Error('Cannot load show during playback');
    }
    // Prise recorder en cours : le load remplacerait slots/cues que les
    // entries accumulées référencent (refs vivantes) — la matérialisation
    // écrirait des refs mortes dans le nouveau show, et la prise serait
    // corrompue sans même un toast. Refus net : l'opérateur clôt la prise
    // d'abord (⏹ — la matérialisation écrit dans le show EN COURS).
    const { useRecorderStore } = await import('../useRecorderStore');
    if (useRecorderStore.getState().scoreRecording) {
      toast.warning('Cannot load a show while recording — close the take first (⏹).');
      throw new Error('Cannot load show while recording');
    }

    const version = validateShowFile(raw);
    validateSections(raw);

    // Undo reset : l'historique pointe sur l'ancien show — un Ctrl+Z après
    // load réinjecterait le graphe d'avant-load dans le nouveau (et
    // l'autosave le pousserait en live).
    set({
      _history: [],
      _historyIndex: -1,
      canUndo: false,
      canRedo: false,
    });

    // v0/v1 : graphe seul — comportement historique
    set({ nodes: raw.nodes, edges: raw.edges });
    if (version < 2) return;

    // ── Restore complet (v2) ──
    const { useGlobalGraphStore } = await import('../useGlobalGraphStore');
    const { useCuelistStore } = await import('../useCuelistStore');

    // Z2 — migration des nodes Zone/Velocity vers la collection nommée.
    // Preprocessing du document AVANT tout restore, sur TOUTES les copies
    // du graphe : le graphe global top-level, les snapshots de cues (qui
    // répliquent le graphe au capture — sinon un recall restaurerait les
    // nodes et l'extraction backend dupliquerait les effets migrés) et les
    // clips postGraph/modGraph du score. Déduplication par node id : le
    // même node répliqué dans N copies n'est migré qu'une fois (première
    // occurrence gagnante, top-level d'abord). Sauvegarder après ce load
    // fige la migration. L'extraction backend reste en place pour les
    // graphes non migrés (retrait Z3 — design-note-zones-first-class §4).
    {
      const { migrateGlobalGraphEffects, zoneParamsToStructural, modulationParamsToStructural } =
        await import('../../utils/zoneNodeMigration');
      const oscIds: number[] =
        raw.tracks?.holProject?.tracks?.map((t: { id: number }) => t.id) ??
        raw.tracks?.manualOscIds ??
        get().manualOscIds;
      const seenNodeIds = new Set<string>();
      const dedupedZones: import('./spatialFxSlice').ZoneParams[] = [];
      const dedupedMods: import('./spatialFxSlice').ModulationParams[] = [];
      const descriptions = new Set<string>();

      // Migre un conteneur graphe — retourne la copie nettoyée, ou null si
      // rien à migrer. Les entités sont dédupliquées par node id dans les
      // accumulateurs partagés.
      const migrateContainer = (
        nodes: readonly unknown[],
        edges: readonly unknown[],
      ): { nodes: unknown[]; edges: unknown[] } | null => {
        const mig = migrateGlobalGraphEffects(
          nodes as import('../../components/nodeParamSchema').GraphNode[],
          edges as import('@xyflow/react').Edge[],
          oscIds,
        );
        if (mig.migratedDescriptions.length === 0) return null;
        mig.zones.forEach((z, i) => {
          const nid = mig.zoneNodeIds[i];
          if (!seenNodeIds.has(nid)) {
            seenNodeIds.add(nid);
            dedupedZones.push(z);
          }
        });
        mig.modulations.forEach((m, i) => {
          const nid = mig.modulationNodeIds[i];
          if (!seenNodeIds.has(nid)) {
            seenNodeIds.add(nid);
            dedupedMods.push(m);
          }
        });
        mig.migratedDescriptions.forEach((d) => descriptions.add(d));
        return { nodes: mig.nodes, edges: mig.edges };
      };

      // 1. Graphe global top-level — la copie de référence, migrée en premier.
      if (raw.globalGraph?.nodes) {
        const cleaned = migrateContainer(raw.globalGraph.nodes, raw.globalGraph.edges ?? []);
        if (cleaned) raw.globalGraph = { nodes: cleaned.nodes as never, edges: cleaned.edges as never };
      }
      // 2. Copies embarquées dans les snapshots de cues.
      for (const cue of raw.cues ?? []) {
        const gg = cue.global_graph as { nodes?: unknown[]; edges?: unknown[] } | null | undefined;
        if (gg?.nodes) {
          const cleaned = migrateContainer(gg.nodes, gg.edges ?? []);
          if (cleaned) {
            (cue as { global_graph?: unknown }).global_graph = { ...gg, nodes: cleaned.nodes, edges: cleaned.edges };
          }
        }
      }
      // 3. Clips postGraph/modGraph du document score.
      for (const clip of raw.score?.clips ?? []) {
        const ref = clip.ref as { type?: string; graph?: { nodes?: unknown[]; edges?: unknown[] } };
        if ((ref?.type === 'postGraph' || ref?.type === 'modGraph') && ref.graph?.nodes) {
          const cleaned = migrateContainer(ref.graph.nodes, ref.graph.edges ?? []);
          if (cleaned) ref.graph = { ...ref.graph, nodes: cleaned.nodes, edges: cleaned.edges };
        }
      }

      if (dedupedZones.length > 0 || dedupedMods.length > 0) {
        const fx = raw.spatialFx ?? { zones: [], modulations: [], objectChannels: {} };
        // Conversion en formes structurelles backend — le replay (step 6)
        // attend Zone/ChannelModulation, pas les payloads IPC.
        fx.zones = [...fx.zones, ...dedupedZones.map(zoneParamsToStructural)];
        fx.modulations = [...fx.modulations, ...dedupedMods.map(modulationParamsToStructural)];
        raw.spatialFx = fx;
      }
      if (descriptions.size > 0) {
        console.error('Z2 migration:', [...descriptions].join(' ; '));
        const n = dedupedZones.length + dedupedMods.length;
        toast.warning(
          `${n} graph Zone/Velocity node${n > 1 ? 's' : ''} migrated to the named collection — save the show to keep the migration`,
        );
      }
    }

    // 1. Tracks — source de vérité des positions/IDs (origins, preview 3D).
    //    L'effet pushGlobalOscIds réagit au changement d'état automatiquement.
    //    Une section vide (artefact `tracks: []`, ou objet sans holProject ni
    //    manualOscIds) n'est PAS une venue vide explicite : elle ne dit rien
    //    sur la venue — on conserve celle en place au lieu de l'effacer
    //    (U2 — charger un show sans venue ne doit pas invalider tous les
    //    track_index d'un coup).
    if (raw.tracks) {
      const carriesVenue =
        raw.tracks.holProject != null || (raw.tracks.manualOscIds?.length ?? 0) > 0;
      if (carriesVenue) {
        set({
          holProject: raw.tracks.holProject ?? null,
          manualOscIds: raw.tracks.manualOscIds ?? [],
          manualPositions: raw.tracks.manualPositions ?? {},
          selectedTrackIds: new Set(raw.tracks.selectedTrackIds ?? []),
        });
      }
    }

    // 2. Slots + setlist + slot en édition — persistés comme d'habitude.
    //    normalizeSlot backfill les champs ajoutés après coup (un .hfg écrit
    //    par une ancienne version n'a pas fadeIn/assignments/audioMods…).
    if (raw.slots) {
      // backfillOscIndexes — les .hfg legacy (et tous les shows exemples
      // livrés) n'ont pas d'oscIndex : normalizeSlot défaut à 0 et le
      // numéro affiché sur le pad ne résout plus dans doSolo/doSlot
      // (« Slot 'n' not found », R1). Même règle que le boot localStorage.
      const slots = backfillOscIndexes(raw.slots.map(normalizeSlot));
      const setlistOrder = raw.setlistOrder ?? slots.map((sl) => sl.id);
      set({
        moveSlots: slots,
        setlistOrder,
        currentSetlistIndex: raw.currentSetlistIndex ?? -1,
        editingSlotId: raw.editingSlotId ?? null,
      });
      // F5 — projeter le slot édité dans le move editor. L'enveloppe
      // restaure editingSlotId à nu : sans projection, `current` garde le
      // move par défaut (« Untitled move ») — l'Inspector titre faux au-
      // dessus du bon nom de slot, et tout edit write-through écrirait
      // les valeurs du move par défaut dans le slot restauré.
      const editing = raw.editingSlotId
        ? slots.find((sl) => sl.id === raw.editingSlotId)
        : undefined;
      if (editing) {
        const { useMoveEditorStore } = await import('../useMoveEditorStore');
        const { slotToAnimation } = await import('./moveSlotsTypes');
        useMoveEditorStore.getState().setCurrent(slotToAnimation(editing));
      }
      saveSlotsToStorage(slots);
      // Mirror setlist — sans lui l'ordre du show chargé est perdu au
      // reload de page alors que le manuel le documente survivant (R3).
      saveSetlistToStorage(setlistOrder);
    }

    // 3. Cues — frontend-owned (localStorage), juste à restaurer
    if (raw.cues) {
      useCuelistStore.setState({ cues: raw.cues, currentCueIndex: -1 });
      useCuelistStore.getState().saveToStorage();
    }

    // 3b. Score timeline (S2) — document frontend : pistes + clips.
    //     Le transport backend est arrêté AVANT de remplacer le doc :
    //     un score qui ne jouerait que des courbes (aucun move) passerait
    //     le garde `movements.length` et continuerait d'écrire sur le
    //     nouveau show. `stop` est idempotent — safe même arrêté.
    const { useScoreStore } = await import('../useScoreStore');
    useScoreStore.getState().stopScore();
    // S8 — clé absente ≠ clé vide : un client qui n'a jamais connu le
    // score (boot avant tout pull/load — le doc ne persiste pas en
    // localStorage) l'OMET de son enveloppe plutôt que de pousser un
    // vide empoisonné. À la réception, une clé absente ne touche pas la
    // partition courante ; une clé vide explicite reste un vrai effacement.
    // Les fichiers legacy sans section score sont normalisés en vide
    // explicite par loadGraphFromFile (la vérité du fichier prime).
    if ('score' in raw) {
      useScoreStore.getState().setScoreDoc(raw.score);
      // Arrangement poly-temporel (PT4) — remplacement atomique backend.
      // Les shows legacy sans champ `cursors` restaurent un arrangement
      // vide : les curseurs de la session sont retirés (le document est
      // la vérité de la composition, pas la session).
      await useScoreStore.getState().restoreScoreCursors(raw.score?.cursors ?? []);
    }

    // 3b. OSC IN mappings — clear + replay (le fichier remplace l'état).
    //     Rollback sur l'état précédent si le replay échoue à mi-parcours :
    //     un clear réussi suivi d'un add en échec laisserait sinon des
    //     mappings partiels silencieusement.
    // Géométrie de référence — restaurée AVANT tout push de config :
    // setReferenceDims re-dérive le scale et le pousse au backend.
    // Absente (legacy) → la référence courante reste, comportement inchangé.
    if (raw.referenceVenue !== undefined) {
      const rv = raw.referenceVenue;
      if ([rv.width, rv.depth, rv.height].every((v) => Number.isFinite(v) && v > 0)) {
        await get().setReferenceDims({
          width: String(rv.width),
          depth: String(rv.depth),
          height: String(rv.height),
        });
      }
    }
    if (raw.oscMappings !== undefined) {
      const prevMappings: OscMapping[] = await invoke<OscMapping[]>('osc_list_mappings').catch(() => []);
      try {
        await invoke('osc_clear_mappings');
        for (const m of raw.oscMappings) {
          await invoke('osc_add_mapping', { mapping: m });
        }
      } catch (e) {
        console.error('Failed to restore OSC IN mappings:', e);
        try {
          await invoke('osc_clear_mappings');
          for (const m of prevMappings) {
            await invoke('osc_add_mapping', { mapping: m });
          }
        } catch (rbErr) {
          console.error('OSC mappings rollback failed:', rbErr);
        }
        toast.error(`Show loaded but OSC IN mappings restore failed: ${e}`);
      }
    } else {
      // Section absente du fichier = état vide pour ce show — sinon les
      // mappings de l'ancien show resteraient actifs en silence (leak).
      await invoke('osc_clear_mappings').catch(silentCatch);
    }
    // Le restore écrit directement dans le backend — sans re-pull, le
    // panneau OSC IN afficherait « No mappings yet » alors que les
    // mappings restaurés sont actifs.
    await get().refreshOscMappings?.();

    // 3b-pose. Poses — contenu de show backend-owned : remplacement
    //     atomique de la table (une seule commande — pas de risque de
    //     restauration partielle à mi-parcours). Section absente = table
    //     vide, comme les mappings : les poses de l'ancien show ne
    //     survivent pas en silence au changement de show.
    try {
      await invoke('pose_replace_all', { poses: raw.poses ?? [] });
      const { usePoseStore } = await import('../usePoseStore');
      await usePoseStore.getState().refreshPoses();
    } catch (e) {
      console.error('Failed to restore poses:', e);
      toast.error(`Show loaded but poses restore failed: ${e}`);
    }

    // 3c. Macros globales — restore frontend + push backend. Sur échec du
    //     push, revert le frontend pour rester aligné avec le backend.
    if (raw.macros) {
      const prevMacros = get().macros;
      set({ macros: { ...get().macros, ...raw.macros } });
      try {
        await get().pushMacrosToRuntime?.();
      } catch (e) {
        console.error('Failed to push restored macros:', e);
        set({ macros: prevMacros });
        await get().pushMacrosToRuntime?.().catch(silentCatch);
        toast.error(`Show loaded but macros failed to apply: ${e}`);
      }
    } else {
      // Pas de section macros dans le fichier → macros neutres : une
      // macro résiduelle de l'ancien show transformerait encore la sortie.
      set({ macros: { ...MACRO_NEUTRAL } });
      try {
        await get().pushMacrosToRuntime?.();
      } catch (e) {
        console.error('Failed to reset macros on show load:', e);
      }
    }

    // 4. Config OSC — set direct + push backend (playback déjà exclu).
    //    Rollback frontend + backend sur échec pour éviter la divergence.
    if (raw.osc) {
      const prevOsc = {
        oscAddress: get().oscAddress,
        oscPort: get().oscPort,
        oscProfile: get().oscProfile,
        oscInPort: get().oscInPort,
      };
      set({
        oscAddress: raw.osc.oscAddress,
        oscPort: raw.osc.oscPort,
        oscProfile: raw.osc.oscProfile,
        oscInPort: raw.osc.oscInPort,
      });
      safeSetItem('stagespace-osc-config', JSON.stringify(raw.osc));
      try {
        await invoke('set_osc_output', {
          address: raw.osc.oscAddress,
          port: raw.osc.oscPort,
          profile: raw.osc.oscProfile,
        });
        await invoke('set_osc_receiver_port', { port: raw.osc.oscInPort });
      } catch (e) {
        console.error('Failed to restore OSC config:', e);
        set(prevOsc);
        safeSetItem('stagespace-osc-config', JSON.stringify(prevOsc));
        await invoke('set_osc_output', {
          address: prevOsc.oscAddress,
          port: prevOsc.oscPort,
          profile: prevOsc.oscProfile,
        }).catch(silentCatch);
        await invoke('set_osc_receiver_port', { port: prevOsc.oscInPort }).catch(silentCatch);
        toast.error(`Show loaded but OSC config failed to apply: ${e}`);
      }
    }

    // 5. Graphe global — restore + push backend. Revert + re-push de
    //    l'ancien graphe si le push échoue (frontend/backend alignés).
    if (raw.globalGraph) {
      const prevNodes = useGlobalGraphStore.getState().nodes;
      const prevEdges = useGlobalGraphStore.getState().edges;
      useGlobalGraphStore.setState({
        nodes: raw.globalGraph.nodes,
        edges: raw.globalGraph.edges,
      });
      // push*() retournent un succès — le rollback est réel (les pushes
      // catchaient en interne : le revert n'exécutait jamais).
      const ok = await useGlobalGraphStore.getState().pushGlobalGraph();
      if (!ok) {
        useGlobalGraphStore.setState({ nodes: prevNodes, edges: prevEdges });
        await useGlobalGraphStore.getState().pushGlobalGraph();
        toast.error('Show loaded but global graph failed to apply — reverted');
      }
    } else {
      // Le fichier n'a pas de graphe global → le backend doit être vide
      // aussi (sinon l'ancien graphe continue de produire ses effets).
      useGlobalGraphStore.setState({ nodes: [], edges: [] });
      await useGlobalGraphStore.getState().pushGlobalGraph();
    }

    // 5b. Graph de modulation (domaine signal) — même pattern restore+push.
    const { useSignalGraphStore } = await import('../useSignalGraphStore');
    if (raw.signalGraph) {
      const prevNodes = useSignalGraphStore.getState().nodes;
      const prevEdges = useSignalGraphStore.getState().edges;
      useSignalGraphStore.setState({
        nodes: raw.signalGraph.nodes,
        edges: raw.signalGraph.edges,
        // Copie canonique synchronisée — le fichier EST la vérité du
        // graphe global au chargement (B6).
        global: { nodes: raw.signalGraph.nodes, edges: raw.signalGraph.edges },
        // Le push cible le graphe GLOBAL du merge — si l'utilisateur
        // avait un Mods-tab de slot ouvert (context != 'global'), le
        // push court-circuitait et le graphe était silencieusement
        // perdu au prochain setContext (revue L4).
        context: 'global',
      });
      const ok = await useSignalGraphStore.getState().pushSignalGraph();
      if (!ok) {
        useSignalGraphStore.setState({ nodes: prevNodes, edges: prevEdges });
        await useSignalGraphStore.getState().pushSignalGraph();
        toast.error('Show loaded but signal graph failed to apply — reverted');
      }
    } else {
      // Section signalGraph absente → modulation vide : un signal graph
      // résiduel continuerait de produire des deltas invisibles (freeze
      // leak constaté en E2E — les gels dérivaient sous un yaw modulé).
      useSignalGraphStore.setState({
        nodes: [], edges: [], context: 'global',
        global: { nodes: [], edges: [] },
      });
      await useSignalGraphStore.getState().pushSignalGraph();
    }

    // 6. Spatial FX — replay des zones/modulations/channels sur le backend
    //    (clear d'abord : le fichier remplace l'état courant). Le store
    //    frontend est le snapshot de l'état précédent (playback exclu →
    //    pas de divergence possible) — rollback par replay sur échec.
    if (raw.spatialFx) {
      const prevFx = {
        zones: get().zones,
        modulations: get().modulations,
        objectChannels: get().objectChannels,
        kinematicSmoothing: get().kinematicSmoothing,
      };
      const replayFx = async (fx: typeof prevFx) => {
        await invoke('clear_zones');
        await invoke('clear_channel_modulations');
        await invoke('clear_all_spatial_channels');
        for (const z of fx.zones ?? []) {
          await invoke('add_zone', { params: zoneToParams(z) });
        }
        for (const m of fx.modulations ?? []) {
          await invoke('add_channel_modulation', { params: modulationToParams(m) });
        }
        for (const [objIdx, channels] of Object.entries(fx.objectChannels ?? {})) {
          for (const [channel, value] of Object.entries(channels)) {
            if (typeof value === 'number') {
              await invoke('set_spatial_channel', {
                objectIndex: Number(objIdx),
                channel,
                value,
                // Chemin machine : le replay ne tient PAS — toucher = tenir
                // est réservé au geste opérateur (chantier CONSOLE).
                hold: false,
              });
            }
          }
        }
        await invoke('set_kinematic_smoothing', { smoothing: fx.kinematicSmoothing });
      };
      try {
        await replayFx({
          zones: raw.spatialFx.zones ?? [],
          modulations: raw.spatialFx.modulations ?? [],
          objectChannels: raw.spatialFx.objectChannels ?? {},
          kinematicSmoothing:
            typeof raw.spatialFx.kinematicSmoothing === 'number'
              ? raw.spatialFx.kinematicSmoothing
              : prevFx.kinematicSmoothing,
        });
        await get().refreshSpatialFx?.();
      } catch (e) {
        console.error('Failed to restore spatial FX:', e);
        try {
          await replayFx(prevFx);
          await get().refreshSpatialFx?.();
        } catch (rbErr) {
          console.error('Spatial FX rollback failed:', rbErr);
        }
        toast.error(`Show loaded but spatial FX restore failed: ${e}`);
      }
    } else {
      // Pas de section spatialFx → zones/modulations/channels vides côté
      // backend + store (leak du show précédent sinon).
      try {
        await invoke('clear_zones');
        await invoke('clear_channel_modulations');
        await invoke('clear_all_spatial_channels');
      } catch (e) {
        console.error('Failed to clear spatial FX on show load:', e);
      }
      set({ zones: [], modulations: [], objectChannels: {} });
    }

    // Le show chargé devient le snapshot partagé aux UIs distantes —
    // y compris l'enveloppe vide de newShow (le "clear" doit se propager).
    // skipSnapshotPush : apply depuis un pair — le repousser créerait
    // une boucle d'écho entre clients. markPushed seulement au succès.
    if (!opts?.skipSnapshotPush) {
      await invoke('set_show_snapshot', { clientId: SYNC_CLIENT_ID, envelope: raw })
        .then(() => markPushed(envelopeComparable(raw)))
        .catch(silentCatch);
    }
    // Le document appliqué EST la référence — clean (le chemin courant
    // est préservé ; seul loadGraphFromFile le remplace, via markClean
    // avec path). Les marks dirty des mutations de restore sont effacés.
    const { useSessionStore } = await import('../useSessionStore');
    useSessionStore.getState().markClean();
    // Baseline undo APRÈS le restore complet (UX-010) — sans elle, la
    // première mutation post-load empilait la seule entrée à l'index 0
    // et le premier ctrl+z était avalé par la garde de fond de pile :
    // l'undo du graphe était inerte exactement dans le scénario réel
    // (charger un show, éditer, vouloir revenir).
    get().pushHistory?.();
  },

  pullShowFromHost: async (opts) => {
    // Tranche B (docs/design/sync-section-aware.md) — la garde n'est plus
    // monolithique : en cours de jeu, les sections live-safe convergent
    // immédiatement (captures de cues, prises write-through, slots) et
    // seules les sections non éprouvées en jeu sont différées au silence.
    // La vérité du jeu c'est le backend, pas le miroir local — un remote
    // qui joint pendant le jeu a movements=[] avant le premier event.
    const active = await invoke<unknown[]>('list_active_moves').catch(() => get().movements);
    const playing = active.length > 0;
    try {
      const snap = await invoke<ShowFileEnvelope | null>('get_show_snapshot');
      if (!snap) {
        if (!opts?.quiet) toast.info('No show on host yet — save or load one first.');
        return true;
      }
      const snapJson = envelopeComparable(snap);
      // Le dedup est contourné tant qu'une déferral est en cours : les
      // sections différées n'ont jamais été appliquées — le même snapshot
      // doit être re-traité au retour du silence.
      if (isDuplicateSyncContent(snapJson) && !hasDeferredSections()) return true; // déjà à jour
      // Contenu identique au nôtre → pas d'apply (évite mutations + echo).
      const localEnvelope = await buildShowEnvelope(get());
      const local = envelopeComparable(localEnvelope);
      if (local === snapJson && !hasDeferredSections()) {
        markApplied(snapJson);
        // Déjà convergé — la baseline read-before-write doit quand même
        // refléter la vérité remote (sinon le prochain push se croirait
        // stale de ce qu'on n'a jamais formellement appliqué).
        markScoreSynced('score' in snap ? canonScore((snap as { score?: unknown }).score) : null);
        return true;
      }
      const changed = diffSections(
        localEnvelope as unknown as Record<string, unknown>,
        snap as unknown as Record<string, unknown>,
      );
      if (changed.size === 0 && !hasDeferredSections()) {
        markApplied(snapJson);
        markScoreSynced('score' in snap ? canonScore((snap as { score?: unknown }).score) : null);
        return true;
      }
      const { applyNow, defer } = partitionSections(changed, playing);
      beginApply();
      try {
        if (!playing) {
          // Idle — chemin monolithique historique : complet, ordonné,
          // projection éditeur incluse. La déferral éventuelle se résorbe.
          await get().loadShowEnvelope(snap, { skipSnapshotPush: true });
          clearDeferredSections();
        } else {
          await applyLiveSafeSections(set, snap, applyNow);
          if (defer.size > 0) {
            markSectionsDeferred(keysOfSections(defer));
            // Signal non-quiet : un état partiellement convergé ne doit
            // pas être invisible — l'opérateur doit savoir que des
            // sections attendent le silence (design §mécanique 5).
            toast.info(
              `Show sync: ${[...defer].join(', ')} will apply when the music stops`,
              4000,
            );
          } else {
            clearDeferredSections();
          }
        }
        markApplied(snapJson);
        // La partition appliquée devient la baseline — un pair qui écrirait
        // ensuite serait détecté stale au prochain push, pas nous.
        markScoreSynced('score' in snap ? canonScore((snap as { score?: unknown }).score) : null);
        if (!opts?.quiet && !playing) toast.success('Show synced from host');
      } finally {
        endApply();
      }
      return true;
    } catch (e) {
      console.error('[pullShowFromHost]', e);
      if (!opts?.quiet) toast.error(`Show sync failed: ${e}`);
      return false;
    }
  },
});
