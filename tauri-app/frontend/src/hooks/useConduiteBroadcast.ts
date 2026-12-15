/// Broadcast de l'état conduite vers la fenêtre détachable.
/// Émet `conduite:state` toutes les 500ms (état computé depuis les
/// stores) et écoute `conduite:cmd` → dispatch vers les mêmes
/// liveActions que le clavier/OSC — sémantique identique partout.
import { useEffect } from 'react';
import { emit } from '@tauri-apps/api/event';
import { safeListen } from '../utils/tauri';
import { useCuelistStore } from '../store/useCuelistStore';
import { useGraphStore } from '../store/useGraphStore';
import { doArm, doCueNext, doCuePrev, doCueRecall, doCueRecallById, doCueArm, doCueGo, doGo, doMacro, doTcChase, doTcFps, doPanic, doSlot, doSlotStop, doSlotById, doSlotStopById, doSolo, doUnsolo, doUnpark, doRehearsal } from '../utils/liveActions';
import { useShowStatusStore } from '../store/useShowStatusStore';
import { useRecorderStore } from '../store/useRecorderStore';
import { cueLabel, cueMeta, tcStr } from '../utils/showFormat';
import { computeCueGhosts } from '../components/cues/CueAuditionRadar';


/// État conduite computé depuis les stores — partagé entre le broadcast
/// (fenêtre détachée Tauri) et le fallback local de ConduitePage en
/// contexte navigateur (remote UI / dev bridge), où les stores se
/// synchronisent via le show-sync et où le broadcast n'existe pas.
export function computeConduiteState() {
  const cs = useCuelistStore.getState();
  const gs = useGraphStore.getState();
  const tcActive = cs.lastTimecode != null && Date.now() - cs.lastTimecodeAt < 1000;
  const tc = tcStr(cs.lastTimecode ?? 0, gs.timecodeFps);
  return {
        cues: cs.cues.map((c, i) => ({
          id: c.id,
          label: cueLabel(c, i),
      meta: cueMeta(c),
          current: i === cs.currentCueIndex,
          next: i === cs.currentCueIndex + 1,
        })),
        pending: cs.pending
          ? { kind: cs.pending.kind, remainingSec: Math.max(0, (cs.pending.deadline - Date.now()) / 1000) }
          : null,
        isRecalling: cs.isRecalling,
        playingCount: gs.moveSlots.filter((m) => m.movementId).length,
        playingNames: gs.moveSlots.filter((m) => m.movementId).map((m) => m.name),
        orphanCount: gs.movements.filter(
          (mv) => mv.id.startsWith('mv-') && !gs.moveSlots.some((s) => s.movementId === mv.id)
        ).length,
        tcChaseEnabled: cs.tcChaseEnabled,
        tcActive,
        tcStr: tc,
        nextSetlistName: (() => {
          const nextId =
            gs.currentSetlistIndex >= 0 && gs.currentSetlistIndex + 1 < gs.setlistOrder.length
              ? gs.setlistOrder[gs.currentSetlistIndex + 1]
              : gs.setlistOrder.length > 0 && gs.currentSetlistIndex < 0
                ? gs.setlistOrder[0]
                : null;
          return nextId ? (gs.moveSlots.find((s) => s.id === nextId)?.name ?? null) : null;
        })(),
        soloRestoreCount: gs.soloSavedIds.length,
        // Arm unifié — la fenêtre détachée affiche et navigue le MÊME
        // marqueur que la surface interne, l'OSC et le menu CUE GO.
        armedCueId: cs.armedCueId,
        // Audition de la cue armée (U3) — la fenêtre FOH voit où la cue
        // va poser les objets avant de la tirer.
        audition: (() => {
          const armedCue = cs.armedCueId ? cs.cues.find((c) => c.id === cs.armedCueId) : undefined;
          if (!armedCue) return null;
          const ghosts = computeCueGhosts(armedCue);
          if (ghosts.length === 0) return null;
          return { ghosts, emitted: Object.values(gs.emittedPositions) };
        })(),
  };
}

/// Dispatch d'une commande conduite vers les liveActions — partagé entre
/// le listener `conduite:cmd` (fenêtre détachée Tauri) et l'appel direct
/// de ConduitePage en navigateur (l'emit frontend ne quitte pas la page
/// dans le bridge : sans dispatch local, la console FOH serait muette).
export function dispatchConduiteCommand(p: string) {
      if (p.startsWith('rehearsal:')) {
        doRehearsal(p.slice(10), 'conduite-window');
        return;
      }
      if (p.startsWith('recall:')) {
        doCueRecallById(p.slice(7), undefined, 'conduite-window');
        return;
      }
      if (p.startsWith('cue:')) {
        doCueRecall(p.slice(4), undefined, 'conduite-window');
        return;
      }
      if (p.startsWith('slotstopid:')) {
        doSlotStopById(p.slice(11), 'conduite-window');
        return;
      }
      if (p.startsWith('slotid:')) {
        doSlotById(p.slice(7), 'conduite-window');
        return;
      }
      if (p.startsWith('slotstop:')) {
        doSlotStop(Number(p.slice(9)), 'conduite-window');
        return;
      }
      if (p.startsWith('slot:')) {
        doSlot(Number(p.slice(5)), 'conduite-window');
        return;
      }
      if (p.startsWith('solo:')) {
        doSolo(Number(p.slice(5)), 'conduite-window');
        return;
      }
      if (p.startsWith('cuearm:')) {
        doCueArm(p.slice(7), 'conduite-window');
        return;
      }
      // armcue:<id|none> — arm par ID direct (clic row de la fenêtre
      // détachée), écrit dans le store partagé : la main window, l'OSC
      // et le menu CUE GO visent alors la même cue.
      if (p.startsWith('armcue:')) {
        const id = p.slice(7);
        useCuelistStore.getState().armCue(id === 'none' ? null : id);
        return;
      }
      if (p.startsWith('unpark:')) {
        doUnpark(Number(p.slice(7)), 'conduite-window');
        return;
      }
      // cutfade:<id>:<sec> — UX-015 édition inline de la fade depuis la
      // fenêtre détachée ; cuemove:<id>:<idx> — UX-016 drag reorder.
      if (p.startsWith('cutfade:')) {
        const [, id, sec] = p.split(':');
        const cue = useCuelistStore.getState().cues.find((c) => c.id === id);
        const v = Number(sec);
        if (cue && Number.isFinite(v) && v >= 0) {
          useCuelistStore.getState().updateCue({ ...cue, fade_duration: Math.min(30, v) });
        }
        return;
      }
      if (p.startsWith('cuemove:')) {
        const parts = p.split(':');
        const id = parts.slice(1, -1).join(':');
        const idx = Number(parts[parts.length - 1]);
        if (Number.isFinite(idx)) useCuelistStore.getState().moveCueToIndex(id, idx);
        return;
      }
      // cuedup/cuedel — MEN-07 verbes structurels du menu cue depuis la
      // fenêtre détachée ; l'id ne contient jamais ':' (cue-<ts>-<n>).
      if (p.startsWith('cuedup:')) {
        useCuelistStore.getState().duplicateCue(p.slice(7));
        return;
      }
      if (p.startsWith('cuedel:')) {
        useCuelistStore.getState().deleteCue(p.slice(7));
        return;
      }
      if (p.startsWith('macro:')) {
        const [name, v] = p.slice(6).split(':');
        void doMacro(name, Number(v), 'conduite-window');
        return;
      }
      if (p.startsWith('tcchase:')) {
        doTcChase(p.endsWith('1'), 'conduite-window');
        return;
      }
      if (p.startsWith('tcfps:')) {
        void doTcFps(Number(p.slice(6)), 'conduite-window');
        return;
      }
      switch (p) {
        case 'go':
          doGo();
          break;
        case 'next':
          doCueNext();
          break;
        case 'prev':
          doCuePrev();
          break;
        case 'panic':
          doPanic();
          break;
        case 'arm':
          doArm(!useShowStatusStore.getState().armed);
          break;
        case 'unsolo':
          doUnsolo('conduite-window');
          break;
        case 'cuego':
          doCueGo('conduite-window');
          break;
      }
}

export function useConduiteBroadcast() {
  useEffect(() => {
    const t = setInterval(() => {
      void emit('conduite:state', computeConduiteState()).catch(() => {});
      // Heartbeat recorder — les fenêtres ouvertes en cours de prise se
      // synchronisent (la transition seule ne les atteindrait pas).
      const r = useRecorderStore.getState();
      void emit('recorder:state', { score: r.scoreRecording, since: r.scoreSince, events: r.takeEvents }).catch(() => {});
    }, 500);

    let un: (() => void) | undefined;
    // go = GO setlist (crossfade, même action que le gros GO de PerformView) ;
    // next/prev = recall cue — parité avec l'overlay conduite in-app.
    void safeListen<string>('conduite:cmd', (e) => {
      dispatchConduiteCommand(e.payload);
    }).then((u) => (un = u));

    return () => { clearInterval(t); un?.(); };
  }, []);
}
