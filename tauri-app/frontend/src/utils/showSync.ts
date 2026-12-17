/// Sync du show entre UIs (desktop ↔ navigateurs distants ↔ fenêtres
/// détachées) — le backend sert de relais :
///   mutation locale → push set_show_snapshot (débouncé)
///   → event show-state-changed → les AUTRES clients pull + apply.
/// Bidirectionnel, convergent (last-writer-wins), echo-safe :
/// chaque client ignore ses propres events (clientId) et ne repousse
/// jamais le contenu qu'il vient d'appliquer ou déjà poussé.

import { safeInvoke as invoke, silentCatch } from './tauri';
import {
  SYNC_CLIENT_ID,
  markPushed,
  isDuplicateSyncContent,
  envelopeComparable,
  isApplying,
  envelopeForSyncPush,
  isScoreKnown,
  markScoreKnown,
  canonScore,
  markScoreSynced,
  getLastSyncedScore,
  isPassiveWrite,
  hasDeferredSections,
} from './showSyncState';

const PUSH_DEBOUNCE_MS = 800;
let initialized = false;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let initialPullDone = false;

async function pushNow() {
  if (isApplying()) return;
  const { useGraphStore } = await import('../store/useGraphStore');
  const { buildShowEnvelope } = await import('../store/slices/persistenceSlice');
  let envelope = envelopeForSyncPush(await buildShowEnvelope(useGraphStore.getState()), isScoreKnown());
  // Read-before-write (bug « stop all écrase le score », roadtrip 15 déc) :
  // si la section score du snapshot a bougé depuis notre dernière synchro,
  // un pair a écrit pendant que nos pulls étaient bloqués (playback) — nous
  // sommes STALE. Pousser notre section écraserait son travail (une prise
  // matérialisée ne se rejoue pas). On omet la section — le merge backend
  // conserve l'autoritaire — et on converge par un pull. La fenêtre de
  // course résiduelle (read→write non atomique) est sub-seconde : le dernier
  // rédacteur gagne entre deux écritures simultanées, ce qui est la doctrine
  // last-writer-wins — mais plus JAMAIS un client minutes-stale.
  if ('score' in envelope) {
    const snap = await invoke<{ score?: unknown } | null>('get_show_snapshot').catch(() => null);
    const remoteCanon = snap && 'score' in (snap as object) ? canonScore((snap as { score?: unknown }).score) : null;
    if (remoteCanon !== null && remoteCanon !== getLastSyncedScore()) {
      // Même omission que le cas « jamais connu » — le helper centralise
      // la sémantique (et le merge backend conserve la section autoritaire).
      envelope = envelopeForSyncPush(envelope, false);
      // Convergence immédiate — le pull a sa propre garde playback :
      // il partira dès que possible et réconciliera les deux vérités.
      void pullNow();
    }
  }
  const json = envelopeComparable(envelope);
  if (isDuplicateSyncContent(json)) return;
  try {
    await invoke('set_show_snapshot', { clientId: SYNC_CLIENT_ID, envelope });
    markPushed(json);
    // La baseline avance avec notre propre écriture — sinon notre push
    // suivant se croirait stale de sa propre vérité.
    if ('score' in envelope) markScoreSynced(canonScore((envelope as { score?: unknown }).score));
  } catch (e) {
    console.error('[showSync] push failed:', e);
  }
}

function schedulePush() {
  // Bootstrap : tant que le pull initial n'est pas terminé, cette page ne
  // connaît pas encore l'état hôte. Laisser partir un push ici écrase le
  // snapshot autoritaire avec le localStorage vide/stale de la page fraîche
  // (race constatée au reload des captures : signalGraph hôte remplacé par []).
  if (!initialPullDone) return;
  // Les set() de l'apply déclenchent les subscriptions — repousser le
  // contenu qu'on vient de recevoir créerait un ping-pong entre clients.
  if (isApplying()) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void pushNow(), PUSH_DEBOUNCE_MS);
}

const PULL_RETRY_MS = 5000;
let pullRetryTimer: ReturnType<typeof setTimeout> | null = null;

async function pullNow() {
  const { useGraphStore } = await import('../store/useGraphStore');
  const s = useGraphStore.getState();
  // Tranche B — plus de garde playback ici : pullShowFromHost applique
  // section-aware en cours de jeu (live-safe immédiates, le reste différé)
  // et sa propre vérité backend. Bloquer ici rendrait la tranche
  // inatteignable depuis le chemin de sync.
  const ok = await s.pullShowFromHost({ quiet: true });
  initialPullDone = ok;
  const convergencePending = !ok || hasDeferredSections();
  if (convergencePending && !pullRetryTimer) {
    // Filet de convergence : si l'event de fin de jeu est raté (miroir
    // movements jamais monté à 1 → transition jamais vue), le retry
    // garantit qu'on converge quand même. En jeu, les re-pulls sont
    // cheap : le diff par section ne rejoue que ce qui a changé.
    pullRetryTimer = setTimeout(() => {
      pullRetryTimer = null;
      if (!ok || hasDeferredSections()) void pullNow();
    }, PULL_RETRY_MS);
  }
}

/// Champs "contenu de show" — un changement de l'un d'eux mérite un push.
/// (movements/positions = runtime, déjà sync via events backend.)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function contentChanged(s: any, p: any): boolean {
  return (
    s.moveSlots !== p.moveSlots ||
    s.nodes !== p.nodes ||
    s.edges !== p.edges ||
    s.setlistOrder !== p.setlistOrder ||
    s.currentSetlistIndex !== p.currentSetlistIndex ||
    s.zones !== p.zones ||
    s.modulations !== p.modulations ||
    s.objectChannels !== p.objectChannels ||
    s.kinematicSmoothing !== p.kinematicSmoothing ||
    s.holProject !== p.holProject ||
    s.manualOscIds !== p.manualOscIds ||
    s.manualPositions !== p.manualPositions ||
    s.oscAddress !== p.oscAddress ||
    s.oscPort !== p.oscPort ||
    s.oscProfile !== p.oscProfile ||
    s.oscInPort !== p.oscInPort
  );
}

export async function initShowSync() {
  if (initialized) return;
  initialized = true;

  const { useGraphStore } = await import('../store/useGraphStore');
  const { useCuelistStore } = await import('../store/useCuelistStore');
  const { useGlobalGraphStore } = await import('../store/useGlobalGraphStore');
  const { useSignalGraphStore } = await import('../store/useSignalGraphStore');
  const { useScoreStore } = await import('../store/useScoreStore');

  // Mutations locales → push débouncé — enregistrées EN PREMIER : si le
  // listen échoue, pousser doit quand même marcher (sync sortante saine).
  useGraphStore.subscribe((s, p) => {
    if (isPassiveWrite()) return;
    if (contentChanged(s, p)) schedulePush();
  });
  useCuelistStore.subscribe((s, p) => {
    if (isPassiveWrite()) return;
    if (s.cues !== p.cues) schedulePush();
  });
  useGlobalGraphStore.subscribe((s, p) => {
    if (isPassiveWrite()) return;
    if (s.nodes !== p.nodes || s.edges !== p.edges) schedulePush();
  });
  useSignalGraphStore.subscribe((s, p) => {
    if (isPassiveWrite()) return;
    if (s.nodes !== p.nodes || s.edges !== p.edges) schedulePush();
  });
  // Doc score = contenu de show — le transport (playing/cursorMs) ne
  // pousse pas, il est runtime.
  useScoreStore.subscribe((s, p) => {
    if (isPassiveWrite()) return;
    const contentChanged =
      s.clips !== p.clips ||
      s.laneStates !== p.laneStates ||
      s.durationMs !== p.durationMs ||
      s.globalFxCurves !== p.globalFxCurves ||
      s.modulationCurves !== p.modulationCurves ||
      s.objectCurves !== p.objectCurves ||
      s.spatialFxCurves !== p.spatialFxCurves ||
      s.oscCurves !== p.oscCurves;
    // Les loop points sont du contenu sauvegardé MAIS aussi mirrorés
    // par l'écho transport (`_setTransport` au premier poll : undefined
    // → null) — un transit d'écho n'est ni un load, ni un apply, ni une
    // édition : il pousse (resync) mais NE marque PAS le client sachant
    // (S8-bis — sinon toute page bootée empoisonne le snapshot). Le
    // marquage des loop points utilisateur vit dans `setLoop` lui-même.
    const loopEcho = s.loopStartMs !== p.loopStartMs || s.loopEndMs !== p.loopEndMs;
    if (contentChanged) {
      // Tout transit de contenu — apply load/pull comme édition locale —
      // fait de ce client une source honnête pour la section (S8).
      markScoreKnown();
      schedulePush();
    } else if (loopEcho) {
      schedulePush();
    }
  });

  // Fin du jeu → résorber la déferral (les sections non live-safe
  // attendent le silence pour s'appliquer).
  useGraphStore.subscribe((s, p) => {
    if (
      p.movements.length > 0 &&
      s.movements.length === 0 &&
      hasDeferredSections()
    ) {
      void pullNow();
    }
  });

  // Un pair a poussé son contenu → pull + apply (ignore son propre écho).
  try {
    const { listen } = await import('@tauri-apps/api/event');
    await listen<{ clientId?: string }>('show-state-changed', (ev) => {
      if (ev.payload?.clientId === SYNC_CLIENT_ID) return;
      pullNow().catch(silentCatch);
    });
  } catch (e) {
    console.error('[showSync] show-state-changed listen failed:', e);
  }

  void pullNow();
}
