import { create } from 'zustand';
import { safeInvoke as invoke } from '../utils/tauri';
import { toast } from '../utils/toast-helpers';
import { safeSetItem, safeParseStoredJson } from '../utils/safeStorage';
import type { Cue } from '../types/generated/Cue';
import type { StoreCueRequest } from '../types/generated/StoreCueRequest';
import type { StoreScoreCueRequest } from '../types/generated/StoreScoreCueRequest';
import { chase, type ChaseCue } from '../utils/timecodeChase';
import { nextInspectSeq } from '../utils/inspectSeq';

/// Cue complet tel que sérialisé par le backend — type généré (ts-rs).
/// Inclut `moves`/`object_channels` capturés côté Rust au store.
export type CueData = Cue;

interface PendingCueAction {
  cueId: string;
  /// 'pre_wait' = attente avant recall ; 'follow' = auto-GO suivant.
  kind: 'pre_wait' | 'follow';
  /// Timestamp ms de l'exécution prévue (compte à rebours UI).
  deadline: number;
}

interface CuelistState {
  cues: CueData[];
  currentCueIndex: number;
  isRecalling: boolean;
  /// Timer pendu (pre-wait ou follow) — un seul à la fois, annulé par
  /// toute action manuelle/TC/panic.
  pending: PendingCueAction | null;
  /// Cue armée — modèle console : arm/nav ne tirent JAMAIS, GO tire
  /// l'armée (ou la suivante si null). Store-level : le fil OSC
  /// (/stagespace/cue/arm|go) et les fenêtres détachées y accèdent.
  armedCueId: string | null;
  armCue: (id: string | null) => void;
  cueArmSeq: number;
  /// Récence du geste armer — la course à l'inspector (superposition).
  /// Chasse timecode activée (persistée).
  tcChaseEnabled: boolean;
  /// Dernier timecode reçu (secondes) + horodatage pour "TC lost".
  lastTimecode: number | null;
  lastTimecodeAt: number;

  loadFromStorage: () => void;
  saveToStorage: () => void;
  storeCue: (cue: StoreCueRequest) => Promise<CueData>;
  /// Cue matérialisée depuis l'arrangement score (snapshot au curseur —
  /// aucune capture live, le frontend fournit le payload complet).
  storeScoreCue: (cue: StoreScoreCueRequest) => Promise<CueData>;
  recallCue: (cueId: string, opts?: { skipPreWait?: boolean; timeOffset?: number; fadeOverride?: number }) => Promise<void>;
  /// Recall partiel (CONSOLE CO3) — « recall la sélection ». Geste
  /// chirurgical de l'opérateur, PAS une exécution de show : pas de
  /// pre_wait/follow/timers, pas d'avancement de la position show
  /// (currentCueIndex ne bouge pas), la cue reste armée — l'examen
  /// continue, on peut itérer sélection par sélection. Le backend ne
  /// touche que la sélection (upsert pur, jamais de kill/clear).
  recallCuePartial: (cueId: string, selection: PartialRecallSelection) => Promise<void>;
  /// Extraction vers live (CO2) — placement chirurgical instantané, les
  /// entités naissent tenues. Pas d'exécution : les moves sont ignorés
  /// (leur destination d'extraction est la library).
  extractCueToLive: (cueId: string, selection: PartialRecallSelection) => Promise<void>;
  deleteCue: (cueId: string) => void;
  duplicateCue: (cueId: string, opts?: { name?: string }) => string | undefined;
  /// Met à jour un cue en place (fade_duration éditable post-store) —
  /// la cuelist vit côté frontend (localStorage), le backend n'en garde
  /// pas de copie.
  updateCue: (cue: CueData) => void;
  moveCue: (cueId: string, dir: -1 | 1) => void;
  /// UX-016 — réordonnement par insertion (drag conduite) : la cue est
  /// extraite puis insérée à l'index cible (≠ moveCue = swap adjacent).
  /// currentCueIndex suit la cue courante par id, même invariant.
  moveCueToIndex: (cueId: string, targetIndex: number) => void;
  goToNextCue: () => Promise<void>;
  goToPreviousCue: () => Promise<void>;
  /// Renvoie le feedback cue courant/suivant aux contrôleurs OSC
  /// (réponse à /stagespace/status).
  sendStatusNow: () => void;
  /// Annule tout timer pre-wait/follow pendu — appelé par les actions
  /// manuelles (GO/next/prev/recall/panic/stop) et avant une cue TC.
  cancelPendingTimers: () => void;
  /// Entrée d'un message timecode (déjà en secondes) — chasse + recall.
  handleTimecode: (tc: number) => void;
  setTcChaseEnabled: (enabled: boolean) => void;
}

/// Sélection de composants pour le recall partiel — miroir TS du
/// contrat Rust `PartialRecallSelection`. Listes vides = catégorie
/// non touchée ; construit depuis les clés de sélection de l'inspector
/// (move:<id>, zone:<id>, mod:<id>, pos:<obj>, chan:<obj>, macros, …).
export interface PartialRecallSelection {
  move_ids: string[];
  zone_ids: string[];
  modulation_ids: string[];
  position_objects: number[];
  channel_objects: number[];
  macros: boolean;
  global_graph: boolean;
  signal_graph: boolean;
}

const STORAGE_KEY = 'stagespace-cuelist';
const TC_CHASE_KEY = 'stagespace-cuelist-tc-chase';
/// Timer JS du pending — hors state (mutable, pas sérialisable).
let pendingTimer: ReturnType<typeof setTimeout> | null = null;

function clearPendingTimer() {
  if (pendingTimer !== null) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
}

/// Feedback OSC show-control — cue courante/prochaine vers les
/// contrôleurs `/stagespace/*` (échoue silencieusement sans backend).
async function sendFeedback(cues: CueData[], currentIndex: number) {
  try {
    const cur = currentIndex >= 0 ? cues[currentIndex] : null;
    const nxt = currentIndex + 1 < cues.length ? cues[currentIndex + 1] : null;
    await invoke('send_show_feedback', {
      current: cur ? { number: cur.cue_number ?? '', name: cur.name } : null,
      next: nxt ? { number: nxt.cue_number ?? '', name: nxt.name } : null,
    });
  } catch {
    // Pas de backend (Vite seul) — silence.
  }
}

function loadFromStorage(): CueData[] {
  return safeParseStoredJson<CueData[]>(STORAGE_KEY, []);
}

function saveToStorage(cues: CueData[]) {
  safeSetItem(STORAGE_KEY, JSON.stringify(cues));
}

export const useCuelistStore = create<CuelistState>((set, get) => ({
  cues: loadFromStorage(),
  currentCueIndex: -1,
  isRecalling: false,
  armedCueId: null,
  cueArmSeq: 0,
  armCue: (id) =>
    set(id !== null
      ? { armedCueId: id, cueArmSeq: nextInspectSeq() }
      : { armedCueId: null }),
  pending: null,
  tcChaseEnabled: safeParseStoredJson<boolean>(TC_CHASE_KEY, false),
  lastTimecode: null,
  lastTimecodeAt: 0,

  loadFromStorage: () => {
    set({ cues: loadFromStorage() });
  },

  saveToStorage: () => {
    saveToStorage(get().cues);
  },

  storeCue: async (cueData) => {
    try {
      // Appeler le backend pour créer le cue (valide la structure)
      const cue = await invoke<CueData>('store_cue', { request: cueData });
      const { useGraphStore } = await import('./useGraphStore');
      // U1 — estampiller chaque move snapshoté du slot qui le pilotait au
      // moment du store (au store, l'id du snapshot EST l'id runtime du move
      // = slot.movementId). Au recall le rebind pad↔move se fera par cette
      // identité exacte — insensible aux renommages et aux ids timestampés.
      if (cue.moves?.length) {
        const slots = useGraphStore.getState().moveSlots;
        for (const m of cue.moves) {
          const slot = slots.find((sl) => sl.movementId === m.id);
          if (slot) m.slot_id = slot.id;
        }
      }
      const cues = [...get().cues, cue];
      set({ cues });
      saveToStorage(cues);
      // La capture relâche le programmer côté backend (entrer dans la
      // partition relâche — flux Store console) : le panneau FX doit
      // refléter la libération sans attendre la prochaine édition.
      useGraphStore.getState().refreshSpatialFx().catch(() => {});
      return cue;
    } catch (e) {
      console.error('[storeCue] Failed:', e);
      toast.error('Failed to store cue: ' + e);
      throw e;
    }
  },

  storeScoreCue: async (cueData) => {
    try {
      const cue = await invoke<CueData>('store_score_cue', { request: cueData });
      const cues = [...get().cues, cue];
      set({ cues });
      saveToStorage(cues);
      return cue;
    } catch (e) {
      console.error('[storeScoreCue] Failed:', e);
      toast.error('Failed to store cue: ' + e);
      throw e;
    }
  },

  recallCue: async (cueId: string, opts) => {
    if (get().isRecalling) return; // empêche les recalls concurrents
    const cue = get().cues.find((c) => c.id === cueId);
    if (!cue) return;
    // Le recall d'une cue armée consomme l'arm — sinon le GO suivant
    // re-tirerait la cue déjà courante (piège console classique).
    if (get().armedCueId === cueId) set({ armedCueId: null });
    // Toute nouvelle recall annule les timers pendus (pre_wait/follow) —
    // sinon un timer armé pour une autre cue tirerait au milieu de ce
    // recall, même si la nouvelle cue n'a pas de pre_wait.
    get().cancelPendingTimers();
    // Pre-wait : le recall part après N s (compte à rebours sur la cue).
    // Toute nouvelle action annule ce timer (cancelPendingTimers).
    if (!opts?.skipPreWait && cue.pre_wait != null && cue.pre_wait > 0) {
      pendingTimer = setTimeout(() => {
        pendingTimer = null;
        set({ pending: null });
        // Le recall interne skippe le pre_wait (déjà consommé).
        void get().recallCue(cueId, { skipPreWait: true });
      }, cue.pre_wait * 1000);
      set({ pending: { cueId, kind: 'pre_wait', deadline: Date.now() + cue.pre_wait * 1000 } });
      return;
    }
    set({ isRecalling: true });
    try {
      const cueOut = opts?.fadeOverride != null ? { ...cue, fade_duration: opts.fadeOverride } : cue;
      await invoke('recall_cue', { cue: cueOut, timeOffset: opts?.timeOffset ?? null });
      // Le recall réécrit zones/modulations/canaux objets côté backend —
      // le panneau FX et les wireframes 3D lisent le store frontend et
      // doivent être rafraîchis, sinon ils affichent l'état d'avant-recall
      // (fire-and-forget : hors chemin critique du timing live).
      const { useGraphStore } = await import('./useGraphStore');
      useGraphStore.getState().refreshSpatialFx().catch(() => {});
      const idx = get().cues.findIndex((c) => c.id === cueId);
      set({ currentCueIndex: idx });
      sendFeedback(get().cues, idx);
      // Follow : auto-GO de la cue suivante N s après l'exécution.
      if (cue.follow != null && cue.follow > 0 && idx + 1 < get().cues.length) {
        const nextCue = get().cues[idx + 1];
        pendingTimer = setTimeout(() => {
          pendingTimer = null;
          set({ pending: null });
          get().recallCue(nextCue.id);
        }, cue.follow * 1000);
        set({ pending: { cueId: nextCue.id, kind: 'follow', deadline: Date.now() + cue.follow * 1000 } });
      } else if (cue.follow != null && cue.follow > 0) {
        toast.warning(`Cue "${cue.name}": follow has no next cue — it will never fire`);
      }
      // Cue legacy (pré-Phase5) : `moves` est vide, le backend a désactivé
      // les moves mais ne peut pas respawner — le graphe vit dans cue.graph.
      // Le restaurer dans l'éditeur et le rejouer, sinon le show reste muet.
      if ((!cue.moves || cue.moves.length === 0) && cue.graph) {
        const g = cue.graph as { nodes?: unknown[]; edges?: unknown[] };
        if (Array.isArray(g.nodes) && g.nodes.length > 0) {
          const { useGraphStore } = await import('./useGraphStore');
          const gs = useGraphStore.getState();
          gs.setNodes(g.nodes as never);
          gs.setEdges(Array.isArray(g.edges) ? (g.edges as never) : []);
          gs.autoSaveToEditingSlot();
          const id = await gs.playMovement(cue.name, cue.track_indices ?? [], false, '', 0, '');
          if (id) {
            toast.info(`Legacy cue "${cue.name}" — graph restored and replayed`);
          } else {
            toast.error(`Legacy cue "${cue.name}" — graph restored but replay failed`, 0);
          }
        }
      }
    } catch (e) {
      console.error('[recallCue] Failed:', e);
      toast.error('Cue recall failed: ' + e);
    } finally {
      set({ isRecalling: false });
    }
  },

  recallCuePartial: async (cueId, selection) => {
    if (get().isRecalling) return;
    const cue = get().cues.find((c) => c.id === cueId);
    if (!cue) return;
    set({ isRecalling: true });
    try {
      await invoke('recall_cue_partial', { cue, selection });
      // Même re-synchronisation que le recall complet : le backend a
      // réécrit zones/modulations/canaux/positions — le store frontend
      // doit suivre ou le panneau FX affiche l'avant-recall.
      const { useGraphStore } = await import('./useGraphStore');
      useGraphStore.getState().refreshSpatialFx().catch(() => {});
    } catch (e) {
      console.error('[recallCuePartial] Failed:', e);
      toast.error('Partial recall failed: ' + e);
    } finally {
      set({ isRecalling: false });
    }
  },

  extractCueToLive: async (cueId, selection) => {
    const cue = get().cues.find((c) => c.id === cueId);
    if (!cue) return;
    try {
      await invoke('extract_cue_to_live', { cue, selection });
      // Le backend a placé zones/modulations/canaux/positions — le store
      // frontend suit, les entités placées apparaissent tenues (CO4).
      const { useGraphStore } = await import('./useGraphStore');
      useGraphStore.getState().refreshSpatialFx().catch(() => {});
    } catch (e) {
      console.error('[extractCueToLive] Failed:', e);
      toast.error('Extract to live failed: ' + e);
    }
  },

  deleteCue: (cueId: string) => {
    const { cues, currentCueIndex } = get();
    const currentCue = currentCueIndex >= 0 ? cues[currentCueIndex] : null;
    const filtered = cues.filter((c) => c.id !== cueId);
    // Ne JAMAIS reset à -1 : le prochain GO sauterait au cue 1 au lieu de
    // suivre la position courante. Si le cue courant est supprimé, se placer
    // juste avant le cue suivant pour que GO le rappelle.
    let newIndex = -1;
    if (currentCue) {
      newIndex = currentCue.id === cueId
        ? Math.min(currentCueIndex, filtered.length) - 1
        : filtered.findIndex((c) => c.id === currentCue.id);
    }
    set({ cues: filtered, currentCueIndex: newIndex });
    // Une cue supprimée ne peut plus être tirée — l'arm ne doit pas
    // pointer une cible fantôme (le GO retomberait sur la séquentielle,
    // surprise en live).
    if (get().armedCueId === cueId) set({ armedCueId: null });
    saveToStorage(filtered);
  },

  /// Clone le snapshot d'une cue — insérée juste après la source.
  /// cue_number → null : deux cues avec le même label rendraient
  /// /stagespace/cue/recall <n> ambigu, l'opérateur réassigne.
  /// Retourne l'id du clone (le « make unique » du score en a besoin
  /// pour repointer le clip).
  duplicateCue: (cueId: string, opts?: { name?: string }): string | undefined => {
    const { cues, currentCueIndex } = get();
    const i = cues.findIndex((c) => c.id === cueId);
    if (i < 0) return undefined;
    const clone: CueData = {
      ...JSON.parse(JSON.stringify(cues[i])),
      id: `cue-${Date.now()}-${i}`,
      name: opts?.name ?? `${cues[i].name} copy`,
      cue_number: null,
    };
    const next = [...cues];
    next.splice(i + 1, 0, clone);
    const current = currentCueIndex >= 0 ? cues[currentCueIndex] : null;
    const newIndex = current ? next.findIndex((c) => c.id === current.id) : -1;
    set({ cues: next, currentCueIndex: newIndex });
    saveToStorage(next);
    return clone.id;
  },

  updateCue: (cue) => {
    const cues = get().cues.map((c) => (c.id === cue.id ? cue : c));
    set({ cues });
    saveToStorage(cues);
  },

  /// Réordonne la cue list — le numéro d'ordre (index) EST la structure
  /// du show ; cue_number reste le label OSC. currentCueIndex suit la
  /// cue courante par id, pas par position (l'index décale sinon).
  moveCue: (cueId: string, dir: -1 | 1) => {
    const { cues, currentCueIndex } = get();
    const i = cues.findIndex((c) => c.id === cueId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= cues.length) return;
    const reordered = [...cues];
    [reordered[i], reordered[j]] = [reordered[j], reordered[i]];
    const current = currentCueIndex >= 0 ? cues[currentCueIndex] : null;
    set({
      cues: reordered,
      currentCueIndex: current ? reordered.findIndex((c) => c.id === current.id) : -1,
    });
    saveToStorage(reordered);
  },

  moveCueToIndex: (cueId, targetIndex) => {
    const { cues, currentCueIndex } = get();
    const from = cues.findIndex((c) => c.id === cueId);
    if (from < 0) return;
    const to = Math.max(0, Math.min(cues.length - 1, targetIndex));
    if (to === from) return;
    const reordered = [...cues];
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved);
    const current = currentCueIndex >= 0 ? cues[currentCueIndex] : null;
    set({
      cues: reordered,
      currentCueIndex: current ? reordered.findIndex((c) => c.id === current.id) : -1,
    });
    saveToStorage(reordered);
  },

  sendStatusNow: () => {
    sendFeedback(get().cues, get().currentCueIndex);
  },

  cancelPendingTimers: () => {
    clearPendingTimer();
    if (get().pending !== null) set({ pending: null });
  },

  setTcChaseEnabled: (enabled: boolean) => {
    set({ tcChaseEnabled: enabled });
    safeSetItem(TC_CHASE_KEY, JSON.stringify(enabled));
  },

  handleTimecode: (tc: number) => {
    if (!Number.isFinite(tc)) return;
    const prev = get().lastTimecode;
    set({ lastTimecode: tc, lastTimecodeAt: Date.now() });
    if (!get().tcChaseEnabled) return;
    const cues = get().cues as ChaseCue[];
    const currentId =
      get().currentCueIndex >= 0 ? get().cues[get().currentCueIndex].id : null;
    // Une cue TC ignore pre_wait (le timecode EST le schedule) — le
    // follow s'applique quand même (annulé par la prochaine cue TC).
    const result = chase(prev, tc, cues, currentId);
    if (result.fire) {
      const cue = get().cues.find((c) => c.id === result.fire);
      // cancelPendingTimers DANS le guard — un tick TC pendant un recall
      // ne doit pas désarmer un pre_wait/follow pending.
      if (cue && !get().isRecalling) {
        get().cancelPendingTimers();
        void import('../utils/timerBroadcast').then((m) => m.broadcastTimerCancel());
        // Le timecode EST le schedule : pre_wait ignoré pour les cues TC,
        // et la trajectoire reprend à tc - cue.timecode (seek, pas t=0).
        void get().recallCue(cue.id, {
          skipPreWait: true,
          timeOffset: cue.timecode != null ? tc - cue.timecode : undefined,
        });
      }
    }
  },

  goToNextCue: async () => {
    const { cues, currentCueIndex } = get();
    if (currentCueIndex + 1 >= cues.length) {
      toast.info(cues.length === 0 ? 'No cues in list' : 'End of cue list');
      return;
    }
    const nextCue = cues[currentCueIndex + 1];
    await get().recallCue(nextCue.id);
  },

  goToPreviousCue: async () => {
    const { cues, currentCueIndex } = get();
    if (currentCueIndex <= 0) {
      toast.info(cues.length === 0 ? 'No cues in list' : 'Already at first cue');
      return;
    }
    const prevCue = cues[currentCueIndex - 1];
    await get().recallCue(prevCue.id);
  },
}));
