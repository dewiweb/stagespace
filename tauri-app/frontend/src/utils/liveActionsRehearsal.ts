/// Recorder du séquenceur Score — la prise busking est matérialisée
/// en clips/courbes de la timeline (refs vivantes). Tape de positions
/// (flux 30 Hz, renderer externe). Extrait de liveActions.ts.
import { toast } from './toast-helpers';
import { safeInvoke as invoke } from './tauri';
import { emit } from '@tauri-apps/api/event';
import { rehearsalState, logAction, routeDetached } from './liveActionsShared';
import { recordingToScore } from './recordingToScore';
import { useScoreStore, liveMasterCursorMs, GLOBALFX_LANE, SPATIALFX_LANE } from '../store/useScoreStore';
import { useRecorderStore } from '../store/useRecorderStore';
import type { ScoreKeyframe } from '../store/useScoreStore';

/** /stagespace/record <start|stop> · /stagespace/rehearsal <play|clear> —
 *  Recorder du séquenceur : capture la session busking (commandes
 *  horodatées + refs typées) puis la MATÉRIALISE en clips/courbes de la
 *  timeline Score — pas de tape parallèle : la prise devient de la
 *  partition éditable (Conduite → Score → réédition → re-jeu). */
/// État recorder vers les autres fenêtres — la détachée affiche le même
/// REC que la propriétaire (T3). Ré-émis aussi au heartbeat 500ms du
/// broadcast conduite : une fenêtre ouverte en cours de prise se sync.
export function broadcastRecorderState() {
  const r = useRecorderStore.getState();
  void emit('recorder:state', { score: r.scoreRecording, since: r.scoreSince, events: r.takeEvents }).catch(() => {});
}

export function doRehearsal(action: string, from?: string) {
  // Ownership (T2) — la prise appartient à la fenêtre principale, comme
  // l'exécution des actions : une détachée forwarde, sinon la prise
  // s'armait dans la fenêtre où rien ne s'exécute (capture vide et
  // indicateur mensonger).
  if (routeDetached(`rehearsal:${action}`)) return;
  logAction('doRehearsal', from);
  const s = rehearsalState;
  switch (action) {
    case 'record': {
      s.recording = true;
      useRecorderStore.getState().setScoreRecording(true);
      broadcastRecorderState();
      s.t0 = Date.now();
      s.entries = [];
      // Punch-in unifié — le modèle magnétophone/DAW : l'enregistrement
      // EST un état du transport. La prise s'ancre au curseur, qu'il
      // roule déjà (overdub) ou qu'on le lance (transport arrêté — le
      // contenu s'entend pendant la prise, c'est le contexte musical).
      // « Append en fin » n'est plus un mode : c'est un curseur parqué
      // en fin de partition. Rolling : le transport survit à la fin du
      // contenu tant que la prise roule (sinon le scheduler y meurt).
      // Limitation assumée : seek ou wrap de boucle en cours de prise
      // désaligne le feedback visuel — la capture, elle, reste juste.
      const sc0 = useScoreStore.getState();
      // Ancre LIVE du curseur — pas le cursorMs du store, stale de
      // plusieurs secondes quand le transport roule déjà (overdub) :
      // la prise serait matérialisée d'autant en arrière du punch-in.
      s.anchorMs = liveMasterCursorMs();
      // Chaînage obligatoire : le rolling doit atterrir AVANT le play —
      // les invokes ne sont pas ordonnancés entre eux, et c'est le flag
      // qui lève le garde « partition vide » côté backend.
      void (async () => {
        await invoke('score_timeline_set_rolling', { rolling: true }).catch(() => {});
        if (!sc0.playing) await sc0.playScore({ rolling: true });
      })();
      toast.info(sc0.playing
        ? 'Score REC — overdub on the playing score'
        : 'Score REC — transport rolling from cursor');
      break;
    }
    case 'stop':
    case 'stop-live': {
      // stop-live — punch-out de la surface Jeu : clôt la prise SANS
      // arrêter le transport. En live on n'arrête jamais la musique pour
      // arrêter de capter — le couplage magnétophone ('stop') reste la
      // sémantique de studio de la surface Score, où la bobine est
      // visible. Le rolling de soutien est désarmé dans les deux cas :
      // la partition retrouve sa physique (fin de contenu = fin) — sur
      // busking de partition fraîche le transport s'y arrête naturellement
      // là où la prise s'est matérialisée, prêt pour le punch suivant.
      const live = action === 'stop-live';
      const wasRecording = s.recording;
      s.recording = false;
      if (wasRecording) { useRecorderStore.getState().setScoreRecording(false); broadcastRecorderState(); }
      // STOP est sans ambiguïté : hors enregistrement il coupe la
      // lecture score ; en enregistrement il clôt la prise.
      if (!wasRecording) {
        if (!live) useScoreStore.getState().stopScore();
        return;
      }
      const take = recordingToScore(s.entries);
      s.entries = [];
      // Magnétophone : ⏹ clôt la prise ET arrête le transport — même
      // geste, même finalité, dans les deux contextes (décision design).
      void invoke('score_timeline_set_rolling', { rolling: false }).catch(() => {});
      if (!live) useScoreStore.getState().stopScore();
      if (take.clips.length === 0 && Object.keys(take.globalFx).length === 0
          && Object.keys(take.spatialFx).length === 0
          && Object.keys(take.objectCurves).length === 0) {
        toast.warning('Empty take — nothing captured');
        return;
      }
      // La prise se matérialise là où était le curseur au moment du
      // rec — punch-in unifié, éditable immédiatement (déliage,
      // quantize, retarget…).
      const sc = useScoreStore.getState();
      const base = s.anchorMs ?? 0;
      s.anchorMs = null;
      let end = base;
      for (const c of take.clips) {
        sc.addClip(c.ref, base + c.startMs, {
          durationMs: c.durationMs,
          trackIds: c.trackIds,
        });
        end = Math.max(end, base + c.startMs + (c.durationMs ?? 0));
      }
      const mergeKfs = (
        lane: string, param: string, kfs: ScoreKeyframe[],
        cur: Record<string, ScoreKeyframe[]> | undefined,
      ) => {
        const existing = cur?.[param] ?? [];
        sc.setLaneCurve(lane, param, [...existing, ...kfs.map((k) => ({ ...k, t: k.t + base }))]);
      };
      for (const [param, kfs] of Object.entries(take.globalFx)) {
        mergeKfs(GLOBALFX_LANE, param, kfs, sc.globalFxCurves);
      }
      for (const [param, kfs] of Object.entries(take.spatialFx)) {
        mergeKfs(SPATIALFX_LANE, param, kfs, sc.spatialFxCurves);
      }
      // Trajectoires capturées — merge par lane objet (`obj-<trackId>`).
      for (const [laneId, params] of Object.entries(take.objectCurves)) {
        for (const [param, kfs] of Object.entries(params)) {
          mergeKfs(laneId, param, kfs, sc.objectCurves?.[laneId]);
        }
      }
      if (end + 1000 > sc.durationMs) sc.setDurationMs(end + 1000);
      const skippedNote = take.skipped.length
        ? ` — ${take.skipped.length} action(s) skipped: ${take.skipped.slice(0, 3).join(', ')}${take.skipped.length > 3 ? '…' : ''}`
        : '';
      toast.info(`Take materialized — ${take.clips.length} clip(s) at ${Math.round(base / 100) / 10}s${skippedNote}`);
      break;
    }
    case 'play':
      void useScoreStore.getState().playScore();
      break;
    case 'clear':
      useScoreStore.getState().clearScore();
      toast.info('Score cleared');
      break;
  }
}

/** Toggle du transport Score qui HONORE la prise — le chemin canonique
 *  des gestes opérateur (bouton transport, menu Show, Space). Contrat
 *  magnétophone : pendant une prise, stopper le transport clôt la prise
 *  — sinon la capture continuait en wall-clock sur une timeline arrêtée
 *  et la matérialisation projetait du temps mort (corruption silencieuse
 *  de la prise par le bouton le plus basique du transport, trou T1). */
export function doScoreTransportToggle(from?: string) {
  const ss = useScoreStore.getState();
  if (ss.playing) {
    if (rehearsalState.recording) doRehearsal('stop', from);
    else ss.stopScore();
  } else {
    void ss.playScore();
  }
}

/** Position stream tape — enregistre les positions émises à ~30Hz et
 *  rejoue le flux pour un bounce/renderer externe (binaural côté
 *  renderer — STAGESPACE ne rend pas l'audio). */
export function doTape(action: 'record' | 'stop' | 'play' | 'export', from?: string) {
  logAction('doTape', from);
  if (action === 'record' || action === 'stop') {
    const on = action === 'record';
    invoke('set_pos_tape_record', { on })
      .then(() => toast.info(on ? 'Tape REC — positions @30Hz' : 'Tape STOP'))
      .catch((e) => toast.error('Tape failed: ' + e));
  } else if (action === 'export') {
    invoke<string>('get_pos_tape').then((json) => {
      const blob = new Blob([json], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'position-tape.sstape.json';
      a.click();
      URL.revokeObjectURL(a.href);
    }).catch((e) => toast.error('Tape export failed: ' + e));
  } else {
    invoke<string>('get_pos_tape').then((json) =>
      invoke('play_pos_tape', { json })
    ).then(() => toast.info('Tape PLAY — injecting at real-time pace'))
     .catch((e) => toast.error('Tape play failed: ' + e));
  }
}

export function tapeImport(file: File) {
  const reader = new FileReader();
  reader.onload = () => {
    invoke('play_pos_tape', { json: reader.result as string })
      .then(() => toast.info('Tape imported — playing'))
      .catch((e) => toast.error('Invalid tape: ' + e));
  };
  reader.readAsText(file);
}

