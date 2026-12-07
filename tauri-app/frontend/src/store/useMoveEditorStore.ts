import { create } from 'zustand';
import { safeInvoke as invoke } from '../utils/tauri';
import { useGraphStore } from './useGraphStore';
import { toast } from '../utils/toast-helpers';
import { throttleTrailing } from '../utils/throttle';
import { safeSetItem, safeParseStoredJson } from '../utils/safeStorage';
import type { MoveMacros } from './slices/moveSlotsSlice';
import type { GraphJson } from '../types/generated/GraphJson';

// ── Types miroir du backend ──

type Direction = 'forward' | 'backward' | 'ping_pong';
type AnimationLoopMode = 'loop' | 'one_shot';

export type AudioModSource =
  | 'bpm' | 'amplitude_rms' | 'amplitude_bass'
  | 'amplitude_mid' | 'amplitude_high'
  | { spectrum_band: number };

export type AudioModTarget =
  | 'speed' | 'scale' | 'radius_scale' | 'height_offset'
  | 'offset_x' | 'offset_y' | 'offset_z'
  | 'yaw' | 'pitch' | 'roll';

export interface AudioMod {
  source: AudioModSource;
  target: AudioModTarget;
  amount: number;
  base_value: number;
  smoothing: number;
}

export interface TrackAssignment {
  track_id: number;
  depth: number;
  phase_offset: number;
}

export interface Move {
  id: string;
  name: string;
  speed: number;
  duration: number;
  direction: Direction;
  loop_mode: AnimationLoopMode;
  scale: number;
  yaw: number;
  pitch: number;
  roll: number;
  offset_x: number;
  offset_y: number;
  offset_z: number;
  assignments: TrackAssignment[];
  phase_spread: number;
  audio_mods: AudioMod[];
  graph_json?: GraphJson;
  fade_in: number;
  fade_out: number;
}

// ── SHAPE_LIST et SHAPE_PARAMS supprimés — tout est un graphe maintenant ──
// Les templates de graphs sont dans utils/shapePresets.ts (catégorie "basic" = anciens shapes)

// ── Store ──

interface MoveEditorStore {
  // Liste des animations sauvegardées
  animations: Move[];
  // Move en cours d'édition dans l'inspector
  current: Move;
  // IDs des movements actifs
  activeMovementIds: string[];
  launchFlash: number; // timestamp du dernier launch (pour feedback visuel)
  // Mode Expert (node editor) — partagé pour que MovesPanel puisse l'activer via [edit]
  /// Surface active — la refonte de l'opérateur : atelier (mise en
  /// boîte) · conduite (faire avancer le show) · jeu (interagir live)
  /// · score (séquenceur timeline — composition, S2).
  /// Remplace le booléen performMode : 'jeu' = l'ancien performMode=true.
  surface: 'atelier' | 'conduite' | 'jeu' | 'score';
  setSurface: (s: 'atelier' | 'conduite' | 'jeu' | 'score') => void;

  showExpert: boolean;
  setShowExpert: (show: boolean) => void;
  // Focus plein-écran de l'éditeur Expert (split 50/50 vs graphe seul) —
  // dans le store : la titlebar/Toolbar le pilotent hors de l'arbre App.
  editorFocus: boolean;
  setEditorFocus: (on: boolean) => void;
  // Mode Perform — surface live réduite (setlist + canvas + params live à la
  // demande). L'édition structurelle (nodes, templates, OSC config) est cachée.
  performMode: boolean;
  setPerformMode: (on: boolean) => void;
  // Overlay DEBUG PERF sur le canvas 3D — opt-in (outil dev, pas prod)
  debugPerfVisible: boolean;
  setDebugPerfVisible: (on: boolean) => void;
  // Overlay raccourcis clavier (`?` key / bouton Toolbar)
  shortcutsOpen: boolean;
  setShortcutsOpen: (on: boolean) => void;
  // Modal applicative pilotée par la menubar (settings/about/new-show
  // confirm) — un seul champ plutôt qu'un booléen par modale ; montée au
  // niveau App pour survivre à tout démontage de la menubar.
  activeAppModal: 'settings' | 'about' | 'new-show' | 'load-path' | 'welcome' | null;
  setActiveAppModal: (m: 'settings' | 'about' | 'new-show' | 'load-path' | 'welcome' | null) => void;
  /// B7 — « stop & load ? » : chemin du show dont le chargement a été
  /// refusé par la garde playback. La modale propose d'arrêter les moves
  /// puis de retenter — le refus sec laissait l'opérateur deviner.
  pendingStopLoad: string | null;
  setPendingStopLoad: (p: string | null) => void;

  // Actions
  setCurrent: (anim: Move) => void;
  updateCurrent: (patch: Partial<Move>) => void;
  updateAssignment: (trackId: number, patch: Partial<TrackAssignment>) => void;
  /// Batch — une écriture store + un push live pour N tracks (patterns
  /// TrackGrid), au lieu de N×updateAssignment = N syncs.
  updateAssignments: (patches: Array<{ trackId: number; patch: Partial<TrackAssignment> }>) => void;
  addAudioMod: (mod: AudioMod) => void;
  removeAudioMod: (index: number) => void;
  saveAnimation: () => Promise<void>;
  deleteAnimation: (id: string) => void;
  /// Clone une animation de la bibliothèque (id frais, nom "… copy").
  duplicateAnimation: (id: string) => void;
  loadAnimation: (anim: Move) => void;
  renameAnimation: (id: string, name: string) => void;

  // Launch
  launchAnimation: (isPreview: boolean, oscAddress?: string, oscPort?: number, oscProfile?: string) => Promise<string | null>;
  updateLiveAnimation: () => Promise<void>;

  // Helpers
  computeCentroid: () => [number, number, number] | null;
  getTargetOscIds: () => number[];
}

function defaultAnimation(): Move {
  // Graphe par défaut: Circle (Objects → Circular → Output)
  // Construit dynamiquement pour éviter une dépendance circulaire avec shapePresets
  const defaultGraph = {
    nodes: [
      { id: 'obj-default', type: 'custom', position: { x: 50, y: 250 }, data: { label: 'Objects', type: 'Objects', params: { n_objects: 8 } } },
      { id: 'dur-default', type: 'custom', position: { x: 50, y: 80 }, data: { label: 'Duration', type: 'Duration', params: { duration: 4.0 } } },
      { id: 'engine-default', type: 'custom', position: { x: 300, y: 180 }, data: { label: 'Circular', type: 'Circular', params: { radius: 2.0 } } },
      { id: 'out-default', type: 'custom', position: { x: 550, y: 180 }, data: { label: 'Output', type: 'Output', params: {} } },
    ],
    edges: [
      { id: 'e-obj-engine', source: 'obj-default', target: 'engine-default', sourceHandle: 'objects', targetHandle: 'objects' },
      { id: 'e-dur-engine', source: 'dur-default', target: 'engine-default', sourceHandle: 'duration', targetHandle: 'duration' },
      { id: 'e-engine-out', source: 'engine-default', target: 'out-default', sourceHandle: 'out', targetHandle: 'in' },
    ],
  };
  return {
    id: `anim-${Date.now()}`,
    name: 'Untitled move',
    speed: 1.0,
    duration: 4.0,
    direction: 'forward',
    loop_mode: 'loop',
    scale: 1.0,
    yaw: 0, pitch: 0, roll: 0,
    offset_x: 0, offset_y: 0, offset_z: 0,
    assignments: [],
    phase_spread: 0,
    audio_mods: [],
    graph_json: defaultGraph,
    fade_in: 0.5,
    fade_out: 0.5,
  };
}

// ── localStorage persistence ──
const STORAGE_KEY = 'stagespace-animations';
const STORAGE_VERSION = 2; // bump quand les presets changent

function loadAnimationsFromStorage(): Move[] {
  let version: string | null = null;
  try {
    version = localStorage.getItem(STORAGE_KEY + '-version');
  } catch {
    // localStorage indisponible — on repart sur les presets par défaut
  }
  if (version !== String(STORAGE_VERSION)) {
    // First launch ou version obsolète — seed with default presets
    const defaults = defaultPresets();
    saveAnimationsToStorage(defaults);
    safeSetItem(STORAGE_KEY + '-version', String(STORAGE_VERSION));
    return defaults;
  }
  // Corruption → safeParseStoredJson sauvegarde sous ".corrupt" + toast sticky
  const parsed = safeParseStoredJson<Move[] | null>(STORAGE_KEY, null);
  return parsed ?? [];
}

function defaultPresets(): Move[] {
  // Les presets sont maintenant des templates de graphs (voir utils/shapePresets.ts)
  // On ne seed plus le localStorage avec des presets hardcoded — les templates sont dans le panneau gauche
  return [];
}

function saveAnimationsToStorage(animations: Move[]) {
  safeSetItem(STORAGE_KEY, JSON.stringify(animations));
}

// Push live de l'animation state — throttlé (voir updateLiveAnimation).
// Défini au niveau module : un seul throttle pour tout le store.
let throttledPushAnimationState: () => void = () => {};
export function _initAnimationThrottle(getState: () => MoveEditorStore) {
  throttledPushAnimationState = throttleTrailing(() => {
    const { current, activeMovementIds } = getState();
    const gs = useGraphStore.getState();
    // Cible : le slot en édition s'il joue — sinon le dernier mouvement actif
    // (chemin legacy launchAnimation, pas de slot édité). Si un slot est édité
    // mais arrêté, on ne pousse PAS son anim sur un autre move actif.
    const movementId = gs.editingSlotId
      ? gs.moveSlots.find((s) => s.id === gs.editingSlotId)?.movementId ?? undefined
      : activeMovementIds[activeMovementIds.length - 1];
    if (!movementId) return;
    // Transform per-move (0.8.0) : les valeurs réelles partent au worker —
    // il les applique en espace local, composées avec la transform globale
    // du merge. Plus de neutralisation : l'édition d'un move en jeu ajuste
    // SA transform en live, sans toucher aux autres moves ni au global.
    invoke('update_animation_state', {
      movementId,
      animation: current,
    }).catch((e) => {
      console.error('Update animation state failed:', e);
      toast.error('Update animation state failed: ' + e);
    });
  }, 33);
}

/// Write-through `current` → slot en édition (le slot est la source de
/// vérité pour playSlot — sans ça, les edits de l'Inspector étaient des
/// dead-writes : jamais lus à l'activation). No-op si aucun slot édité
/// (édition libre → brouillon pour saveAnimation).
function syncCurrentToSlot(get: () => MoveEditorStore, patch: Partial<Move>) {
  const gs = useGraphStore.getState();
  const slotId = gs.editingSlotId;
  if (!slotId) return;
  const cur = get().current;

  const macros: Partial<MoveMacros> = {};
  if (patch.speed !== undefined) macros.speed = cur.speed;
  if (patch.scale !== undefined) macros.scale = cur.scale;
  if (patch.yaw !== undefined) macros.yaw = cur.yaw;
  if (patch.pitch !== undefined) macros.pitch = cur.pitch;
  if (patch.roll !== undefined) macros.roll = cur.roll;
  if (patch.offset_x !== undefined) macros.shiftX = cur.offset_x;
  if (patch.offset_y !== undefined) macros.shiftY = cur.offset_y;
  if (patch.offset_z !== undefined) macros.shiftZ = cur.offset_z;
  if (Object.keys(macros).length) gs.setSlotMacros(slotId, macros);
  if (patch.direction !== undefined) gs.setSlotDirection(slotId, cur.direction);
  if (patch.loop_mode !== undefined) {
    gs.setSlotLoopMode(slotId, cur.loop_mode === 'one_shot' ? 'oneshot' : 'loop');
  }
  if (patch.name !== undefined) gs.renameMoveSlot(slotId, cur.name);

  const fields: Parameters<typeof gs.updateSlotAnimationFields>[1] = {};
  if (patch.fade_in !== undefined) fields.fadeIn = cur.fade_in;
  if (patch.fade_out !== undefined) fields.fadeOut = cur.fade_out;
  if (patch.phase_spread !== undefined) fields.phaseSpread = cur.phase_spread;
  if (patch.audio_mods !== undefined) fields.audioMods = cur.audio_mods;
  if (patch.assignments !== undefined) fields.assignments = cur.assignments;
  if (Object.keys(fields).length) gs.updateSlotAnimationFields(slotId, fields);

  // Duration : le node Duration du graphe est la source de vérité lue par
  // playSlot — le slider de l'Inspector écrit donc dans le node.
  if (patch.duration !== undefined) {
    const durNode = gs.nodes.find((n) => (n.data as { type?: string })?.type === 'Duration');
    if (durNode) {
      const params = (durNode.data as { params?: Record<string, unknown> }).params ?? {};
      gs.updateNodeData(durNode.id, { params: { ...params, duration: cur.duration } });
    }
  }
}

/// Lecture gardée de la surface persistée — localStorage n'existe pas
/// hors jsdom (import du module en contexte Node = ReferenceError sinon).
function readPersistedSurface(): 'atelier' | 'conduite' | 'jeu' | 'score' {
  try {
    return (localStorage.getItem('ss-surface') as 'atelier' | 'conduite' | 'jeu' | 'score' | null) ?? 'jeu';
  } catch {
    return 'jeu';
  }
}

export const useMoveEditorStore = create<MoveEditorStore>((set, get) => {
  // Initialise le throttle live-update avec l'accesseur du store
  _initAnimationThrottle(get);
  return {
  animations: loadAnimationsFromStorage(),
  current: defaultAnimation(),
  activeMovementIds: [],
  launchFlash: 0,
  surface: readPersistedSurface(),
  setSurface: (surface) => {
    // Fenêtre détachée : la surface n'est pas persistée — elle n'écraserait
    // que la préférence de la fenêtre principale (last-write-wins).
    if (!new URLSearchParams(window.location.search).has('view')) {
      try { localStorage.setItem('ss-surface', surface); } catch { /* quota */ }
    }
    set({ surface, performMode: surface === 'jeu' });
  },
  showExpert: false,
  setShowExpert: (show) => set({ showExpert: show }),
  editorFocus: false,
  setEditorFocus: (on) => set({ editorFocus: on }),
  // Perform-first : l'app s'ouvre sur la surface de show. Le graphe est
  // l'atelier — on y entre via « Edit graph » sur un move, pas par défaut.
  // Dérivé de la surface persistée — sinon un boot 'atelier' gardait
  // performMode=true (sections Inspector repliées comme en jeu).
  performMode: readPersistedSurface() !== 'atelier',
  setPerformMode: (on) => set({ performMode: on }),
  debugPerfVisible: import.meta.env.DEV,
  setDebugPerfVisible: (on) => set({ debugPerfVisible: on }),
  shortcutsOpen: false,
  setShortcutsOpen: (on) => set({ shortcutsOpen: on }),
  activeAppModal: null,
  setActiveAppModal: (m) => set({ activeAppModal: m }),
  pendingStopLoad: null,
  setPendingStopLoad: (p) => set({ pendingStopLoad: p }),

  setCurrent: (anim) => set({ current: anim }),

  updateCurrent: (patch) => {
    set((s) => ({ current: { ...s.current, ...patch } }));
    // graph_json est géré par useGraphStore.updateGraphLive()
    if (!('graph_json' in patch)) {
      syncCurrentToSlot(get, patch);
      get().updateLiveAnimation();
    }
  },

  updateAssignment: (trackId, patch) => {
    set((s) => {
      const assignments = [...s.current.assignments];
      const idx = assignments.findIndex((a) => a.track_id === trackId);
      if (idx >= 0) {
        assignments[idx] = { ...assignments[idx], ...patch };
      } else {
        assignments.push({ track_id: trackId, depth: 1.0, phase_offset: 0, ...patch });
      }
      return { current: { ...s.current, assignments } };
    });
    syncCurrentToSlot(get, { assignments: get().current.assignments });
    get().updateLiveAnimation();
  },

  updateAssignments: (patches) => {
    if (patches.length === 0) return;
    set((s) => {
      const assignments = [...s.current.assignments];
      for (const { trackId, patch } of patches) {
        const idx = assignments.findIndex((a) => a.track_id === trackId);
        if (idx >= 0) {
          assignments[idx] = { ...assignments[idx], ...patch };
        } else {
          assignments.push({ track_id: trackId, depth: 1.0, phase_offset: 0, ...patch });
        }
      }
      return { current: { ...s.current, assignments } };
    });
    syncCurrentToSlot(get, { assignments: get().current.assignments });
    get().updateLiveAnimation();
  },

  addAudioMod: (mod) => {
    set((s) => ({ current: { ...s.current, audio_mods: [...s.current.audio_mods, mod] } }));
    syncCurrentToSlot(get, { audio_mods: get().current.audio_mods });
    get().updateLiveAnimation();
  },

  removeAudioMod: (index) => {
    set((s) => ({
      current: {
        ...s.current,
        audio_mods: s.current.audio_mods.filter((_, i) => i !== index),
      },
    }));
    syncCurrentToSlot(get, { audio_mods: get().current.audio_mods });
    get().updateLiveAnimation();
  },

  saveAnimation: async () => {
    const { current } = get();
    const updated = [...get().animations.filter((a) => a.id !== current.id), current];
    set({ animations: updated });
    saveAnimationsToStorage(updated);
  },

  deleteAnimation: (id) => {
    const updated = get().animations.filter((a) => a.id !== id);
    set({ animations: updated });
    saveAnimationsToStorage(updated);
  },

  duplicateAnimation: (id) => {
    const anims = get().animations;
    const idx = anims.findIndex((a) => a.id === id);
    if (idx < 0) return;
    const src = anims[idx];
    const copy: Move = {
      ...JSON.parse(JSON.stringify(src)),
      id: `${src.id}-copy-${Date.now()}`,
      name: `${src.name} copy`,
    };
    const updated = [...anims.slice(0, idx + 1), copy, ...anims.slice(idx + 1)];
    set({ animations: updated });
    saveAnimationsToStorage(updated);
  },

  loadAnimation: (anim) => {
    const graphStore = useGraphStore.getState();
    const editingSlotId = graphStore.editingSlotId;

    // Quand un slot est édité, l'id projeté reste `slot-<id>` — sinon le
    // write-through perdrait le lien (et current.id = anim.id brouillerait
    // la correspondance affichée dans l'Inspector).
    const projectedId = editingSlotId ? `slot-${editingSlotId}` : anim.id;

    // Charger le graphe dans le Node Editor
    if (anim.graph_json && anim.graph_json.nodes && anim.graph_json.edges) {
      const nodes = JSON.parse(JSON.stringify(anim.graph_json.nodes));
      const edges = JSON.parse(JSON.stringify(anim.graph_json.edges));
      graphStore.setNodes(nodes);
      graphStore.setEdges(edges);
      set({ current: { ...anim, id: projectedId } });
    } else {
      // Move sans graph_json (legacy) — utiliser le graphe par défaut
      const def = defaultAnimation();
      graphStore.setNodes(JSON.parse(JSON.stringify(def.graph_json!.nodes)));
      graphStore.setEdges(JSON.parse(JSON.stringify(def.graph_json!.edges)));
      set({ current: { ...anim, id: projectedId, graph_json: def.graph_json } });
    }

    if (editingSlotId) {
      // Write-through complet vers le slot — sans ça, charger un preset de la
      // bibliothèque ne modifiait que l'affichage : slot.graphJson gardait
      // l'ancien graphe et playSlot relançait l'ancienne config.
      graphStore.autoSaveToEditingSlot();
      syncCurrentToSlot(get, {
        name: '', speed: 0, scale: 0, yaw: 0, pitch: 0, roll: 0,
        offset_x: 0, offset_y: 0, offset_z: 0,
        direction: 'forward', loop_mode: 'loop',
        fade_in: 0, fade_out: 0, phase_spread: 0,
        audio_mods: [], assignments: [], duration: 0,
      });
      // Hot-swap si le slot tourne (updateGraphLive self-guard : no-op sinon)
      graphStore.updateGraphLive(0.5).catch((e) => console.error('[loadAnimation] hot-swap failed:', e));
    }
  },

  renameAnimation: (id, name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const updated = get().animations.map((a) => a.id === id ? { ...a, name: trimmed } : a);
    set({ animations: updated });
    // Si c'est l'animation courante, mettre à jour aussi
    if (get().current.id === id) {
      set({ current: { ...get().current, name: trimmed } });
    }
    saveAnimationsToStorage(updated);
  },

  launchAnimation: async (isPreview, oscAddress?, oscPort?, oscProfile?) => {
    const { current } = get();
    const { holProject, selectedTrackIds, manualOscIds, movements, stopMovementWithFade } = useGraphStore.getState();

    // Default OSC settings if not provided
    const addr = oscAddress ?? '127.0.0.1';
    const port = oscPort ?? 9000;
    const profile = oscProfile ?? 'holophonix';

    // Résoudre les osc_ids
    let oscIds: number[] = [];
    if (holProject && holProject.tracks.length > 0) {
      if (selectedTrackIds.size > 0) {
        oscIds = holProject.tracks.filter((t) => selectedTrackIds.has(t.id)).map((t) => t.id);
      } else {
        oscIds = holProject.tracks.map((t) => t.id);
      }
    } else {
      oscIds = manualOscIds;
    }

    if (oscIds.length === 0) {
      alert('No track available.\nImport a .hol (File → Import Holophonix project) or add manual tracks.');
      return null;
    }

    // ── Stopper avec fade les movements existants sur les MÊMES tracks ──
    // Comportement "Remplace sur ces tracks" : si un movement utilise déjà certains
    // des mêmes osc_ids, on le stoppe avec fade 0.5s avant de lancer le nouveau.
    const oscIdSet = new Set(oscIds);
    const conflictingMovements = movements.filter((mv) =>
      mv.osc_ids.some((id) => oscIdSet.has(id))
    );
    if (conflictingMovements.length > 0) {
      await Promise.all(conflictingMovements.map((mv) => stopMovementWithFade(mv.id, 0.5)));
    }

    // Centroïde — si null, utiliser [0,0,0]
    const centroid = get().computeCentroid();
    const origin: [number, number, number] = centroid ?? [0, 0, 0];

    try {
      const movementId = await invoke<string>('launch_animation', {
        animation: current,
        oscIds,
        origin,
        isPreview,
        oscAddress: addr,
        oscPort: port,
        oscProfile: profile,
      });
      set((s) => ({
        activeMovementIds: [...s.activeMovementIds, movementId],
        launchFlash: Date.now(),
      }));
      return movementId;
    } catch (e) {
      console.error('[launchAnimation] failed:', e);
      toast.error('Launch failed: ' + e);
      return null;
    }
  },

  updateLiveAnimation: async () => {
    // Throttle trailing ~30Hz — un drag de slider appelle updateCurrent à
    // chaque pointermove ; sans ça chaque pixel sérialise l'animation
    // complète en IPC. Le trailing call garantit l'état final.
    throttledPushAnimationState();
  },

  computeCentroid: () => {
    const { holProject, selectedTrackIds } = useGraphStore.getState();
    if (holProject && holProject.tracks.length > 0) {
      const tracks = selectedTrackIds.size > 0
        ? holProject.tracks.filter((t) => selectedTrackIds.has(t.id))
        : holProject.tracks;
      if (tracks.length === 0) return null;
      const sum = tracks.reduce(
        (acc, t) => [acc[0] + t.position[0], acc[1] + t.position[1], acc[2] + t.position[2]],
        [0, 0, 0],
      );
      return [sum[0] / tracks.length, sum[1] / tracks.length, sum[2] / tracks.length] as [number, number, number];
    }
    return null;
  },

  getTargetOscIds: () => {
    const { holProject, selectedTrackIds, manualOscIds } = useGraphStore.getState();
    if (holProject && holProject.tracks.length > 0) {
      if (selectedTrackIds.size > 0) {
        return holProject.tracks.filter((t) => selectedTrackIds.has(t.id)).map((t) => t.id);
      }
      return holProject.tracks.map((t) => t.id);
    }
    return manualOscIds;
  },
  };
});

// ── Sync depuis useGraphStore.movements ──
// useGraphStore écoute déjà 'active-moves-update' et refetch list_active_moves —
// on dérive activeMovementIds de son résultat au lieu de doubler l'IPC.
useGraphStore.subscribe((state) => {
  const ids = state.movements.map((m) => m.id);
  const current = useMoveEditorStore.getState().activeMovementIds;
  if (ids.length === current.length && ids.every((id, i) => id === current[i])) return;
  useMoveEditorStore.setState({ activeMovementIds: ids });
});

