import React from 'react';
import { createPortal } from 'react-dom';
import { nextEnabledIndex } from '../utils/menuNav';
import { useGraphStore } from '../store/useGraphStore';
import { useCommandStore } from '../store/useCommandStore';
import { useMoveEditorStore } from '../store/useMoveEditorStore';
import { useCuelistStore } from '../store/useCuelistStore';
import { useOscArmed } from '../hooks/useOscArmed';
import { importHolProject, loadShow, loadShowFromPath, saveShow, basename } from '../utils/showFileActions';
import { useSessionStore } from '../store/useSessionStore';
import { doSetPosition, useSoundcheckStore } from '../utils/liveActionsSpatial';
import { getGraphClipboardOps } from '../utils/clipboardBus';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { checkTauri, safeInvoke, silentCatch } from '../utils/tauri';
import {
  writePositionClipboard, readPositionClipboard,
  serializePositionClipboard, parsePositionClipboard,
} from '../utils/graphClipboard';
import {
  doCueGo,
  doCueNext,
  doCuePrev,
  doGesture,
  doGo,
  doPanic,
  doSoundcheck,
  doStop,
  doTcChase,
  doToggleSelectedSlot,
  doUnsolo,
  doTape,
  tapeImport, doScoreTransportToggle, doScoreStop, doScoreJumpEvent } from '../utils/liveActions';
import { useScoreStore } from '../store/useScoreStore';
import { useRecorderStore } from '../store/useRecorderStore';
import { useModalGuardOn } from '../utils/modalGuard';
import { effectiveTrackIds } from '../utils/scoreResolve';
import { detachLaneFromClip, makeClipUnique } from '../utils/scoreDetach';
import { flattenCueClip, reportFlatten } from '../utils/scoreFlatten';
import { toast } from '../utils/toast-helpers';

/// Barre de menus applicative — squelette fixe (File/Edit/View/Show/Help,
/// mémoire musculaire) mais contenu contextuel à la surface, comme une
/// app desktop normale : le menu Show de CONDUITE parle cues (GO armé
/// nommé, recall next/prev, TC chase), celui de JEU parle jeu (gestes,
/// solo/unsolo), celui d'ATELIER reste sobre. Chaque entrée dispatch vers
/// la MÊME action que les raccourcis et les boutons — le menu est une
/// troisième porte, pas un troisième chemin de code.

interface Item {
  label: string;
  shortcut?: string;
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  onClick?: () => void;
  /// Sous-menu flyout (MEN-04) — l'entrée devient un trigger « ▸ » qui
  /// ouvre le panneau au survol/clic au lieu d'exécuter une action.
  submenu?: Entry[];
  separator?: false;
}
interface Sep {
  separator: true;
}
type Entry = Item | Sep;

interface Menu {
  label: string;
  entries: Entry[];
}

/// Panneau flyout d'un sous-menu — portal en position fixed mesurée depuis
/// le rect du trigger (un `absolute` dans le menu serait clippé par le
/// garde-fou overflow du conteneur). Clampé au viewport comme ContextMenu.
const SubMenuPanel: React.FC<{
  anchor: DOMRect;
  entries: Entry[];
  onRun: (item: Item) => void;
  onHover?: () => void;
  highlight?: number | null;
}> = ({ anchor, entries, onRun, onHover, highlight = null }) => {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = React.useState<{ x: number; y: number }>({ x: anchor.right, y: anchor.top });

  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    // Flip à gauche du menu parent si débordement à droite — les menus de
    // droite de la barre (Help) en ont besoin sur petit écran.
    const x = anchor.right + r.width + 8 > window.innerWidth
      ? Math.max(4, anchor.left - r.width)
      : anchor.right;
    const y = Math.min(anchor.top - 4, window.innerHeight - r.height - 8);
    setPos({ x, y: Math.max(4, y) });
  }, [anchor, entries.length]);

  return createPortal(
    <div
      ref={ref}
      role="menu"
      data-menubar-flyout
      onMouseEnter={onHover}
      className="fixed z-50 min-w-[200px] max-h-[calc(100vh-2rem)] overflow-y-auto bg-gray-900 border border-gray-700 rounded-md shadow-xl py-1"
      style={{ left: pos.x, top: pos.y }}
    >
      {entries.map((entry, i) =>
        'separator' in entry && entry.separator ? (
          <div key={i} className="my-1 border-t border-gray-700/60" />
        ) : (
          <button
            key={i}
            role="menuitem"
            disabled={(entry as Item).disabled}
            title={(entry as Item).disabled ? (entry as Item).disabledReason : undefined}
            onClick={() => onRun(entry as Item)}
            {...(highlight === i ? { 'data-menu-highlight': true } : {})}
            className={`w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors ${
              highlight === i
                ? 'bg-gray-700/60 text-white'
                : (entry as Item).disabled
                  ? 'text-gray-600 cursor-default'
                  : (entry as Item).danger
                    ? 'text-stagespace-danger hover:bg-stagespace-danger/15'
                    : 'text-gray-300 hover:bg-gray-700/60'
            }`}
          >
            <span className="flex-1">{(entry as Item).label}</span>
          </button>
        ),
      )}
    </div>,
    document.body,
  );
};

export const MenuBar: React.FC = () => {
  const [openMenu, setOpenMenu] = React.useState<string | null>(null);
  // Sous-menu ouvert — clé `${menu.label}:${index}` ; refermé dès qu'on
  // survole une autre entrée (comportement menubar desktop standard) ou
  // que le menu change/se ferme.
  const [openSub, setOpenSub] = React.useState<string | null>(null);
  const barRef = React.useRef<HTMLDivElement | null>(null);
  const subTriggerRefs = React.useRef(new Map<string, HTMLButtonElement>());
  // Navigation clavier (MEN-01) — highlight dans le menu ouvert et dans
  // le sous-menu ouvert. Les deux sont des INDEX dans les entries
  // correspondantes ; null = pas de highlight (navigation souris pure).
  const [highlight, setHighlight] = React.useState<number | null>(null);
  const [subHighlight, setSubHighlight] = React.useState<number | null>(null);
  // Fermeture retardée du sous-menu (hover-intent ~300ms) : viser une
  // entrée basse du flyout depuis le trigger traverse les entrées sous
  // celui-ci — sans le délai le flyout se referme avant d'être atteint.
  const subCloseTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleSubClose = React.useCallback(() => {
    if (subCloseTimer.current) clearTimeout(subCloseTimer.current);
    subCloseTimer.current = setTimeout(() => setOpenSub(null), 300);
  }, []);
  const cancelSubClose = React.useCallback(() => {
    if (subCloseTimer.current) {
      clearTimeout(subCloseTimer.current);
      subCloseTimer.current = null;
    }
  }, []);
  React.useEffect(() => () => {
    if (subCloseTimer.current) clearTimeout(subCloseTimer.current);
  }, []);

  const surface = useMoveEditorStore((s) => s.surface);
  const setSurface = useMoveEditorStore((s) => s.setSurface);
  const showExpert = useMoveEditorStore((s) => s.showExpert);
  const setShowExpert = useMoveEditorStore((s) => s.setShowExpert);
  const setShortcutsOpen = useMoveEditorStore((s) => s.setShortcutsOpen);
  const setActiveAppModal = useMoveEditorStore((s) => s.setActiveAppModal);
  const showDirty = useSessionStore((s) => s.dirty);
  const recentShows = useSessionStore((s) => s.recentShows);
  const undo = useGraphStore((s) => s.undo);
  const redo = useGraphStore((s) => s.redo);
  const canUndo = useGraphStore((s) => s.canUndo);
  const canRedo = useGraphStore((s) => s.canRedo);
  const editingSlotId = useGraphStore((s) => s.editingSlotId);
  const moveSlots = useGraphStore((s) => s.moveSlots);
  const duplicateMoveSlot = useGraphStore((s) => s.duplicateMoveSlot);
  const selectedObjIndex = useGraphStore((s) => s.selectedObjIndex);
  const emittedPositions = useGraphStore((s) => s.emittedPositions);
  const pullShowFromHost = useGraphStore((s) => s.pullShowFromHost);
  // Prefs visualiseurs — toggles du menu View.
  const consoleVisible = useCommandStore((s) => s.consoleVisible);
  const setConsoleVisible = useCommandStore((s) => s.setConsoleVisible);
  const viewerTrajectories = useGraphStore((s) => s.viewerTrajectories);
  const setViewerTrajectories = useGraphStore((s) => s.setViewerTrajectories);
  const viewerShowIdle = useGraphStore((s) => s.viewerShowIdle);
  const setViewerShowIdle = useGraphStore((s) => s.setViewerShowIdle);
  // Score — sélection + transport pour les verbes Edit/Show score.
  const scorePlaying = useScoreStore((s) => s.playing);
  const scoreLoopArmed = useScoreStore((s) => s.loopStartMs != null && s.loopEndMs != null);
  const scoreSelectedId = useScoreStore((s) => s.selectedClipId);
  const scoreClips = useScoreStore((s) => s.clips);
  const scoreCursorMs = useScoreStore((s) => s.cursorMs);
  /// Navigateur distant via bridge — le snapshot du show vit sur l'hôte.
  const isRemote = typeof window !== 'undefined' && Boolean((window as { __STAGESPACE_BRIDGE__?: boolean }).__STAGESPACE_BRIDGE__);
  const cues = useCuelistStore((s) => s.cues);
  const armedCueId = useCuelistStore((s) => s.armedCueId);
  const tcChaseEnabled = useCuelistStore((s) => s.tcChaseEnabled);
  const [armed, setArmed] = useOscArmed();

  // Clic dehors ferme le menu ouvert. Esc est délégué au modalGuard —
  // le menu ouvert est enregistré dans la stack comme n'importe quel
  // overlay : sans ça, Esc fermait le menu ET paniquait le spectacle
  // (roadtrip F1 — les deux listeners tiraient sur le même keydown).
  useModalGuardOn(openMenu !== null, () => setOpenMenu(null));
  React.useEffect(() => setOpenSub(null), [openMenu]);
  React.useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      // Les clics dans le flyout d'un sous-menu ne sont PAS « dehors » —
      // le panneau vit en portal hors de barRef : sans cette exception le
      // mousedown fermait le menu parent avant que le click n'atteigne
      // l'entrée visée (preuve live MEN-04 : detach jamais exécuté).
      if ((e.target as Element).closest?.('[data-menubar-flyout]')) return;
      if (barRef.current && !barRef.current.contains(e.target as Node)) setOpenMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('mousedown', onDown);
    };
  }, [openMenu]);

  // Label dynamique du CUE GO — « fire '2 Ensemble' » quand une cue est
  // armée (convention console : le GO dit ce qu'il va tirer).
  const armedCue = armedCueId ? cues.find((c) => c.id === armedCueId) : undefined;
  const cueGoLabel = armedCue
    ? `CUE GO — fire "${armedCue.name}"`
    : 'CUE GO — next cue';

  // Pad sélectionné — label dynamique « Stop 'ZZTest' » / « Play 'Orbit' »
  // (convention app : le menu dit ce que l'action va faire).
  const editingSlot = editingSlotId ? moveSlots.find((s) => s.id === editingSlotId) : undefined;
  const padToggleEntry: Item = editingSlot
    ? {
        label: `${editingSlot.movementId ? 'Stop' : 'Play'} "${editingSlot.name}"`,
        shortcut: 'Space',
        onClick: () => doToggleSelectedSlot('menu'),
      }
    : {
        label: 'Play/Stop pad — no move selected',
        shortcut: 'Space',
        disabled: true,
        disabledReason: 'Click a pad name first',
      };

  // OSC arm — même entrée sur toutes les surfaces, l'état reste visible.
  const oscArmEntry: Item = {
    label: armed ? 'OSC LIVE — click for DRY-RUN' : 'OSC DRY-RUN — click to go LIVE',
    checked: armed,
    onClick: () => setArmed(!armed),
  };
  const panicEntry: Item = {
    label: 'PANIC — stop + reset positions',
    shortcut: 'Esc',
    danger: true,
    onClick: () => doPanic(),
  };
  // Soundcheck — la sonde cyclique d'identification des enceintes n'avait
  // AUCUN accès UI direct (clips score ou OSC uniquement — audit U2).
  // Le ping saute dans le radar/3D : le feedback est visuel par nature.
  // Entrées état-dépendantes — start/grisé selon running (audit U2 fin).
  const scRunning = useSoundcheckStore((s) => s.running);
  const soundcheckEntries: Entry[] = [
    { separator: true },
    scRunning
      ? { label: 'Soundcheck: STOP — probe running', onClick: () => doSoundcheck('stop') }
      : { label: 'Soundcheck: start — ping each track', onClick: () => doSoundcheck('start') },
    { label: 'Soundcheck: next track', disabled: !scRunning, onClick: () => doSoundcheck('next') },
    { label: 'Soundcheck: previous track', disabled: !scRunning, onClick: () => doSoundcheck('prev') },
  ];

  // Position tape — utilité show-level indépendante de la surface :
  // capture du flux positions 30Hz pour bounce renderer externe ou
  // rehearsal à distance. Migrée du panneau « Rec » (qui mélangeait
  // deux concepts par coïncidence) — le sous-menu garde les menus
  // compacts, l'état rec reste visible sur l'entrée toggle.
  const tapeRecording = useRecorderStore((s) => s.tapeRecording);
  const tapeEntry: Item = {
    label: tapeRecording ? 'Position tape — ● REC' : 'Position tape',
    submenu: [
      tapeRecording
        ? { label: 'Tape: STOP recording', onClick: () => doTape('stop', 'menu') }
        : { label: 'Tape: record positions @30Hz', onClick: () => doTape('record', 'menu') },
      { label: 'Tape: play back the stream', onClick: () => doTape('play', 'menu') },
      { separator: true },
      { label: 'Tape: export JSON…', onClick: () => doTape('export', 'menu') },
      {
        label: 'Tape: import & play…',
        onClick: () => {
          // input file — fonctionne en webview Tauri ET navigateur bridge
          // (le dialog natif n'existe pas en remote).
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = '.json';
          input.onchange = () => {
            const f = input.files?.[0];
            if (f) tapeImport(f);
          };
          input.click();
        },
      },
    ],
  };

  // Menu Show contextuel — les verbes qui ont du sens SUR la surface.
  const showMenu: Menu =
    surface === 'conduite'
      ? {
          label: 'Show',
          entries: [
            { label: cueGoLabel, onClick: () => doCueGo('menu') },
            { label: 'Recall next cue', shortcut: 'Shift+Enter', onClick: () => doCueNext('menu') },
            { label: 'Recall previous cue', shortcut: 'Backspace', onClick: () => doCuePrev('menu') },
            { separator: true },
            {
              label: 'Chase timecode',
              checked: tcChaseEnabled,
              onClick: () => doTcChase(!tcChaseEnabled, 'menu'),
            },
            ...soundcheckEntries,
            { separator: true },
            tapeEntry,
            oscArmEntry,
            { separator: true },
            panicEntry,
          ],
        }
      : surface === 'jeu'
        ? {
            label: 'Show',
            entries: [
              { label: 'SETLIST GO — next move', shortcut: 'Enter', onClick: () => doGo('menu') },
              padToggleEntry,
              { separator: true },
              { label: 'Gesture: Explode', onClick: () => doGesture('explode', 3.0, 'menu') },
              { label: 'Gesture: Converge', onClick: () => doGesture('converge', 3.0, 'menu') },
              { label: 'Gesture: Orbit', onClick: () => doGesture('orbit', 3.0, 'menu') },
              { label: 'Gesture: Front', onClick: () => doGesture('front', 3.0, 'menu') },
              ...soundcheckEntries,
              { separator: true },
              // Unsolo — promis par le commentaire du menu mais absent :
              // après un solo, le chemin de retour doit exister partout.
              { label: 'Unsolo — replay slots stopped by solo', onClick: () => doUnsolo('menu') },
              { separator: true },
              { label: 'Stop all moves', onClick: () => doStop() },
              { separator: true },
              tapeEntry,
            oscArmEntry,
              { separator: true },
              panicEntry,
            ],
          }
      : surface === 'score'
        ? {
            // Score — transport du séquenceur backend + loop ; mêmes
            // actions que les boutons de la surface.
            label: 'Show',
            entries: [
              {
                label: scorePlaying ? 'Pause score' : 'Play score',
                shortcut: 'Space',
                onClick: () => doScoreTransportToggle('menu'),
              },
              {
                label: 'Stop score — back to start',
                disabled: !scorePlaying && scoreCursorMs === 0,
                disabledReason: 'Already stopped at the start',
                onClick: () => doScoreStop('menu'),
              },
              { separator: true },
              {
                label: 'Previous event',
                shortcut: '↑',
                onClick: () => doScoreJumpEvent(-1, 'menu'),
              },
              {
                label: 'Next event',
                shortcut: '↓',
                onClick: () => doScoreJumpEvent(1, 'menu'),
              },
              {
                label: scoreLoopArmed ? 'Disarm loop region' : 'Disarm loop region',
                disabled: !scoreLoopArmed,
                disabledReason: 'No loop armed — right-click the ruler to set bounds',
                onClick: () => useScoreStore.getState().setLoop(undefined, undefined),
              },
              { separator: true },
              { label: 'Stop all moves', onClick: () => doStop() },
              { separator: true },
              tapeEntry,
            oscArmEntry,
              { separator: true },
              panicEntry,
            ],
          }
        : {
            // Atelier — transport de répétition : les mêmes verbes mais
            // sans les gestes ni la navigation de cues de la conduite.
            label: 'Show',
            entries: [
              { label: 'SETLIST GO — next move', shortcut: 'Enter', onClick: () => doGo('menu') },
              { label: 'Stop all moves', onClick: () => doStop() },
              { separator: true },
              tapeEntry,
            oscArmEntry,
              { separator: true },
              panicEntry,
            ],
          };

  const menus: Menu[] = [
    {
      label: 'File',
      entries: [
        // La modale de confirmation est montée au niveau App — le menu ne
        // fait qu'armer le flag (un New show vide TOUT, jamais sans
        // confirmation).
        { label: 'New Show', shortcut: 'Ctrl+N', onClick: () => setActiveAppModal('new-show') },
        { separator: true },
        // Save direct si le show a déjà un chemin (convention Ctrl+S) —
        // le • signale des changements non sauvés (dirty session store).
        { label: `Save${showDirty ? ' •' : ''}`, shortcut: 'Ctrl+S', onClick: () => void saveShow() },
        { label: 'Save As…', onClick: () => void saveShow(true) },
        { label: 'Load Show…', shortcut: 'Ctrl+O', onClick: () => void loadShow() },
        // Shows récents — même chemin que loadShow sans dialog
        // (garde dirty via guardDirty, comme tout load).
        ...(recentShows.length > 0
          ? [
              { separator: true } as const,
              ...recentShows.slice(0, 5).map((p) => ({
                label: `Recent: ${basename(p)}`,
                title: p,
                onClick: () => loadShowFromPath(p),
              })),
            ]
          : []),
        // Remote UI : le store local est vide au premier accès — le
        // snapshot poussé par l'hôte au save/load fait foi.
        ...(isRemote
          ? [{ label: 'Sync show from host', onClick: () => void pullShowFromHost() }]
          : []),
        { separator: true },
        { label: 'Import Holophonix project…', onClick: () => void importHolProject() },
        // Quit — desktop uniquement (un remote navigateur ne peut pas
        // fermer la fenêtre hôte ; la croix de la titlebar a le même chemin).
        ...(isRemote ? [] : [
          { separator: true } as const,
          { label: 'Quit', onClick: () => void getCurrentWindow().close() },
        ]),
      ],
    },
    {
      label: 'Edit',
      entries: [
        // MEN-02/03 — le bloc undo/clipboard est CONTEXTUEL à la surface :
        // en Score les raccourcis clavier agissent sur le domaine score
        // (pile undoScore, clips Ctrl+C/V/D) — le menu est la troisième
        // porte des MÊMES verbes, pas une porte vers le graphe qui serait
        // un domaine étranger ici.
        ...(surface === 'score'
          ? ((): Entry[] => {
              const sc = useScoreStore.getState();
              const sel = sc.selectedClipId;
              const multi = sc.selClipIds;
              const noSelDis = { disabled: true, disabledReason: 'Select a clip in the score timeline' };
              return [
                {
                  label: 'Undo',
                  shortcut: 'Ctrl+Z',
                  disabled: sc._undo.length === 0,
                  disabledReason: 'Nothing to undo',
                  onClick: () => useScoreStore.getState().undoScore(),
                },
                {
                  label: 'Redo',
                  shortcut: 'Ctrl+Y',
                  disabled: sc._redo.length === 0,
                  disabledReason: 'Nothing to redo',
                  onClick: () => useScoreStore.getState().redoScore(),
                },
                { separator: true },
                {
                  label: 'Copy',
                  shortcut: 'Ctrl+C',
                  ...(sel ? {} : noSelDis),
                  onClick: () => {
                    const st = useScoreStore.getState();
                    st.copyClips(multi.length > 1 && sel && multi.includes(sel) ? multi : [sel!]);
                  },
                },
                {
                  label: 'Paste',
                  shortcut: 'Ctrl+V',
                  ...(sc.clipboardCount() > 0 ? {} : { disabled: true, disabledReason: 'Clipboard empty — copy a clip first' }),
                  onClick: () => useScoreStore.getState().pasteClips(useScoreStore.getState().cursorMs ?? 0),
                },
                {
                  label: 'Duplicate',
                  shortcut: 'Ctrl+D',
                  ...(sel ? {} : noSelDis),
                  onClick: () => {
                    const st = useScoreStore.getState();
                    const targets = multi.length > 1 && sel && multi.includes(sel) ? multi : [sel!];
                    for (const id of targets) st.duplicateClip(id);
                  },
                },
                { separator: true },
              ];
            })()
          : ([
              {
                label: 'Undo',
                shortcut: 'Ctrl+Z',
                disabled: !canUndo,
                disabledReason: 'Nothing to undo',
                onClick: undo,
              },
              {
                label: 'Redo',
                shortcut: 'Ctrl+Y',
                disabled: !canRedo,
                disabledReason: 'Nothing to redo',
                onClick: redo,
              },
              { separator: true },
              // Clipboard nœuds — les ops viennent du bus : useGraphClipboard
              // les enregistre tant que l'éditeur est monté. Le menu appelle
              // les MÊMES fonctions que Ctrl+C/X/V/D (troisième porte).
              ...((): Entry[] => {
                const ops = getGraphClipboardOps();
                const hasSel = ops?.hasSelection() ?? false;
                const dis = (reason: string): Pick<Item, 'disabled' | 'disabledReason'> => ({
                  disabled: true,
                  disabledReason: reason,
                });
                const noSel = !ops ? dis('Open the graph editor first') : !hasSel ? dis('Select nodes first') : {};
                return [
                  { label: 'Cut', shortcut: 'Ctrl+X', ...(!ops ? dis('Open the graph editor first') : noSel), onClick: () => ops?.cut() },
                  { label: 'Copy', shortcut: 'Ctrl+C', ...noSel, onClick: () => ops?.copy() },
                  { label: 'Paste', shortcut: 'Ctrl+V', ...(ops ? {} : dis('Open the graph editor first')), onClick: () => ops?.paste() },
                  { label: 'Duplicate', shortcut: 'Ctrl+D', ...noSel, onClick: () => ops?.duplicate() },
                ];
              })(),
              { separator: true },
            ] as Entry[])),
        // Duplicate move — cible le slot en cours d'édition, même chemin
        // que le bouton ⧉ de MovesTable.
        {
          label: editingSlot ? `Duplicate move "${editingSlot.name}"` : 'Duplicate move — no slot selected',
          ...(editingSlotId ? { onClick: () => duplicateMoveSlot(editingSlotId) } : { disabled: true, disabledReason: 'Select a move first' }),
        },
        // Score — verbes du clip sélectionné (sélection dans le store :
        // même cible que la toolbar et le menu contextuel). Détacher
        // par piste = une entrée par lane couverte.
        ...(surface === 'score'
          ? ((): Entry[] => {
              const sc = useScoreStore.getState();
              const c = scoreClips.find((x) => x.id === scoreSelectedId);
              if (!c) {
                return [{
                  label: 'Score clip — none selected',
                  disabled: true,
                  disabledReason: 'Select a clip in the score timeline',
                }];
              }
              const eff = effectiveTrackIds(c);
              const isSlot = c.ref.type === 'slot';
              const canSplit =
                isSlot && scoreCursorMs > c.startMs &&
                (c.durationMs == null || scoreCursorMs < c.startMs + c.durationMs);
              const canDetach = isSlot && eff.length > 1;
              const detachDis = { disabled: true, disabledReason: 'Only on multi-object slot clips' };
              return [
                { separator: true },
                {
                  label: 'Split clip at cursor',
                  disabled: !canSplit,
                  disabledReason: 'Cursor outside the clip (or instant marker)',
                  onClick: () => sc.splitClip(c.id, scoreCursorMs),
                },
                // « Duplicate clip » n'est PAS répété ici (MEN-02) : le
                // verbe clipboard canonique vit dans le bloc du haut avec
                // Ctrl+D — multi-aware, même cible que le clavier.
                // Glue multi-sélection (UX-008) — inverse du split : la
                // fusion n'existe que pour des fenêtres du même contenu,
                // le refus est toasté par l'action elle-même ici aussi.
                {
                  label: sc.selClipIds.length > 1 ? `Glue ${sc.selClipIds.length} clips` : 'Glue clips — select 2+',
                  shortcut: 'Ctrl+J',
                  ...(sc.selClipIds.length > 1
                    ? {
                        onClick: () => {
                          const reason = sc.glueClips(sc.selClipIds);
                          if (reason) toast.warning(`Glue impossible — ${reason}`);
                        },
                      }
                    : { disabled: true, disabledReason: 'Shift+click or marquee 2+ clips first' }),
                },
                {
                  label: 'Delete clip',
                  shortcut: 'Del',
                  onClick: () => { sc.removeClip(c.id); sc.clearScoreSelection(); },
                },
                { separator: true },
                // Detach regroupé en sous-menu (MEN-04) — 2 verbes × N
                // pistes en ligne débordaient du viewport dès 8-10 pistes
                // et rendaient Make unique/Flatten/Freeze inaccessibles.
                // Même pattern de regroupement que le « ⇱ detach ▾ » de
                // la toolbar score, déjà familier de l'opérateur.
                {
                  label: `Detach track (${eff.length})`,
                  ...(canDetach
                    ? {
                        submenu: eff.flatMap((tid): Entry[] => [
                          {
                            label: `T${tid} — to own clip`,
                            onClick: () => detachLaneFromClip(c.id, tid, false),
                          },
                          {
                            label: `T${tid} — → new move`,
                            onClick: () => detachLaneFromClip(c.id, tid, true),
                          },
                        ]),
                        onClick: () => {},
                      }
                    : { ...detachDis, submenu: [] as Entry[], onClick: () => {} }),
                },
                { separator: true },
                {
                  label: c.ref.type === 'cue' ? 'Make unique — duplicate cue' : 'Make unique — clone move',
                  disabled: !isSlot && c.ref.type !== 'cue',
                  disabledReason: 'Slot/cue clips only',
                  onClick: () => makeClipUnique(c.id),
                },
                {
                  label: 'Flatten cue → clips',
                  disabled: c.ref.type !== 'cue',
                  disabledReason: 'Cue clips only',
                  onClick: () => {
                    const r = flattenCueClip(c.id);
                    if (r) { const rep = reportFlatten(r); toast[rep.kind](rep.message); }
                  },
                },
                {
                  label: c.trackIds === undefined ? 'Freeze coverage (override)' : 'Follow live entity',
                  onClick: () => sc.setClipTrackIds(c.id, c.trackIds === undefined ? eff : undefined),
                },
              ];
            })()
          : []),
        // Copier/coller la position de l'objet sélectionné — mêmes ops
        // que Ctrl+C/V sur la vue 3D.
        ...(selectedObjIndex != null
          ? ([
              {
                label: `Copy position of object ${selectedObjIndex}`,
                shortcut: 'Ctrl+C',
                ...(emittedPositions[selectedObjIndex]
                  ? {
                      onClick: () => {
                        const p = emittedPositions[selectedObjIndex];
                        const pos: [number, number, number] = [p[0], p[1], p[2]];
                        writePositionClipboard(pos);
                        navigator.clipboard?.writeText(serializePositionClipboard(pos)).catch(() => {});
                      },
                    }
                  : { disabled: true, disabledReason: 'No emitted position yet' }),
              },
              {
                label: `Paste position to object ${selectedObjIndex}`,
                shortcut: 'Ctrl+V',
                onClick: () => {
                  const clip = readPositionClipboard();
                  if (clip) {
                    doSetPosition(selectedObjIndex, clip[0], clip[1], clip[2]);
                    return;
                  }
                  navigator.clipboard
                    ?.readText()
                    .then((text) => {
                      const parsed = parsePositionClipboard(text);
                      if (parsed) doSetPosition(selectedObjIndex, parsed[0], parsed[1], parsed[2]);
                    })
                    .catch(() => {});
                },
              },
            ] as Entry[])
          : [{
              label: 'Copy/Paste position — no object selected',
              disabled: true,
              disabledReason: 'Select an object in the 3D view or radar first',
            } as Entry]),
        { separator: true },
        { label: 'Preferences…', onClick: () => setActiveAppModal('settings') },
      ],
    },
    {
      label: 'View',
      entries: [
        { label: 'Atelier — compose', checked: surface === 'atelier', onClick: () => setSurface('atelier') },
        { label: 'Jeu — perform live', checked: surface === 'jeu', onClick: () => setSurface('jeu') },
        { label: 'Score — sequence in time', checked: surface === 'score', onClick: () => setSurface('score') },
        { label: 'Conduite — run the show', checked: surface === 'conduite', onClick: () => setSurface('conduite') },
        { separator: true },
        {
          label: 'Expert graph editor',
          checked: showExpert,
          disabled: surface !== 'atelier',
          disabledReason: 'Atelier only',
          onClick: () => setShowExpert(!showExpert),
        },
        {
          label: 'Command console — dock in Jeu/Conduite',
          checked: consoleVisible,
          onClick: () => setConsoleVisible(!consoleVisible),
        },
        { separator: true },
        {
          label: 'Trajectories — move paths in 3D viewers',
          checked: viewerTrajectories,
          onClick: () => setViewerTrajectories(!viewerTrajectories),
        },
        {
          label: 'Idle tracks — show objects without move',
          checked: viewerShowIdle,
          onClick: () => setViewerShowIdle(!viewerShowIdle),
        },
      ],
    },
    showMenu,
    {
      label: 'Help',
      entries: [
        { label: 'Keyboard shortcuts', shortcut: '?', onClick: () => setShortcutsOpen(true) },
        // Les shows exemples sont le matériel d'apprentissage — le manuel
        // les promet rechargeables « anytime from the welcome modal » ;
        // sans cette entrée ils étaient inaccessibles après le premier run.
        { label: 'Example shows…', onClick: () => setActiveAppModal('welcome') },
        {
          label: 'Documentation',
          onClick: () => {
            // Le webview desktop retiendrait window.open — il faut le
            // navigateur système. En navigateur/bridge, window.open est
            // déjà le bon chemin.
            if (checkTauri() && !('__STAGESPACE_BRIDGE__' in window)) {
              void safeInvoke('open_documentation').catch(silentCatch);
            } else {
              window.open('https://dewiweb.github.io/stagespace/', '_blank', 'noopener');
            }
          },
        },
        { separator: true },
        { label: 'About STAGESPACE', onClick: () => setActiveAppModal('about') },
      ],
    },
  ];

  const run = (item: Item) => {
    setOpenMenu(null);
    item.onClick?.();
  };

  // Navigation clavier de la menubar (MEN-01) — conventions desktop :
  // ↑↓ déplacent le highlight (wrap, sautent separators+disabled), Enter
  // active, ←→ transfèrent entre menus voisins, → entre dans le sous-menu
  // d'un trigger, ← en ressort. Le menu ouvert est modal (modalGuard) —
  // aucun raccourci live ne verra ces touches (garde isModalOpen).
  React.useEffect(() => {
    if (!openMenu) {
      setHighlight(null);
      setSubHighlight(null);
      return;
    }
    const menuIdx = menus.findIndex((m) => m.label === openMenu);
    if (menuIdx < 0) return;
    const menu = menus[menuIdx];
    const subEntry = openSub
      ? (() => {
          const idx = Number(openSub.split(':').pop());
          const e = menu.entries[idx];
          return e && 'submenu' in (e as Item) && (e as Item).submenu ? { idx, items: (e as Item).submenu! } : null;
        })()
      : null;

    const openNeighbor = (dir: 1 | -1) => {
      const next = menus[(((menuIdx + dir) % menus.length) + menus.length) % menus.length];
      setOpenMenu(next.label);
      setOpenSub(null);
      setSubHighlight(null);
      // Feedback immédiat du transfert — la première entrée activable est
      // highlightée (l'absence de feedback était le cœur du trou).
      setHighlight(nextEnabledIndex(next.entries, -1, 1) ?? null);
    };

    const onKey = (e: KeyboardEvent) => {
      if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();

      const inSub = subEntry !== null && subHighlight !== null;

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        if (inSub) {
          setSubHighlight((h) => nextEnabledIndex(subEntry!.items, h ?? (dir === 1 ? -1 : 0), dir));
          return;
        }
        const next = nextEnabledIndex(menu.entries, highlight ?? (dir === 1 ? -1 : 0), dir);
        setHighlight(next);
        // Traverser un trigger de sous-menu au clavier l'ouvre (convention
        // desktop) ; en quitter un referme le flyout.
        if (next != null) {
          const e2 = menu.entries[next] as Item;
          const key2 = `${menu.label}:${next}`;
          if (e2.submenu && !e2.disabled) {
            setOpenSub(key2);
          } else if (openSub) {
            setOpenSub(null);
            setSubHighlight(null);
          }
        }
        return;
      }

      if (e.key === 'ArrowRight') {
        if (inSub) {
          openNeighbor(1);
          return;
        }
        // Trigger de sous-menu highlighté → entrer dans le flyout
        if (subEntry && highlight === subEntry.idx) {
          setSubHighlight(nextEnabledIndex(subEntry.items, -1, 1) ?? null);
          return;
        }
        openNeighbor(1);
        return;
      }

      if (e.key === 'ArrowLeft') {
        if (inSub) {
          // Sortir du sous-menu — retour au trigger parent
          setSubHighlight(null);
          setOpenSub(null);
          setHighlight(subEntry!.idx);
          return;
        }
        openNeighbor(-1);
        return;
      }

      if (e.key === 'Enter') {
        if (inSub) {
          const target = subEntry!.items[subHighlight!] as Item;
          if (target && !target.disabled && !('separator' in target && target.separator)) run(target);
          return;
        }
        if (highlight == null) return;
        const entry = menu.entries[highlight] as Item;
        if (!entry || entry.disabled || ('separator' in entry && entry.separator)) return;
        if (entry.submenu) {
          // Enter sur un trigger ouvre le flyout et y entre
          setOpenSub(`${menu.label}:${highlight}`);
          setSubHighlight(nextEnabledIndex(entry.submenu, -1, 1) ?? null);
          return;
        }
        run(entry);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // menus est reconstruit à chaque render mais stable en contenu pendant
    // qu'un menu est ouvert — les deps réelles sont les états de navigation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openMenu, openSub, highlight, subHighlight]);

  return (
    <div ref={barRef} className="flex items-center" role="menubar">
      {menus.map((menu) => (
        <div key={menu.label} className="relative">
          <button
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={openMenu === menu.label}
            onClick={() => setOpenMenu(openMenu === menu.label ? null : menu.label)}
            // Un menu ouvert suit le survol — comportement standard des
            // menubars desktop (pas de re-clic pour changer de menu).
            onMouseEnter={() => openMenu && setOpenMenu(menu.label)}
            className={`px-2 py-1 text-xs rounded transition-colors ${
              openMenu === menu.label
                ? 'bg-gray-700 text-white'
                : 'text-gray-400 hover:text-white hover:bg-gray-800'
            }`}
          >
            {menu.label}
          </button>
          {openMenu === menu.label && (
            <div
              role="menu"
              // Garde-fou universel (MEN-04) — aucun menu ne doit plus
              // pouvoir dépasser le viewport, quel que soit son contenu
              // dynamique (recents, pistes, cues…). Le débordement devient
              // un scroll interne plutôt que des entrées inaccessibles.
              className="absolute left-0 top-full mt-0.5 min-w-[240px] max-h-[calc(100vh-2.5rem)] overflow-y-auto bg-gray-900 border border-gray-700 rounded-md shadow-xl py-1 z-50"
            >
              {menu.entries.map((entry, i) => {
                if ('separator' in entry && entry.separator) {
                  return <div key={i} className="my-1 border-t border-gray-700/60" />;
                }
                const item = entry as Item;
                const subKey = `${menu.label}:${i}`;
                if (item.submenu) {
                  const triggerRect = subTriggerRefs.current.get(subKey)?.getBoundingClientRect() ?? null;
                  return (
                    <React.Fragment key={i}>
                      <button
                        ref={(el) => {
                          if (el) subTriggerRefs.current.set(subKey, el);
                          else subTriggerRefs.current.delete(subKey);
                        }}
                        role="menuitem"
                        aria-haspopup="menu"
                        aria-expanded={openSub === subKey}
                        disabled={item.disabled}
                        title={item.disabled ? item.disabledReason : undefined}
                        onMouseEnter={() => {
                          cancelSubClose();
                          if (!item.disabled) setOpenSub(subKey);
                        }}
                        onClick={() => !item.disabled && setOpenSub(openSub === subKey ? null : subKey)}
                        {...(highlight === i && subHighlight === null ? { 'data-menu-highlight': true } : {})}
                        className={`w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors ${
                          item.disabled
                            ? 'text-gray-600 cursor-default'
                            : openSub === subKey || (highlight === i && subHighlight === null)
                              ? 'bg-gray-700/60 text-white'
                              : 'text-gray-300 hover:bg-gray-700/60'
                        }`}
                      >
                        <span className="w-3 text-center text-[10px]" />
                        <span className="flex-1">{item.label}</span>
                        <span className="text-[10px] text-gray-500">▸</span>
                      </button>
                      {openSub === subKey && triggerRect && (
                        <SubMenuPanel
                          anchor={triggerRect}
                          entries={item.submenu}
                          onRun={(sub) => run(sub)}
                          onHover={cancelSubClose}
                          highlight={subHighlight}
                        />
                      )}
                    </React.Fragment>
                  );
                }
                return (
                  <button
                    key={i}
                    role="menuitem"
                    disabled={item.disabled}
                    title={item.disabled ? item.disabledReason : undefined}
                    // Survoler une entrée ordinaire referme le sous-menu —
                    // sinon il resterait ouvert en travers du menu parent.
                    onMouseEnter={() => openSub && scheduleSubClose()}
                    onClick={() => run(item)}
                    {...(highlight === i && subHighlight === null ? { 'data-menu-highlight': true } : {})}
                    className={`w-full flex items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors ${
                      highlight === i && subHighlight === null
                        ? 'bg-gray-700/60 text-white'
                        : item.disabled
                          ? 'text-gray-600 cursor-default'
                          : item.danger
                            ? 'text-stagespace-danger hover:bg-stagespace-danger/15'
                            : 'text-gray-300 hover:bg-gray-700/60'
                    }`}
                  >
                    <span className="w-3 text-center text-[10px]">
                      {item.checked ? '✓' : ''}
                    </span>
                    <span className="flex-1">{item.label}</span>
                    {item.shortcut && (
                      <span className="text-[10px] text-gray-500">{item.shortcut}</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ))}
    </div>
  );
};
