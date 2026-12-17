/// Méthodes live/playback du slice MoveSlots — extraites de
/// moveSlotsSlice.ts (règle modularisation). playSlot/stopSlot/goToNextMove/
/// syncSlotMovements — le chemin critique du show, inchangé.
import { safeInvoke as invoke, feLog } from '../../utils/tauri';
import { toast } from '../../utils/toast-helpers';
import { useCuelistStore } from '../useCuelistStore';
import { useScoreStore } from '../useScoreStore';
import { clipInstancesAdoptManuals, clipInstancesOfSlot } from '../../utils/scoreClipAdoption';
import type { StateCreator } from 'zustand';
import type { MoveSlotsSlice, MoveSlotsStore } from './moveSlotsSlice';
import {
  normalizeSlot,
  saveSlotsToStorage,
  extractDuration,
  computeTrackIndices,
  markFading,
  _fadingMoveIds,
  _orphanWarnedIds,
} from './moveSlotsTypes';

type CreatorArgs = Parameters<StateCreator<MoveSlotsStore, [], [], MoveSlotsSlice>>;

/// Timers de purge des slotFades — un par slot, ré-armé si le fade est
/// superseded (re-play pendant un fade-out : le 'in' remplace le 'out').
const _slotFadeTimers = new Map<string, ReturnType<typeof setTimeout>>();

function setSlotFade(
  set: CreatorArgs[0],
  id: string,
  dir: 'in' | 'out',
  duration: number,
) {
  if (_slotFadeTimers.has(id)) {
    clearTimeout(_slotFadeTimers.get(id)!);
    _slotFadeTimers.delete(id);
  }
  if (duration <= 0) {
    set((s) => {
      if (!(id in s.slotFades)) return {};
      const next = { ...s.slotFades };
      delete next[id];
      return { slotFades: next };
    });
    return;
  }
  set((s) => ({
    slotFades: { ...s.slotFades, [id]: { dir, until: Date.now() + duration * 1000 } },
  }));
  _slotFadeTimers.set(id, setTimeout(() => {
    _slotFadeTimers.delete(id);
    set((s) => {
      if (!(id in s.slotFades)) return {};
      const next = { ...s.slotFades };
      delete next[id];
      return { slotFades: next };
    });
  }, duration * 1000 + 100));
}

/// Fade des instances CLIP d'un slot — la complétion vocale des stops
/// opérateur quand l'instance manuelle a été adoptée (write-through) ou
/// n'existe pas. Ne touche que les moves score du slot, jamais les
/// autres voix de la partition.
function fadeClipInstancesOfSlot(
  get: () => MoveSlotsStore,
  slotId: string,
  fadeDuration: number,
) {
  const ids = clipInstancesOfSlot(
    slotId,
    get().movements,
    useScoreStore.getState().clips,
  );
  for (const moveId of ids) {
    const fade = Math.max(fadeDuration, 0.3);
    // Marquage — une voix clip en fade-out ne doit pas adopter un
    // re-tir manuel dans la fenêtre (même course que l'adoption reverse).
    markFading(moveId, fade);
    void get().stopMovementWithFade(moveId, fade).catch(() => {});
  }
}

export const createSlotPlaybackMethods = (set: CreatorArgs[0], get: CreatorArgs[1]): Pick<MoveSlotsSlice, 'playSlot' | 'stopSlot' | 'stopSlotWithFade' | 'goAllSlots' | 'stopAllSlots' | 'editSlotGraph' | 'saveEditorToSlot' | 'goToNextMove' | 'syncSlotMovements'> => ({
  playSlot: async (id) => {
    const found = get().moveSlots.find((s) => s.id === id);
    if (!found) return false;
    // Défensif : backfill des champs récents si le slot est arrivé brut
    // dans le store (tests, restauration partielle).
    const slot = normalizeSlot(found);
    // Anti double-clic : déjà en lecture ou activation en cours → objectif atteint
    if (slot.movementId || get().pendingPlays.includes(id)) {
      return true;
    }

    const { holProject, manualOscIds } = get();
    const movementId = `mv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    // Setter movementId ET pendingPlays IMMÉDIATEMENT (avant tout await).
    // - movementId permet à stopSlot de fonctionner tout de suite
    // - pendingPlays empêche syncSlotMovements de nettoyer le movementId
    //   pendant que activate_move est en cours
    set((s) => ({
      moveSlots: s.moveSlots.map((sl) => sl.id === id ? { ...sl, movementId } : sl),
      pendingPlays: [...s.pendingPlays, id],
    }));
    feLog(`[playSlot] START slot=${id} movementId=${movementId}`);

    try {
      let graphJson = slot.graphJson;
      if (!graphJson) {
        const { SHAPE_PRESETS } = await import('../../utils/shapePresets');
        const preset = SHAPE_PRESETS.find((p) => p.id === slot.templateId) ?? SHAPE_PRESETS[0];
        const built = preset.build(slot.trackIds.length);
        graphJson = { nodes: built.nodes, edges: built.edges };
        set((s) => {
          const newSlots = s.moveSlots.map((sl) => sl.id === id ? { ...sl, graphJson } : sl);
          saveSlotsToStorage(newSlots);
          return { moveSlots: newSlots };
        });
      }

      // Si c'est le slot édité, utiliser les nodes/edges courants du store
      // (plus à jour que slot.graphJson — ex: après un dessin de spline,
      // l'auto-save n'a pas forcément encore synchronisé slot.graphJson)
      const isEditing = get().editingSlotId === id;
      if (isEditing) {
        const currentNodes = get().nodes;
        const currentEdges = get().edges;
        if (currentNodes?.length > 0) {
          graphJson = { nodes: currentNodes, edges: currentEdges };
        }
      }

      // Request via le builder partagé (utils/slotActivation) — le même
      // chemin sert le score timeline : un clip Slot rejoue ce payload.
      const { buildSlotActivation } = await import('../../utils/slotActivation');
      const { request } = await buildSlotActivation(
        slot, graphJson, { holProject, manualOscIds }, movementId,
      );

      await invoke('activate_move', { request });
      // Transform per-move (0.8.0) : les macros spatiales du slot voyagent
      // dans l'animation payload → seedées au worker (espace local), plus
      // poussées au merge global. Le global reste où l'opérateur l'a mis —
      // fin du modèle console « preset qui écrase » (fiction A5).
      // Succès : retirer du pending — movementId est déjà setté
      set((s) => ({
        pendingPlays: s.pendingPlays.filter((pid) => pid !== id),
      }));
      setSlotFade(set, id, 'in', slot.fadeIn ?? 0);
      saveSlotsToStorage(get().moveSlots);
      feLog(`[playSlot] DONE slot=${id} movementId=${movementId}`);
      // Fire-and-forget : le movementId est déjà setté sur le slot,
      // refreshMovements sert seulement à mettre à jour le panneau d'inspection
      get().refreshMovements();
      return true;
    } catch (e) {
      console.error(`[playSlot] FAILED slot=${id}:`, e);
      toast.error('Move failed: ' + e);
      // Reset movementId (setté optimistement) + pending — sinon le slot
      // afficherait "playing" pour toujours alors que rien ne tourne.
      set((s) => {
        const newSlots = s.moveSlots.map((sl) => sl.id === id ? { ...sl, movementId: null } : sl);
        saveSlotsToStorage(newSlots);
        return {
          moveSlots: newSlots,
          pendingPlays: s.pendingPlays.filter((pid) => pid !== id),
          // Surface d'erreur persistante — le toast part, la pill reste.
          playError: String(e),
          status: 'error' as const,
        };
      });
      return false;
    }
  },

  stopSlot: async (id) => {
    const slot = get().moveSlots.find((s) => s.id === id);
    if (!slot?.movementId) {
      // Même complétion que stopSlotWithFade — la voix clip du slot.
      fadeClipInstancesOfSlot(get, id, 0);
      return;
    }
    const movementId = slot.movementId;
    // Stop opérateur → désarmer les pre_wait/follow pendus : sinon une cue
    // armée ressuscite le move N secondes après le stop (audit P2).
    void import('../useCuelistStore').then((m) =>
      m.useCuelistStore.getState().cancelPendingTimers(),
    );
    void import('../../utils/timerBroadcast').then((m) => m.broadcastTimerCancel());
    try {
      await get().stopMovement(movementId);
    } catch (e) {
      // NE PAS clearer movementId — le move backend tourne probablement encore.
      // Garder le lien permet retry + reconcile via syncSlotMovements.
      console.error(`[stopSlot] FAILED slot=${id}:`, e);
      toast.error(`Stop failed for "${slot.name}" — movement may still be running: ${e}`);
      return;
    }
    set((s) => {
      const newSlots = s.moveSlots.map((sl) =>
        sl.id === id ? { ...sl, movementId: null, lastMovementId: sl.movementId ?? sl.lastMovementId } : sl
      );
      saveSlotsToStorage(newSlots);
      return { moveSlots: newSlots };
    });
    setSlotFade(set, id, 'out', 0);
  },

  stopSlotWithFade: async (id, fadeDuration) => {
    const slot = get().moveSlots.find((s) => s.id === id);
    if (!slot?.movementId) {
      // Pas d'instance manuelle — mais une instance CLIP du même slot peut
      // être en jeu (adoption, lecture score) : le pad contrôle la VOIX du
      // slot, pas seulement l'instance manuelle — sinon le stop devenait
      // un no-op mensonger après le handover write-through.
      fadeClipInstancesOfSlot(get, id, fadeDuration);
      return;
    }
    const movementId = slot.movementId;
    feLog(`[stopSlotWithFade] slot=${id} movementId=${movementId} fade=${fadeDuration}`);
    void import('../useCuelistStore').then((m) =>
      m.useCuelistStore.getState().cancelPendingTimers(),
    );
    void import('../../utils/timerBroadcast').then((m) => m.broadcastTimerCancel());
    try {
      await get().stopMovementWithFade(movementId, fadeDuration);
    } catch (e) {
      // NE PAS clearer movementId — même raison que stopSlot.
      console.error(`[stopSlotWithFade] FAILED slot=${id}:`, e);
      toast.error(`Fade-out failed for "${slot.name}" — movement may still be running: ${e}`);
      return;
    }
    // Succès : le fade tourne en arrière-plan côté backend — clearer le lien
    // tout de suite pour permettre de re-jouer pendant le fade, et marquer
    // l'id comme "en fade" pour que syncSlotMovements ne le flagge pas orphelin.
    markFading(movementId, fadeDuration);
    setSlotFade(set, id, 'out', fadeDuration);
    set((s) => {
      const newSlots = s.moveSlots.map((sl) =>
        sl.id === id ? { ...sl, movementId: null, lastMovementId: sl.movementId ?? sl.lastMovementId } : sl
      );
      saveSlotsToStorage(newSlots);
      return { moveSlots: newSlots };
    });
  },

  goAllSlots: async () => {
    const pending = get().pendingPlays;
    const slots = get().moveSlots.filter((s) => !s.movementId && !pending.includes(s.id));
    for (const slot of slots) {
      await get().playSlot(slot.id);
    }
  },

  stopAllSlots: async () => {
    const slots = get().moveSlots.filter((s) => s.movementId);
    await Promise.all(slots.map((s) => get().stopSlot(s.id)));
  },

  editSlotGraph: (id) => {
    // Sélectionner le slot pour édition (sync tracks + graphe)
    get().selectSlotForEditing(id);
  },

  saveEditorToSlot: (id) => {
    // Le graphe est déjà auto-sauvé dans le slot par autoSaveToEditingSlot
    // (useGraphStore.ts). Cette fonction ne fait que le hot-swap si le slot
    // est en cours de lecture.
    const slot = get().moveSlots.find((s) => s.id === id);
    if (slot?.movementId && slot?.graphJson) {
      const { holProject, manualOscIds } = get();
      const trackIndices = computeTrackIndices(slot.trackIds, holProject, manualOscIds);
      import('../../components/nodeParamSchema').then(({ prepareGraphForSave }) => {
        const graphData = prepareGraphForSave(slot.graphJson!.nodes, slot.graphJson!.edges);
        invoke('update_move_graph_merged', {
          movementId: slot.movementId,
          graphJson: graphData,
          fadeDuration: 0.3,
          duration: extractDuration(slot.graphJson!.nodes),
          oscIds: slot.trackIds,
          trackIndices,
        }).catch((e) => {
          console.error('[saveEditorToSlot] update_move_graph_merged failed:', e);
          toast.error(`Hot-swap failed for "${slot.name}": ${e}`);
        });
      });
    }
  },

  goToNextMove: async () => {
    // Guard show — un GO pendant un recall intercalerait des stop/play
    // entre le kill-all et le respawn ; et tout timer pendu (pre_wait/
    // follow) doit être désarmé. Même garde que liveActions.doGo, ici au
    // niveau store pour couvrir les appels UI directs.
    const { useCuelistStore } = await import('../useCuelistStore');
    const cueStore = useCuelistStore.getState();
    if (cueStore.isRecalling) {
      return { ok: false, message: 'Busy — a cue recall is in progress' };
    }
    cueStore.cancelPendingTimers();
    const { broadcastTimerCancel } = await import('../../utils/timerBroadcast');
    broadcastTimerCancel();

    const { setlistOrder, currentSetlistIndex, moveSlots } = get();
    if (setlistOrder.length === 0) {
      return { ok: false, message: 'Empty setlist — add moves to the setlist' };
    }

    const nextIndex = currentSetlistIndex + 1;
    if (nextIndex >= setlistOrder.length) {
      return { ok: false, message: 'End of setlist reached' };
    }

    const nextSlotId = setlistOrder[nextIndex];
    const nextSlot = moveSlots.find((s) => s.id === nextSlotId);
    if (!nextSlot) {
      return { ok: false, message: `Move "${nextSlotId}" not found` };
    }

    // 1. Stopper tous les moves actifs avec fade
    //    Le backend attend la fin du fade avant de résoudre la promesse
    const activeSlots = moveSlots.filter((s) => s.movementId);
    if (activeSlots.length > 0) {
      const fadeDur = nextSlot.fadeDuration ?? 2.0;
      await Promise.all(activeSlots.map((s) => get().stopSlotWithFade(s.id, fadeDur)));
    }

    // 2. Ne pas avancer si le slot cible a une activation en cours (anti double-GO)
    if (get().pendingPlays.includes(nextSlotId)) {
      return { ok: false, message: `Move "${nextSlot.name}" is already activating — wait` };
    }

    // 3. Lancer le prochain move — n'avancer l'index QUE sur succès,
    //    sinon le GO suivant skipperait un move jamais lancé.
    const ok = await get().playSlot(nextSlotId);
    if (!ok) {
      return { ok: false, message: `GO FAILED: "${nextSlot.name}" did not start (see error above)` };
    }

    // 4. Avancer l'index
    set({ currentSetlistIndex: nextIndex });

    const total = setlistOrder.length;
    return { ok: true, message: `GO: "${nextSlot.name}" (${nextIndex + 1}/${total})` };
  },

  syncSlotMovements: () => {
    // Nettoyer les movementIds qui ne sont plus actifs côté backend.
    // Ignore les slots en pending (pendingPlays) car leur move n'est pas encore créé.
    const { movements, moveSlots, pendingPlays } = get();
    const activeIds = new Set(movements.map((m) => m.id));
    const hasStale = moveSlots.some(
      (s) => s.movementId && !pendingPlays.includes(s.id) && !activeIds.has(s.movementId)
    );
    if (hasStale) {
      set((s) => {
        const newSlots = s.moveSlots.map((sl) =>
          sl.movementId && !s.pendingPlays.includes(sl.id) && !activeIds.has(sl.movementId)
            ? { ...sl, movementId: null, lastMovementId: sl.movementId }
            : sl
        );
        saveSlotsToStorage(newSlots);
        return { moveSlots: newSlots };
      });
    }
    // Direction inverse : moves backend (mv-*) que plus aucun slot ne track.
    // Cas typique : un recall de cue respawn les moves sous l'id du
    // SNAPSHOT (≠ movementId runtime du slot) — on rebind par nom+scope
    // plutôt que de laisser l'UI afficher "ready" pendant que le move
    // tourne. Un slot déjà lié ou un nom ambigu ne rebind pas.
    {
      const tracked = new Set(
        get().moveSlots.map((s) => s.movementId).filter(Boolean)
      );
      const untracked = movements.filter(
        (m) => m.id.startsWith('mv-') && !tracked.has(m.id) && !_fadingMoveIds.has(m.id)
      );
      if (untracked.length > 0) {
        const freeByName = new Map<string, number>();
        for (const sl of get().moveSlots) {
          if (!sl.movementId) freeByName.set(sl.name, (freeByName.get(sl.name) ?? 0) + 1);
        }
        const bindings = new Map<string, string>();
        const usedMoves = new Set<string>();
        // Passe 0 — rebind EXACT par slot_id du snapshot (U1) : le store
        // estampille chaque move du slot qui le pilotait. L'identité est
        // stable — insensible aux renommages (passe 2) et aux ids runtime
        // timestampés qui ne recroisent jamais l'id sémantique du snapshot
        // (passe 1). La cue courante prime en cas de doublon inter-cues.
        {
          const cs = useCuelistStore.getState();
          const current = cs.currentCueIndex >= 0 ? cs.cues[cs.currentCueIndex] : undefined;
          const ordered = current ? [current, ...cs.cues] : cs.cues;
          const slotIdOf = (moveId: string): string | undefined => {
            for (const cue of ordered) {
              const snap = cue.moves?.find((mv) => mv.id === moveId && mv.slot_id);
              if (snap?.slot_id) return snap.slot_id;
            }
            return undefined;
          };
          for (const m of untracked) {
            const slotId = slotIdOf(m.id);
            if (!slotId) continue;
            const sl = get().moveSlots.find(
              (s) => s.id === slotId && !s.movementId && !bindings.has(s.id)
            );
            if (!sl) continue;
            bindings.set(sl.id, m.id);
            usedMoves.add(m.id);
          }
        }
        // Passe 1 — rebind EXACT par lastMovementId : un recall respawn
        // les moves du cue sous l'id du snapshot (= l'id que le slot
        // portait au store). Le match par id survit aux renames, à la
        // différence du match par nom de la passe 2.
        for (const m of untracked) {
          const sl = get().moveSlots.find(
            (s) => !s.movementId && !bindings.has(s.id) && s.lastMovementId === m.id
          );
          if (!sl) continue;
          bindings.set(sl.id, m.id);
          usedMoves.add(m.id);
        }
        for (const m of untracked) {
          if (usedMoves.has(m.id)) continue;
          // Nom unique parmi les slots libres — sinon ambigu, pas de rebind.
          if ((freeByName.get(m.name) ?? 0) !== 1) continue;
          const sl = get().moveSlots.find(
            (s) =>
              !s.movementId &&
              !bindings.has(s.id) &&
              s.name === m.name &&
              (s.isPreview ?? false) === m.is_preview
          );
          if (!sl) continue;
          bindings.set(sl.id, m.id);
          usedMoves.add(m.id);
        }
        if (bindings.size > 0) {
          set((s) => {
            const newSlots = s.moveSlots.map((sl) =>
              bindings.has(sl.id) ? { ...sl, movementId: bindings.get(sl.id)! } : sl
            );
            saveSlotsToStorage(newSlots);
            return { moveSlots: newSlots };
          });
        }
      }
    }
    // Orphelins restants : deactivate IPC échoué, crash du watcher,
    // recall ambigu. On ne les touche PAS automatiquement (risque de tuer
    // un move voulu) — signalés une fois par id, STOP ALL les arrête.
    const trackedIds = new Set(
      get().moveSlots.map((s) => s.movementId).filter(Boolean)
    );
    const orphans = movements.filter(
      (m) => m.id.startsWith('mv-')
        && !trackedIds.has(m.id)
        && !_fadingMoveIds.has(m.id)
        && !_orphanWarnedIds.has(m.id)
    );
    if (orphans.length > 0) {
      orphans.forEach((o) => _orphanWarnedIds.add(o.id));
      toast.warning(`${orphans.length} orphan move(s) running without a slot — use STOP ALL to clear`);
      console.warn('[syncSlotMovements] orphan movements:', orphans.map((o) => o.id));
    }
    // Adoption — une instance clip fraîche supplante l'instance manuelle
    // vivante du même slot (write-through handover, design §Write-through).
    // Le point de reconciliation naturel : ce funnel tourne déjà à chaque
    // mouvement de la population runtime, dans toutes les fenêtres —
    // les stops étant idempotents côté backend, la duplication de tir
    // entre fenêtres est sans conséquence.
    clipInstancesAdoptManuals({
      movements,
      clips: useScoreStore.getState().clips,
      moveSlots: get().moveSlots,
      stopMovementWithFade: get().stopMovementWithFade,
      // Discriminant des voix mourantes — une instance clip en fade-out
      // (reverse-adoptée ou stoppée opérateur) n'a pas d'autorité d'adoption.
      fadingMoveIds: _fadingMoveIds,
    });
  },
});
