/// Show-control OSC `/stagespace/*` — le backend route les commandes
/// parsées via l'évènement `show-control` ; chacune est dispatchée vers
/// la MÊME fonction que le raccourci clavier correspondant (liveActions).
import { useEffect } from 'react';
import { safeListen } from '../utils/tauri';
import { useCuelistStore } from '../store/useCuelistStore';
import { useGraphStore } from '../store/useGraphStore';
import { useCommandStore } from '../store/useCommandStore';
import { useScoreStore } from '../store/useScoreStore';
import { doGo, doCueNext, doCuePrev, doCueRecall, doCueArm, doCueGo, doMacro, doTcChase, doTcFps, doPanic, doStop, doPark, doUnpark, doArm, doStatus, doSlot, doSlotStop, doSolo, doUnsolo, doSetPosition, doClearPosition, doClearAllPositions, doSetTrackPosition, doSoundcheck, doThrow, doSpatial, doAttention, doGesture, doRehearsal, doView, doShowLoad, doPoseCapture, doPoseSnap, doPoseGoto, doPoseMorph } from '../utils/liveActions';
import type { ShowCommand } from '../types/generated/ShowCommand';

interface ShowControlEvent {
  command: ShowCommand;
  from: string;
}

export function useShowControl() {
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    const setup = async () => {
      try {
        const u = await safeListen<ShowControlEvent>('show-control', (event) => {
          const cmd = event.payload.command;
          // Préfixe 'osc:' — logAction ne supprime le log local que pour
          // la provenance réseau (couverte par le broadcast backend show-log).
          // Sans ça, les actions GUI taguées ('menu', 'conduite') étaient
          // silencieusement absentes du log opérationnel (audit U14).
          const from = 'osc:' + event.payload.from;
          // Pas de log ici — il vit dans liveActions (point de passage
          // commun GUI + OSC), sinon chaque commande OSC loggerait 2×.
          switch (cmd.command) {
            case 'Go':
              doGo(from);
              break;
            case 'CueNext':
              doCueNext(from);
              break;
            case 'CuePrev':
              doCuePrev(from);
              break;
            case 'CueRecall':
              if (cmd.value != null) doCueRecall(cmd.value[0], cmd.value[1] ?? undefined, from);
              break;
            case 'Slot':
              if (cmd.value != null) doSlot(cmd.value, from);
              break;
            case 'SlotStop':
              if (cmd.value != null) doSlotStop(cmd.value, from);
              break;
            case 'Solo':
              if (cmd.value != null) doSolo(cmd.value, from);
              break;
            case 'Unsolo':
              doUnsolo(from);
              break;
            case 'Arm':
              doArm(true, from);
              break;
            case 'Disarm':
              doArm(false, from);
              break;
            case 'Status':
              doStatus();
              break;
            case 'Park':
              if (cmd.value != null) doPark(cmd.value, from);
              break;
            case 'Unpark':
              if (cmd.value != null) doUnpark(cmd.value, from);
              break;
            case 'SetPosition':
              if (cmd.value != null) doSetPosition(cmd.value[0], cmd.value[1], cmd.value[2], cmd.value[3]);
              break;
            case 'ClearPosition':
              if (cmd.value != null) doClearPosition(cmd.value);
              break;
            case 'ClearAllPositions':
              doClearAllPositions();
              break;
            case 'SetTrackPosition':
              if (cmd.value != null) doSetTrackPosition(cmd.value[0], cmd.value[1], cmd.value[2], cmd.value[3]);
              break;
            case 'Panic':
              doPanic();
              break;
            case 'Stop':
              doStop();
              break;
            case 'Timecode':
              if (cmd.value != null) {
                useCuelistStore.getState().handleTimecode(cmd.value);
                // Chase score — no-op interne si le flag est off.
                useScoreStore.getState().chaseTimecode(cmd.value);
              }
              break;
            case 'ScoreChase':
              if (cmd.value != null) useScoreStore.getState().setTcChase(Boolean(cmd.value));
              break;
            case 'Soundcheck':
              doSoundcheck(cmd.value ?? 'start');
              break;
            case 'Throw':
              doThrow(cmd.value[0], cmd.value[1], cmd.value[2], cmd.value[3], from);
              break;
            case 'Spatial':
              doSpatial(cmd.value, from);
              break;
            case 'Attention':
              doAttention(cmd.value ?? null, from);
              break;
            case 'Gesture':
              doGesture(cmd.value[0], cmd.value[1], from);
              break;
            case 'Rehearsal':
              doRehearsal(cmd.value ?? 'play', from);
              break;
            case 'CueArm':
              if (cmd.value != null) doCueArm(String(cmd.value), from);
              break;
            case 'CueGo':
              doCueGo(from);
              break;
            case 'Macro':
              if (cmd.value != null) void doMacro(cmd.value[0], cmd.value[1], from);
              break;
            case 'TimecodeChase':
              if (cmd.value != null) doTcChase(Boolean(cmd.value), from);
              break;
            case 'TimecodeFps':
              if (cmd.value != null) void doTcFps(cmd.value, from);
              break;
            case 'View':
              if (cmd.value != null) doView(cmd.value, from);
              break;
            case 'ShowLoad':
              if (cmd.value != null) doShowLoad(cmd.value, from);
              break;
            case 'PoseCapture':
              if (cmd.value != null) doPoseCapture(cmd.value[0], cmd.value[1]?.length ? cmd.value[1] : undefined, from);
              break;
            case 'PoseSnap':
              if (cmd.value != null) doPoseSnap(String(cmd.value), from);
              break;
            case 'PoseGoto':
              if (cmd.value != null) doPoseGoto(cmd.value[0], cmd.value[1] ?? undefined, undefined, from);
              break;
            case 'PoseMorph':
              if (cmd.value != null) doPoseMorph(cmd.value[0], cmd.value[1], cmd.value[2] ?? undefined, undefined, from);
              break;
            case 'CmdLine':
              // Passthrough console (A3) — la grammaire entière, présente
              // et future. machine: épargne l'historique opérateur ;
              // l'écho reste visible dans la ligne (WYSIWYG machine).
              if (cmd.value != null) {
                void useCommandStore.getState().runCommand(String(cmd.value), { machine: true, from });
              }
              break;
            case 'CueDisarm':
              // Routes dédiées → grammaire console : alignement PAR
              // CONSTRUCTION — jamais deux sémantiques à faire converger.
              void useCommandStore.getState().runCommand('disarm', { machine: true, from });
              break;
            case 'Release': {
              // release unifié — conversion obj_index → track_id (doctrine
              // namespace) puis le verbe console, qui choisit la libération
              // selon la source de contrôle.
              if (cmd.value != null) {
                const tid = useGraphStore.getState().manualOscIds[cmd.value];
                if (tid != null) {
                  void useCommandStore.getState().runCommand(`trk ${tid} release`, { machine: true, from });
                }
              }
              break;
            }
            case 'ClearProgrammer':
              // `/stagespace/clear` = portée maximale — `clear clear` de
              // la console (park survit toujours).
              void useCommandStore.getState().runCommand('clear clear', { machine: true, from });
              break;
            // PositionsQuery + PoseList : répondus côté backend (sink) — rien ici.
          }
        });
        if (cancelled) u();
        else unlisten = u;
      } catch {
        // Pas de backend (Vite seul) — silence.
      }
    };
    void setup();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);
}
