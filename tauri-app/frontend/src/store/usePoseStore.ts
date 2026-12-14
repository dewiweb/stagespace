/// Poses — presets de positions nommés (design : docs/position-presets-design.md).
/// Miroir frontend de la table backend (source de vérité = `AppState.poses`) —
/// rafraîchi après chaque mutation. Utilisé par le panel Poses, le dispatch
/// OSC et l'enveloppe .hfg.
import { create } from 'zustand';
import { nextInspectSeq } from '../utils/inspectSeq';
import { safeInvoke as invoke } from '../utils/tauri';
import { toast } from '../utils/toast-helpers';
import type { Pose } from '../types/generated/Pose';
import type { PoseUpdateResult } from '../types/generated/PoseUpdateResult';

interface PoseStore {
  poses: Pose[];
  /// Pose sélectionnée dans le panel — ses cibles s'affichent en fantômes
  /// (cercles pointillés) dans la vue 3D. Partagé entre fenêtres via le store.
  selectedPoseName: string | null;
  selectPose: (name: string | null) => void;
  /// Récence du geste pose dans la course à l'inspector (superposition).
  poseInspectSeq: number;
  refreshPoses: () => Promise<void>;
  /// Capture les positions live — `trackIds` undefined = toutes les
  /// tracks connues ; la sélection courante est passée par l'UI.
  capturePose: (name: string, trackIds?: number[]) => Promise<Pose | null>;
  snapPose: (name: string) => Promise<boolean>;
  /// Rampe animée vers la pose (oneshot + hold — la cible est tenue).
  gotoPose: (name: string, duration?: number, easing?: string) => Promise<boolean>;
  /// Morph animé pose A → pose B (départ live pour les objets hors de A).
  morphPose: (fromPose: string, toPose: string, duration?: number, easing?: string) => Promise<void>;
  deletePose: (name: string) => Promise<boolean>;
  savePose: (pose: Pose) => Promise<void>;
  /// Update — rafraîchit les positions des membres depuis le live (atomique
  /// backend, merge-keep : un membre sans position live connue garde sa
  /// valeur stockée — jamais de perte silencieuse). L'appartenance n'est
  /// pas modifiée : ajouter/retirer une track est un acte d'édition.
  updatePose: (name: string) => Promise<PoseUpdateResult | null>;
  /// Duplicate — copie sous '<name> copy' (suffixe numéroté si collision,
  /// même pattern que duplicateMoveSlot). Autorisé sur la pose système
  /// origins : en copier une fige les origines courantes en pose normale.
  duplicatePose: (name: string) => Promise<string | null>;
  /// Renommage composite — le nom est la clé backend : save sous le
  /// nouveau nom puis delete de l'ancien (jamais l'inverse : une
  /// interruption laisse une copie, pas une perte). Collision = refus.
  renamePose: (oldName: string, newName: string) => Promise<void>;
}

export const usePoseStore = create<PoseStore>((set, get) => ({
  poses: [],
  selectedPoseName: null,
  poseInspectSeq: 0,
  // Geste délibéré → récence inspector (superposition : le dernier geste
  // gagne la surface, le contexte dessous survit intact).
  selectPose: (name) =>
    set(name !== null
      ? { selectedPoseName: name, poseInspectSeq: nextInspectSeq() }
      : { selectedPoseName: null }),

  refreshPoses: async () => {
    try {
      const poses = await invoke<Pose[]>('pose_list');
      set({ poses });
    } catch (e) {
      console.error('[poseStore] pose_list failed:', e);
    }
  },

  capturePose: async (name, trackIds) => {
    try {
      const pose = await invoke<Pose>('pose_capture', {
        name,
        trackIds: trackIds?.length ? trackIds : null,
      });
      await get().refreshPoses();
      const n = Object.keys(pose.positions).length;
      toast.success(`Pose '${name}' captured — ${n} track${n > 1 ? 's' : ''}`);
      return pose;
    } catch (e) {
      toast.error(`Pose capture failed: ${e}`);
      return null;
    }
  },

  snapPose: async (name) => {
    try {
      const applied = await invoke<number>('pose_snap', { name });
      toast.success(`Pose '${name}' — ${applied} object${applied > 1 ? 's' : ''} snapped`);
      return true;
    } catch (e) {
      toast.error(`Pose snap failed: ${e}`);
      return false;
    }
  },

  gotoPose: async (name, duration, easing) => {
    try {
      const res = await invoke<{ movement_id: string; objects: number; skipped: number[] }>(
        'pose_goto',
        { name, duration: duration ?? null, easing: easing ?? null },
      );
      const skip = res.skipped.length ? ` — ${res.skipped.length} track(s) skipped` : '';
      toast.success(`Goto '${name}' — ${res.objects} object${res.objects > 1 ? 's' : ''} ramping${skip}`);
      return true;
    } catch (e) {
      toast.error(`Pose goto failed: ${e}`);
      return false;
    }
  },

  morphPose: async (fromPose, toPose, duration, easing) => {
    try {
      const res = await invoke<{ movement_id: string; objects: number; skipped: number[] }>(
        'pose_morph',
        { fromPose, toPose, duration: duration ?? null, easing: easing ?? null },
      );
      const skip = res.skipped.length ? ` — ${res.skipped.length} track(s) skipped` : '';
      toast.success(`Morph '${fromPose}' → '${toPose}' — ${res.objects} object${res.objects > 1 ? 's' : ''}${skip}`);
    } catch (e) {
      toast.error(`Pose morph failed: ${e}`);
    }
  },

  deletePose: async (name) => {
    try {
      await invoke('pose_delete', { name });
      if (get().selectedPoseName === name) set({ selectedPoseName: null });
      await get().refreshPoses();
      return true;
    } catch (e) {
      toast.error(`Pose delete failed: ${e}`);
      return false;
    }
  },

  savePose: async (pose) => {
    try {
      await invoke('pose_save', { pose });
      await get().refreshPoses();
    } catch (e) {
      toast.error(`Pose save failed: ${e}`);
    }
  },

  updatePose: async (name) => {
    try {
      const res = await invoke<PoseUpdateResult>('pose_update', { name });
      await get().refreshPoses();
      const kept = res.kept ? ` — ${res.kept} kept (no live position)` : '';
      toast.success(`Pose '${name}' updated — ${res.updated} position${res.updated > 1 ? 's' : ''} refreshed${kept}`);
      return res;
    } catch (e) {
      toast.error(`Pose update failed: ${e}`);
      return null;
    }
  },

  duplicatePose: async (name) => {
    const pose = get().poses.find((p) => p.name === name);
    if (!pose) return null;
    const baseName = `${name} copy`;
    let newName = baseName;
    for (let i = 2; get().poses.some((p) => p.name === newName); i++) {
      newName = `${baseName} ${i}`;
    }
    try {
      await invoke('pose_save', { pose: { ...pose, name: newName } });
      await get().refreshPoses();
      toast.success(`Pose duplicated as '${newName}'`);
      return newName;
    } catch (e) {
      toast.error(`Pose duplicate failed: ${e}`);
      return null;
    }
  },

  renamePose: async (oldName, newName) => {
    const pose = get().poses.find((p) => p.name === oldName);
    if (!pose || !newName || newName === oldName) return;
    if (get().poses.some((p) => p.name === newName)) {
      toast.error(`Rename refused — a pose named '${newName}' already exists`);
      return;
    }
    try {
      await invoke('pose_save', { pose: { ...pose, name: newName } });
      await invoke('pose_delete', { name: oldName });
      if (get().selectedPoseName === oldName) set({ selectedPoseName: newName });
      await get().refreshPoses();
    } catch (e) {
      toast.error(`Pose rename failed: ${e}`);
    }
  },
}));
