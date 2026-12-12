/// Page conduite détachable — adapter fenêtre secondaire (WebviewWindow
/// "conduite"). Reçoit l'état du thread principal via `conduite:state`,
/// renvoie les commandes par `conduite:cmd`, et lit directement les
/// stores partagés (showLog via l'event `show-log`, parked/armed via
/// useShowStatusStore) — chaque webview a son propre contexte JS mais
/// les events Tauri sont globaux.
import React from 'react';
import { emit } from '@tauri-apps/api/event';
import { checkTauri, safeListen } from '../utils/tauri';
import { useShowStatusStore, startShowStatusPolling } from '../store/useShowStatusStore';
import { useGraphStore } from '../store/useGraphStore';
import { ConduiteView } from '../components/conduite/ConduiteView';
import { computeConduiteState, dispatchConduiteCommand } from '../hooks/useConduiteBroadcast';
import { initShowSync } from '../utils/showSync';
import type { ConduiteViewState } from '../components/conduite/types';

/// En contexte Tauri réel la fenêtre détachée est pilotée exclusivement
/// par le broadcast de la main window — JAMAIS par un calcul local (les
/// stores n'y sont pas synchronisés : un fallback lirait un état divergent).
/// En navigateur (remote UI / dev bridge), le broadcast n'existe pas —
/// mais les stores se synchronisent via le show-sync : le calcul local
/// lit alors le MÊME état que la page principale, par construction.
/// Attention : le shim bridge installe __TAURI_INTERNALS__ — checkTauri()
/// seul ne suffit pas, il faut exclure __STAGESPACE_BRIDGE__ (même pattern
/// que Titlebar/WindowResizeHandles).
const inTauri = checkTauri()
  && typeof window !== 'undefined'
  && !('__STAGESPACE_BRIDGE__' in window);

/// Payload broadcasté par useConduiteBroadcast (main window, 500ms).
type BroadcastState = {
  cues: ConduiteViewState['cues'];
  pending: ConduiteViewState['pending'];
  isRecalling: boolean;
  playingCount: number;
  playingNames: string[];
  orphanCount: number;
  tcChaseEnabled: boolean;
  tcActive: boolean;
  tcStr: string;
  nextSetlistName: string | null;
  soloRestoreCount: number;
  armedCueId: string | null;
  audition: ConduiteViewState['audition'];
};

// Commands : Tauri → events vers la main window (dispatch unique) ;
// navigateur → dispatch local direct (l'emit frontend ne sort pas de la
// page dans le bridge — sans ça la console FOH serait muette).
const cmd = inTauri
  ? (c: string) => void emit('conduite:cmd', c)
  : (c: string) => dispatchConduiteCommand(c);

export const ConduitePage: React.FC = () => {
  const parked = useShowStatusStore((s) => s.parked);
  const consoleAge = useShowStatusStore((s) => s.consoleAge);
  const armed = useShowStatusStore((s) => s.armed);
  const showLog = useGraphStore((s) => s.showLog);

  const [bc, setBcState] = React.useState<BroadcastState | null>(null);
  const lastBroadcastAt = React.useRef(0);
  const setBc = React.useCallback((v: BroadcastState | null) => {
    if (v) lastBroadcastAt.current = Date.now();
    setBcState(v);
  }, []);

  React.useEffect(() => {
    let un: (() => void) | undefined;
    void safeListen<BroadcastState>('conduite:state', (e) => setBc(e.payload)).then((u) => (un = u));
    startShowStatusPolling();
    if (!inTauri) {
      // Navigateur : les stores se synchronisent — le calcul local prend
      // le relais du broadcast inexistant. Sans sync, les stores resteraient
      // vides (initShowSync ne tourne que dans AppMain, absent de cette page).
      void initShowSync();
    }
    return () => { un?.(); };
  }, [setBc]);

  // Fallback navigateur — recomputé depuis les stores synchronisés tant
  // qu'aucun broadcast frais n'arrive (en Tauri il arrive toujours, ce
  // chemin reste donc inerte dans l'app desktop).
  const [local, setLocal] = React.useState<BroadcastState | null>(null);
  React.useEffect(() => {
    if (inTauri) return;
    const t = setInterval(() => {
      if (Date.now() - lastBroadcastAt.current > 1000) {
        setLocal(computeConduiteState() as BroadcastState);
      }
    }, 500);
    return () => clearInterval(t);
  }, []);

  // Tauri : le broadcast est la seule source (comportement inchangé —
  // y compris l'affichage "waiting" tant que rien n'est arrivé).
  // Navigateur : broadcast frais prioritaire (cas hybrides), sinon calcul
  // local depuis les stores synchronisés.
  const broadcastFresh = Date.now() - lastBroadcastAt.current <= 1000;
  const effective = inTauri || broadcastFresh ? bc : local;

  // Raccourcis live de la fenêtre FOH — useLiveShortcuts n'est pas monté
  // ici : sans ça, Esc/panic était INOPÉRANT au clavier dans la fenêtre
  // détachée (trou de sécurité U10). Mêmes commandes que la surface
  // interne, routées sur le fil conduite:cmd.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cmd('panic');
      else if (e.key === 'Enter' && e.shiftKey) cmd('next');
      else if (e.key === 'Enter') cmd('go');
      else if (e.key === 'Backspace') { e.preventDefault(); cmd('prev'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const st: ConduiteViewState | null = effective
    ? { ...effective, showLog, armed, parked, consoleAge }
    : null;

  return (
    <div className="h-screen w-screen bg-stagespace-bg" style={{ background: '#0b0d12' }}>
      <ConduiteView
        st={st}
        onGo={(armed) => cmd(armed ? `recall:${armed}` : 'next')}
        onPanic={() => cmd('panic')}
        onArmToggle={() => cmd('arm')}
        onArmCue={(id) => cmd(id ? `armcue:${id}` : 'armcue:none')}
        onTcChaseToggle={() => cmd(`tcchase:${effective?.tcChaseEnabled ? 0 : 1}`)}
        onRecallCue={(id) => cmd(`recall:${id}`)}
        onGoSetlist={() => cmd('go')}
        onSetCueFade={(id, seconds) => cmd(`cutfade:${id}:${seconds}`)}
        onMoveCue={(id, targetIndex) => cmd(`cuemove:${id}:${targetIndex}`)}
        onDuplicateCue={(id) => cmd(`cuedup:${id}`)}
        onDeleteCue={(id) => cmd(`cuedel:${id}`)}
        onUnpark={(obj) => cmd(`unpark:${obj}`)}
        onUnsolo={() => cmd('unsolo')}
      />
    </div>
  );
};

export default ConduitePage;
