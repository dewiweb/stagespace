import { StateCreator } from 'zustand';
import type { Edge } from '@xyflow/react';
import type { GraphNode } from '../../components/nodeParamSchema';
import type { HolProject } from '../types/index';
import { createSlotCrudMethods } from './moveSlotsCrud';
import { createSlotPlaybackMethods } from './moveSlotsPlayback';
import type { MovementInfo } from '../../types/generated/MovementInfo';
import {
  loadSlotsFromStorage,
  loadSetlistFromStorage,
  type GoResult,
  type MoveSlot,
  type MoveMacros,
} from './moveSlotsTypes';

// Ré-export public — les consommateurs existants importent depuis ce module.
export { computeTrackIndices, normalizeSlot, saveSlotsToStorage } from './moveSlotsTypes';
export type { GoResult, MoveSlot, MoveMacros } from './moveSlotsTypes';

export interface MoveSlotsSlice {
  /// Tous les moves — persistés dans localStorage
  moveSlots: MoveSlot[];
  /// Setlist = ordre des moves pour le spectacle (liste de slot IDs)
  setlistOrder: string[];
  /// Index du move courant dans la setlist (-1 = aucun)
  currentSetlistIndex: number;
  /// ID du slot actuellement sélectionné pour édition (source de vérité pour l'UI)
  editingSlotId: string | null;
  /// Récence du geste slot dans la course à l'inspector (superposition).
  slotInspectSeq: number;
  /// Slot IDs avec une activation en cours (anti double-clic, non persisté)
  pendingPlays: string[];
  /// Fondu en cours par slot — `{ dir, until }` non persisté. Le pad doit
  /// montrer la transition : un fade-out laisse le pad visuellement arrêté
  /// (movementId clearé immédiatement) alors que le son bouge encore —
  /// c'est exactement l'état "fading" des consoles. Posé au dispatch des
  /// actions UI ; les fades lancés par OSC/console ne passent pas par le
  /// store et restent invisibles ici (limite documentée).
  slotFades: Record<string, { dir: 'in' | 'out'; until: number }>;
  /// Slots stoppés par le dernier solo — restore candidat (unsolo).
  soloSavedIds: string[];

  // ─── CRUD moves ───
  addMoveSlot: () => void;
  /// Ré-adopte les movements orphelins (slots coquilles) — retourne le
  /// nombre de movements rattachés.
  reattachOrphanMovements: () => number;
  /// Clone graphe+tracks+macros d'un slot — inséré juste après la source,
  /// sélectionné pour édition ("Move N copy"). Pas dans la setlist :
  /// l'ordre du spectacle reste un choix délibéré.
  /// Clone un slot (deep — graphe indépendant). `opts` : nom
  /// custom, assignation `trackIds` du clone, `select: false` pour
  /// ne pas déplacer la sélection d'édition. Retourne le nouvel id.
  duplicateMoveSlot: (id: string, opts?: { name?: string; trackIds?: number[]; select?: boolean }) => string | undefined;
  insertMoveSlots: (slots: MoveSlot[]) => string[];
  removeMoveSlot: (id: string) => void;
  renameMoveSlot: (id: string, name: string) => void;
  setSlotTemplate: (id: string, templateId: string) => void;
  setSlotTracks: (id: string, trackIds: number[]) => void;
  setSlotMacros: (id: string, macros: Partial<MoveMacros>) => void;
  setSlotFadeDuration: (id: string, fade: number) => void;
  setSlotLoopMode: (id: string, mode: 'loop' | 'oneshot') => void;
  setSlotEndMode: (id: string, mode: 'revert' | 'hold') => void;
  setSlotAnchorMode: (id: string, mode: 'origin' | 'current' | 'follow' | 'pose') => void;
  setSlotAnchorTarget: (id: string, target: number) => void;
  setSlotAnchorPose: (id: string, pose: string) => void;
  setSlotDirection: (id: string, direction: 'forward' | 'backward' | 'ping_pong') => void;
  /// Champs "animation" du slot (fade cycle, phase spread, assignments, audio mods)
  /// — write-through depuis l'Inspector (updateCurrent → ici).
  updateSlotAnimationFields: (id: string, fields: Partial<Pick<MoveSlot, 'fadeIn' | 'fadeOut' | 'phaseSpread' | 'assignments' | 'audioMods'>>) => void;
  /// Bascule le mode preview (pas d'OSC out) / live (OSC out)
  toggleSlotPreview: (id: string) => void;
  /// Sélectionne un slot pour édition — sync selectedTrackIds + charge le graphe dans l'éditeur
  selectSlotForEditing: (id: string | null) => void;
  /// Met à jour le graphe de modulation per-move du slot (tab Mods).
  setSlotSignalGraph: (id: string, graph: { nodes: GraphNode[]; edges: Edge[] } | null) => void;

  // ─── Live (lancer/arrêter) ───
  /// Retourne true si le move est (ou sera) en lecture — false si l'activation a échoué.
  /// Un slot déjà playing/pending retourne true (objectif atteint).
  playSlot: (id: string) => Promise<boolean>;
  stopSlot: (id: string) => Promise<void>;
  stopSlotWithFade: (id: string, fadeDuration: number) => Promise<void>;
  goAllSlots: () => Promise<void>;
  stopAllSlots: () => Promise<void>;

  // ─── Édition graphe ───
  editSlotGraph: (id: string) => void;
  saveEditorToSlot: (id: string) => void;

  // ─── Setlist (spectacle) ───
  addToSetlist: (slotId: string) => void;
  removeFromSetlist: (slotId: string) => void;
  moveSetlistItem: (index: number, direction: 'up' | 'down') => void;
  /// UX-020 — repositionnement direct dans la setlist (menu position de la
  /// ligne Atelier, drag-reorder de la surface Jeu) : splice à l'index
  /// cible plutôt que la répétition des pas up/down.
  moveSetlistItemTo: (slotId: string, targetIndex: number) => void;
  /// UX-013 — réorganisation du mur de pads (insertion à l'index cible).
  /// Indépendant de la setlist : le mur est la mémoire musculaire de
  /// l'opérateur, la setlist reste l'ordre du spectacle.
  moveSlotToIndex: (slotId: string, targetIndex: number) => void;
  /// GO = stoppe tous les moves actifs + lance le prochain move de la setlist
  goToNextMove: () => Promise<GoResult>;

  // ─── Sync ───
  syncSlotMovements: () => void;
}

export type MoveSlotsStore = MoveSlotsSlice & {
  // Dépendances
  holProject: HolProject | null;
  manualOscIds: number[];
  movements: MovementInfo[];
  nodes: GraphNode[];
  edges: Edge[];
  // Consommés par syncObjectsNodeNoHotSwap (sync visuel du node Objects) —
  // le store combiné les porte à runtime, la déclaration suit le pattern
  // des dépendances cross-slice (cf. HolProjectStore).
  updateNodeData: (id: string, data: Partial<GraphNode['data']>) => void;
  addNode: (node: GraphNode) => void;
  setNodes: (nodes: GraphNode[]) => void;
  setEdges: (edges: Edge[]) => void;
  stopMovement: (movementId: string) => Promise<void>;
  stopMovementWithFade: (movementId: string, fadeDuration: number) => Promise<void>;
  stopAllMovements: (honorEndMode?: boolean) => Promise<void>;
  refreshMovements: () => Promise<void>;
  // OSC config globale
  oscAddress: string;
  oscPort: number;
  oscProfile: string;
  // Pour sync selectedTrackIds quand on sélectionne un slot
  setSelectedTrackIds: (ids: Set<number>) => void;
  selectedTrackIds: Set<number>;
  // Exclusion mutuelle de l'inspection — choisir un move lâche la zone
  // inspectée (spatialFxSlice).
  setSelectedZoneId: (id: string | null) => void;
  setEditingZoneId: (id: string | null) => void;
  // Undo/redo — déclarés pour les appels internes (reset au switch de slot,
  // baseline push). pushHistory optionnel : le slice fonctionne aussi sans.
  pushHistory?: () => void;
  _history: Array<{ nodes: GraphNode[]; edges: Edge[] }>;
  _historyIndex: number;
  canUndo: boolean;
  canRedo: boolean;
};


export const createMoveSlotsSlice: StateCreator<MoveSlotsStore, [], [], MoveSlotsSlice> = (set, get) => ({
  moveSlots: loadSlotsFromStorage(),
  setlistOrder: loadSetlistFromStorage(),
  currentSetlistIndex: -1,
  editingSlotId: null,
  slotInspectSeq: 0,
  pendingPlays: [],
  slotFades: {},
  soloSavedIds: [],

  ...createSlotCrudMethods(set, get),
  ...createSlotPlaybackMethods(set, get),
});
