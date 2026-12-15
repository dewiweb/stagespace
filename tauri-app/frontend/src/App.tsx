import React from 'react';
import NodeEditor from './components/NodeEditor';
import Scene3D from './components/viewer3d/Scene3D';
import MovesTable from './components/panels/MovesTable';
import { PosesPanel } from './components/conduite/PosesPanel';
import CuelistPanel from './components/panels/CuelistPanel';
import ShowLogPanel from './components/panels/ShowLogPanel';
import SpatialFxPanel from './components/panels/SpatialFxPanel';
import AnimationList from './components/panels/AnimationList';
import Inspector from './components/Inspector';
import AudioPanel from './components/panels/AudioPanel';
import TabPanel from './components/TabPanel';
import { Titlebar } from './components/Titlebar';
import { WindowResizeHandles } from './components/WindowResizeHandles';
import StatusBar from './components/StatusBar';
import ToastContainer from './components/ToastContainer';
import PerformView from './components/PerformView';
import WelcomeModal, { shouldShowWelcome } from './components/WelcomeModal';
import { initShowSync } from './utils/showSync';
const ConduiteSurface = React.lazy(() => import('./components/conduite/ConduiteSurface'));
const ScoreView = React.lazy(() => import('./components/score/ScoreView'));
import ShortcutsModal from './components/ShortcutsModal';
import { SettingsModal } from './components/SettingsModal';
import { AboutModal } from './components/AboutModal';
import { ConfirmModal } from './components/ui/ConfirmModal';
import { newShow } from './utils/showFileActions';
import { initDirtyTracking, initWindowCloseGuard, initAutosave } from './utils/sessionSafety';
import { useSessionStore } from './store/useSessionStore';
import { useCuelistStore } from './store/useCuelistStore';
import { usePoseStore } from './store/usePoseStore';
import { toast } from './utils/toast-helpers';
import { UnsavedChangesModal } from './components/ui/UnsavedChangesModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ChevronRight, ChevronDown, PanelRightClose, PanelLeftClose, PanelLeftOpen, PanelRightOpen, Maximize2, Minimize2, Activity, Workflow } from 'lucide-react';
import { useLiveShortcuts, usePerfStatsPolling } from './hooks/useLiveShortcuts';
import { useShowControl } from './hooks/useShowControl';
import { useScoreTape } from './hooks/useScoreTape';
import { useConduiteBroadcast } from './hooks/useConduiteBroadcast';
import { useRecorderSync } from './hooks/useRecorderSync';
import { prepareGraphForSave } from './components/nodeParamSchema';
import { usePersistedState } from './utils/usePersistedState';
import { useGraphStore, useMovementPositionsListener, useAudioErrorListener, useAudioStateListener, useCueRecallListener, useSupervisorListener } from './store/useGraphStore';
import { useTapeRecordingListener } from './store/backendListeners';
import { useMoveEditorStore } from './store/useMoveEditorStore';
import { LoadPathModal } from './components/modals/LoadPathModal';
import { StopLoadConfirmModal } from './components/modals/StopLoadConfirmModal';

/// Fenêtre run détachée — la MÊME surface jeu que l'app principale
/// (instrument unifié, pas de seconde implémentation divergente). Monte
/// les listeners live nécessaires aux stores — SANS useShowControl :
/// l'event `show-control` OSC est global Tauri, deux fenêtres qui
/// dispatcheraient doubleraient chaque commande (le dispatch reste
/// l'apanage de la fenêtre principale).
const RunWindow: React.FC = () => {
  useMovementPositionsListener();
  useCueRecallListener();
  useSupervisorListener();
  useLiveShortcuts();
  // État recorder synchronisé depuis la principale — le REC de la prise
  // en cours doit être visible dans la fenêtre FOH (T3).
  useRecorderSync();
  return (
    <div className="h-screen w-screen flex flex-col">
      <div className="flex-1 min-h-0 flex flex-col">
        <PerformView />
      </div>
      {/* StatusBar — sans elle la fenêtre de jeu dédiée est aveugle aux
          pannes moteur (FPS/OSC/backendDown/MERGE DEAD). */}
      <StatusBar />
      {/* Toasts — un GO refusé / erreur backend doit être visible dans
          la fenêtre de jeu dédiée, pas seulement dans la principale. */}
      <ToastContainer />
    </div>
  );
};

function App() {
  // Fenêtre détachable ?view=run → même surface jeu que la principale.
  if (new URLSearchParams(window.location.search).get('view') === 'run') {
    return (
      <ErrorBoundary zone="Run">
        <RunWindow />
      </ErrorBoundary>
    );
  }

  // Fenêtre détachable ?view=conduite → rendu dédié sans le reste de l'app.
  if (new URLSearchParams(window.location.search).get('view') === 'conduite') {
    const ConduitePage = React.lazy(() => import('./pages/ConduitePage'));
    return (
      <ErrorBoundary zone="Conduite">
        <React.Suspense
          fallback={
            <div className="h-screen w-screen bg-stagespace-bg flex items-center justify-center text-gray-500 text-sm">
              Loading show control…
            </div>
          }
        >
          <ConduitePage />
          <ToastContainer />
        </React.Suspense>
      </ErrorBoundary>
    );
  }
  return <AppMain />;
}

function AppMain() {
  const showExpert = useMoveEditorStore((s) => s.showExpert);
  const setShowExpert = useMoveEditorStore((s) => s.setShowExpert);
  // La refonte 3 phases : ATELIER (mise en boîte) · CONDUITE (faire
  // avancer le show) · JEU (interagir avec les objets) — la nav
  // première remplace l'ancien toggle PERFORM/Edit.
  const surface = useMoveEditorStore((s) => s.surface);
  const debugPerfVisible = useMoveEditorStore((s) => s.debugPerfVisible);
  const setDebugPerfVisible = useMoveEditorStore((s) => s.setDebugPerfVisible);
  const shortcutsOpen = useMoveEditorStore((s) => s.shortcutsOpen);
  const activeAppModal = useMoveEditorStore((s) => s.activeAppModal);
  const setActiveAppModal = useMoveEditorStore((s) => s.setActiveAppModal);
  const oscInPort = useGraphStore((s) => s.oscInPort);
  const moveSlotsCount = useGraphStore((s) => s.moveSlots.length);
  const cuesCount = useCuelistStore((s) => s.cues.length);
  const posesCount = usePoseStore((s) => s.poses.length);
  // Layout persisté — l'opérateur retrouve son workspace au prochain
  // lancement (safeStorage : quota/corruption gérés).
  const [leftCollapsed, setLeftCollapsed] = usePersistedState<boolean>('ss-layout-leftCollapsed', false);
  const [rightCollapsed, setRightCollapsed] = usePersistedState<boolean>('ss-layout-rightCollapsed', false);
  const [rightWidth, setRightWidth] = usePersistedState<number>('ss-layout-rightWidth', 288);
  // 256px historique étouffait la MovesTable (mesuré : ~503px utiles pour
  // 6 colonnes + actions) — l'opérateur devait élargir à la main à chaque
  // install. La migration douce ci-dessous n'élargit que ceux qui n'ont
  // jamais touché au resize (valeur persistée = l'ancien défaut exact).
  const [leftWidth, setLeftWidth] = usePersistedState<number>('ss-layout-leftWidth', 520);
  const resizingRef = React.useRef(false);
  const resizingSideRef = React.useRef<'left' | 'right' | 'expert'>('right');
  // Ratio NodeEditor/Scene3D en mode Expert (0.5 = moitié/moitié)
  const [expertSplit, setExpertSplit] = usePersistedState<number>('ss-layout-expertSplit', 0.5);
  const centerColRef = React.useRef<HTMLDivElement | null>(null);
  // Focus éditeur : les panneaux latéraux se retirent et le NodeEditor
  // prend toute la rangée — la navigation dans le graphe est le besoin
  // premier en Expert (Scene3D reste monté, masqué).
  const editorFocus = useMoveEditorStore((s) => s.editorFocus);
  const setEditorFocus = useMoveEditorStore((s) => s.setEditorFocus);
  // Focus réellement actif : editorFocus n'a de sens qu'en mode Expert.
  const focusActive = showExpert && editorFocus;
  // Sections collapsibles du panneau gauche
  const [graphsExpanded, setGraphsExpanded] = usePersistedState<boolean>('ss-layout-graphsExpanded', true);
  const [movesExpanded, setMovesExpanded] = usePersistedState<boolean>('ss-layout-movesExpanded', true);
  /// Tab actif du panneau Show — persisté : Templates ne s'affiche qu'avec
  /// le tab Moves (bibliothèque → création de slots), les autres tabs
  /// récupèrent la colonne entière.
  const [showTab, setShowTab] = usePersistedState<string>('ss-leftpanel-showTab', 'moves');
  // AudioPanel = monitoring/config — collapsible pour rendre la hauteur à
  // l'Inspector (outil de travail principal de la colonne droite).
  const [audioExpanded, setAudioExpanded] = usePersistedState<boolean>('ss-layout-audioExpanded', false);
  // Premier lancement : proposer le show d'exemple bundle (évalué une fois)
  const [showWelcome, setShowWelcome] = React.useState(shouldShowWelcome);

  // Migration largeur gauche : 256 était l'ancien défaut — les utilisateurs
  // qui n'ont jamais redimensionné héritent du nouveau défaut (520) ; une
  // largeur choisie à la main est préservée.
  const migratedLeftWidth = React.useRef(false);
  React.useEffect(() => {
    if (migratedLeftWidth.current) return;
    migratedLeftWidth.current = true;
    if (leftWidth === 256) setLeftWidth(520);
  }, [leftWidth, setLeftWidth]);

  // Listen to movement positions (multi-runtime)
  useMovementPositionsListener();
  // Surface les pannes de capture audio (micro mort en show) — monté au niveau
  // App, pas AudioPanel, pour survivre au collapse du panneau droit.
  useAudioErrorListener();
  // Flux audio-state-update (amplitude/BPM/spectre) — App-level pour la même
  // raison : les CustomNode AudioSpectrum s'en nourrissent même panneau fermé.
  useAudioStateListener();
  // Surface les recalls partiels (moves qui n'ont pas respawné).
  useCueRecallListener();
  // Events du superviseur backend : worker zombie arrêté, merge thread
  // redémarré de lui-même (le frontend n'est plus dans la boucle de vie).
  useSupervisorListener();
  // État tape-recording backend → store (multi-fenêtres).
  useTapeRecordingListener();

  // Le menu contextuel natif de la webview (back/forward/reload/inspect)
  // n'a pas de sens dans une app de show — et il masquait le release
  // clic-droit des objets (radar + 3D). Suppression globale : les handlers
  // surface (contextmenu → doClearPosition) continuent de fonctionner.
  React.useEffect(() => {
    const onCtx = (e: MouseEvent) => e.preventDefault();
    document.addEventListener('contextmenu', onCtx);
    return () => document.removeEventListener('contextmenu', onCtx);
  }, []);

  // ── Sécurité session ── dirty tracking sur les clés document,
  // garde à la fermeture fenêtre, autosave. Un show non sauvegardé
  // ne doit JAMAIS se perdre en silence.
  React.useEffect(() => initDirtyTracking(), []);
  React.useEffect(() => initWindowCloseGuard(), []);
  React.useEffect(() => initAutosave(), []);
  // Recovery awareness — un crash/reload restaure les stores depuis
  // localStorage ; si la session précédente était dirty on le dit
  // (le backup autosave.hfg existe en plus sur disque).
  React.useEffect(() => {
    if (useSessionStore.getState().dirty) {
      toast.info('Previous session had unsaved changes — recovered from session state');
    }
  }, []);
  // Raccourcis live (Esc=panic, Enter=GO, Shift+Enter=recall) + polling perf —
  // au niveau App : ils doivent fonctionner aussi en mode Perform (la Toolbar
  // et sa stack se démontent).
  useLiveShortcuts();
  useShowControl();
  useScoreTape();
  useConduiteBroadcast();
  useRecorderSync();
  usePerfStatsPolling();

  // Remote-UI : ré-appliquer le réglage persisté au boot — l'opérateur
  // distant ne doit pas ouvrir Settings à chaque lancement ; et lire le
  // statut réel (un env STAGESPACE_BRIDGE_BIND peut l'avoir démarré).
  React.useEffect(() => {
    const s = useGraphStore.getState();
    if (s.remoteUiEnabled) void s.setRemoteUi({ enabled: true });
    else void s.refreshRemoteUiStatus();
  }, []);

  // Show sync : le backend relaie l'enveloppe entre UIs — push débouncé
  // sur mutation locale, apply sur event d'un pair, pull initial centralisé
  // dans initShowSync (avec garde anti-écrasement pendant le bootstrap).
  React.useEffect(() => {
    void initShowSync();
  }, []);

  // ── Resize des panneaux gauche et droit ──
  React.useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!resizingRef.current) return;
      if (resizingSideRef.current === 'right') {
        const newWidth = Math.max(220, Math.min(600, window.innerWidth - e.clientX));
        setRightWidth(newWidth);
      } else if (resizingSideRef.current === 'expert') {
        // Split NodeEditor/Scene3D — ratio relatif à la colonne centre
        const rect = centerColRef.current?.getBoundingClientRect();
        if (!rect || rect.width === 0) return;
        const ratio = (e.clientX - rect.left) / rect.width;
        setExpertSplit(Math.max(0.25, Math.min(0.8, ratio)));
      } else {
        const newWidth = Math.max(200, Math.min(700, e.clientX));
        setLeftWidth(newWidth);
      }
    };
    const onMouseUp = () => {
      resizingRef.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [setRightWidth, setExpertSplit, setLeftWidth]);

  const startRightResize = (e: React.MouseEvent) => {
    e.preventDefault();
    resizingRef.current = true;
    resizingSideRef.current = 'right';
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  const startLeftResize = (e: React.MouseEvent) => {
    e.preventDefault();
    resizingRef.current = true;
    resizingSideRef.current = 'left';
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  // Le focus éditeur n'a de sens qu'en Expert — sortir du mode l'annule.
  React.useEffect(() => {
    if (!showExpert && editorFocus) setEditorFocus(false);
  }, [showExpert, editorFocus, setEditorFocus]);

  // Modes d'interaction = état armé pour Scene3D. Si la scène devient
  // invisible (surface ≠ atelier, ou editorFocus masque le 3D), un mode
  // resté armé est un piège : inciblable, seul Esc le désarme — et un
  // second Esc = panic. On purge à chaque masquage.
  React.useEffect(() => {
    if (surface !== 'atelier' || focusActive) {
      useGraphStore.getState().cancelInteractionModes();
    }
  }, [surface, focusActive]);

  const startExpertResize = (e: React.MouseEvent) => {
    e.preventDefault();
    resizingRef.current = true;
    resizingSideRef.current = 'expert';
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  // Au démarrage : si le port OSC IN sauvegardé diffère du défaut (8001),
  // appliquer le port sauvegardé côté backend
  React.useEffect(() => {
    if (oscInPort !== 8001) {
      useGraphStore.getState().setOscInPort(oscInPort);
    }

    // Safety: si le graphe est vide au démarrage (état corrompu ou race condition),
    // charger le preset Circle par défaut
    const state = useGraphStore.getState();
    if (state.nodes.length === 0) {
      console.warn('[App] Graph is empty at startup — loading default Circle preset');
      state.applyShapePreset('circle', 8);
    }

    // Registry plugins WASM — manifestes pour la palette dynamique et les
    // labels/params des nodes Plugin. Non bloquant : erreur → toast + vide.
    void useGraphStore.getState().fetchPlugins();

    // Récupérer la liste des moves actifs côté backend (survit à un refresh UI)
    // puis sync les slots (nettoyer les movementIds stale)
    state.refreshMovements().then(() => {
      useGraphStore.getState().syncSlotMovements();
    });

    // Pousser le graph global au backend (post-processing)
    import('./store/useGlobalGraphStore').then(({ useGlobalGraphStore }) => {
      useGlobalGraphStore.getState().pushGlobalGraph();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Onglet secondaire (en bas du panneau gauche) — Moves + Cues
  const secondaryTabs = [
    { id: 'moves', label: `Moves ${moveSlotsCount || ''}`, content: <MovesTable /> },
    { id: 'cues', label: `Cues ${cuesCount || ''}`, content: <CuelistPanel /> },
    { id: 'poses', label: `Poses ${posesCount || ''}`, content: <PosesPanel /> },
    { id: 'fx', label: 'FX', content: <SpatialFxPanel /> },
    { id: 'log', label: 'Log', content: <ShowLogPanel /> },
  ];

  return (
    <div className="relative w-screen h-screen flex flex-col bg-stagespace-bg overflow-hidden">
      {/* Titlebar — chrome de fenêtre frameless : brand + menubar +
          nav surfaces + contrôles OS (drag region natif Tauri). */}
      <Titlebar />
      {/* Resize — frameless = pas de bordures natives ; poignées
          invisibles sur bords/coins → startResizeDragging. */}
      <WindowResizeHandles />

      {surface === 'conduite' ? (
        /* Surface Conduite — la station opérable interne : lit les
           stores directement (pas le broadcast réservé à la fenêtre
           détachée ?view=conduite, qui monte ConduitePage). */
        <ErrorBoundary zone="Conduite">
          <React.Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center text-gray-500 text-sm">
                Loading show control…
              </div>
            }
          >
            <ConduiteSurface />
          </React.Suspense>
        </ErrorBoundary>
      ) : surface === 'score' ? (
        /* Surface Score — le séquenceur timeline (S2) : composition
           multipiste du show dans le temps. Exécution backend, la vue
           n'est que le curseur + l'édition des clips. */
        <ErrorBoundary zone="Score">
          <React.Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center text-gray-500 text-sm">
                Loading score…
              </div>
            }
          >
            <ScoreView />
          </React.Suspense>
        </ErrorBoundary>
      ) : surface === 'jeu' ? (
        /* Surface Jeu — l'instrument live : pads, gestes, radar,
           sources. Toolbar et édition absents, raccourcis live actifs. */
        <ErrorBoundary zone="Jeu">
          <PerformView />
        </ErrorBoundary>
      ) : (
        /* Surface Atelier — la mise en boîte : graphes, moves, cues,
           templates, 3D, réglages. */
        <>
      {/* Main Content — 3 colonnes (boundary par colonne : un crash de render
          ne doit pas démonter le chrome global — panic Esc doit survivre) */}
      <div className="flex-1 flex overflow-hidden">
        <ErrorBoundary zone="Left panel">
        {/* Colonne gauche : AnimationList + onglets secondaires (collapsible +
            redimensionnable). En editorFocus elle se retire entièrement —
            l'état collapse des deux côtés est préservé pour la restauration. */}
        {!focusActive && (leftCollapsed ? (
          <button
            onClick={() => setLeftCollapsed(false)}
            className="w-7 border-r border-stagespace-border bg-stagespace-panel flex flex-col items-center pt-3 flex-shrink-0 hover:bg-gray-800 transition-colors group"
            title="Show the Show / Templates panel"
          >
            <PanelLeftOpen size={13} className="text-gray-500 group-hover:text-white" />
            <span className="text-gray-400 text-xs mt-2 writing-vertical" style={{ writingMode: 'vertical-rl' }}>Moves</span>
          </button>
        ) : (
          <>
          <div style={{ width: leftWidth }} className="border-r border-stagespace-border flex flex-col bg-stagespace-panel flex-shrink-0 relative">
            <button
              onClick={() => setLeftCollapsed(true)}
              className="absolute -right-3 top-2 z-overlay w-6 h-6 bg-stagespace-panel border border-stagespace-border rounded-full flex items-center justify-center text-gray-500 hover:text-white hover:bg-gray-800 transition-colors text-xs"
              title="Collapse the panel"
            >
              <PanelLeftClose size={11} />
            </button>
            {/* Section 1: Moves (TabPanel Moves/Cues/FX) — prioritaire, flex-1.
                Le slot est l'unité de travail : il passe avant la bibliothèque. */}
            <div className={`flex flex-col min-h-0 ${movesExpanded ? 'flex-1' : 'flex-shrink-0'} ${graphsExpanded ? '' : 'flex-1'}`}>
              <div className="flex items-center gap-1 px-3 py-1.5 border-b border-stagespace-border flex-shrink-0 bg-gray-900/30">
                <button
                  onClick={() => setMovesExpanded(!movesExpanded)}
                  className="text-gray-400 hover:text-white text-xs w-4"
                  title={movesExpanded ? "Collapse" : "Expand"}
                >{movesExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}</button>
                <span className="text-gray-400 text-xs uppercase tracking-wider font-medium">Show</span>
              </div>
              {movesExpanded && (
                <div className="flex-1 min-h-0 overflow-hidden">
                  <TabPanel tabs={secondaryTabs} defaultTab={showTab} onTabChange={setShowTab} />
                </div>
              )}
            </div>
            {/* Section 2: Templates (AnimationList) — secondaire. Partage
                proportionnel avec Show (flex-1 chacun) au lieu d'une hauteur
                fixe : sur petit écran aucune section n'écrase l'autre.
                Visible UNIQUEMENT sur le tab Moves : les templates sont la
                matière première des slots — sous Cues/FX/Score/Log elles
                volaient la moitié de la colonne aux panneaux concernés. */}
            {showTab === 'moves' && (
            <div className={`${graphsExpanded ? 'flex-1' : 'flex-shrink-0'} flex flex-col min-h-0 border-t border-stagespace-border`}>
              <div className="flex items-center gap-1 px-3 py-1.5 border-b border-stagespace-border flex-shrink-0 bg-gray-900/30">
                <button
                  onClick={() => setGraphsExpanded(!graphsExpanded)}
                  className="text-gray-400 hover:text-white text-xs w-4"
                  title={graphsExpanded ? "Collapse" : "Expand"}
                >{graphsExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}</button>
                <span className="text-gray-400 text-xs uppercase tracking-wider font-medium">Templates</span>
              </div>
              {graphsExpanded && (
                <div className="flex-1 min-h-0 overflow-hidden">
                  <AnimationList />
                </div>
              )}
            </div>
            )}
          </div>
          {/* Splitter — poignée de redimensionnement */}
          <div
            onMouseDown={startLeftResize}
            className="w-1.5 flex-shrink-0 bg-stagespace-border hover:bg-stagespace-accent/50 cursor-col-resize transition-colors relative group"
            title="Drag to resize"
          >
            <div className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-px bg-stagespace-border group-hover:bg-stagespace-accent" />
          </div>
          </>
        ))}

        </ErrorBoundary>

        {/* Colonne centre : 3D Canvas + Expert (split view quand Expert activé) */}
        <ErrorBoundary zone="Canvas">
        <div className="flex-1 flex flex-col bg-stagespace-panel min-w-[300px]">
          {/* Barre du haut — change selon le mode */}
          {showExpert ? (
            <div className="h-9 border-b border-stagespace-border flex items-center px-3 flex-shrink-0 gap-2">
              <span className="text-gray-300 text-xs font-medium">Expert — Node Editor</span>
              <button
                onClick={() => setEditorFocus(!editorFocus)}
                className={`px-2 py-0.5 text-xs rounded font-medium flex items-center gap-1 transition-colors ${
                  editorFocus
                    ? 'bg-stagespace-tracking text-gray-950'
                    : 'bg-gray-800 text-gray-400 hover:text-white'
                }`}
                title={editorFocus
                  ? 'Exit focus — restore side panels and 3D preview'
                  : 'Focus — hide side panels and 3D preview, editor takes the full row'}
              >
                {editorFocus ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
                Focus
              </button>
              <div className="flex-1" />
              <button
                onClick={() => {
                  const { nodes, edges } = useGraphStore.getState();
                  const graphJson = prepareGraphForSave(nodes, edges);
                  useMoveEditorStore.getState().updateCurrent({
                    graph_json: graphJson,
                  });
                  useMoveEditorStore.getState().saveAnimation();
                  setShowExpert(false);
                }}
                className="px-2 py-0.5 text-xs bg-stagespace-tracking/80 hover:bg-stagespace-tracking text-gray-950 rounded font-medium"
                title="Save the graph as a Custom animation"
              >
                ★ Save
              </button>
              {/* Toggle de mode — extrême droite dans les deux headers
                  (position constante), il transforme la colonne sous lui. */}
              <button
                onClick={() => setShowExpert(false)}
                className="px-2 py-0.5 text-xs rounded font-medium bg-gray-800 text-gray-400 hover:text-white transition-colors"
                title="Simple mode — move form editor (no graph nodes)"
              >
                Simple
              </button>
            </div>
          ) : (
            <div className="h-9 border-b border-stagespace-border flex items-center px-3 bg-stagespace-panel flex-shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-4 h-4 rounded bg-gradient-to-br from-stagespace-accent to-stagespace-info flex items-center justify-center">
                  <span className="text-white text-xs font-bold">3D</span>
                </div>
                <span className="text-gray-300 text-xs font-medium">Canvas</span>
              </div>
              <div className="flex-1" />
              {import.meta.env.DEV && (
                <button
                  onClick={() => setDebugPerfVisible(!debugPerfVisible)}
                  className={`p-1 rounded transition-colors ${debugPerfVisible ? 'text-stagespace-accent bg-stagespace-accent/20' : 'text-gray-500 hover:text-gray-300'}`}
                  title="DEBUG PERF overlay (render/IPC fps, stutter) — dev tool"
                >
                  <Activity size={12} />
                </button>
              )}
              {/* Toggle de mode — extrême droite dans les deux headers
                  (position constante). Le hint 'orbit:drag' est déjà dans
                  l'overlay du canvas + les tooltips du viewer : retiré. */}
              <button
                onClick={() => {
                  setShowExpert(true);
                  // Entrer en Expert = intention d'éditer le graphe —
                  // Focus direct (le split 50/50 écrase le canvas).
                  setEditorFocus(true);
                }}
                className="px-2 py-0.5 text-xs rounded font-bold bg-stagespace-tracking text-gray-950 hover:opacity-80 transition-colors flex items-center gap-1"
                title="Expert mode — advanced graph editor (nodes, connections, custom trajectories)"
              >
                <Workflow size={11} />
                Expert
              </button>
            </div>
          )}

          {/* Contenu : NodeEditor (Expert only) + Scene3D (toujours monté, même position) */}
          <div ref={centerColRef} className="flex-1 flex min-h-0">
            {showExpert && (
              <div
                style={focusActive ? undefined : { width: `${expertSplit * 100}%` }}
                className={`min-w-[280px] ${focusActive ? 'flex-1' : 'border-r border-stagespace-border flex-shrink-0'}`}
              >
                <NodeEditor />
              </div>
            )}
            {/* Splitter Expert — poignée de redimensionnement NodeEditor/3D.
                Scene3D reste monté (jamais démonté : la scène se réinitialise). */}
            {showExpert && !focusActive && (
              <div
                onMouseDown={startExpertResize}
                onDoubleClick={() => setExpertSplit(0.5)}
                className="w-1.5 flex-shrink-0 bg-stagespace-border hover:bg-stagespace-tracking/50 cursor-col-resize transition-colors relative group"
                title="Drag to resize · double-click = 50/50"
              >
                <div className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-px bg-stagespace-border group-hover:bg-stagespace-tracking" />
              </div>
            )}
            {/* Scene3D toujours rendu au même endroit — pas de unmount/remount.
                En focus il est masqué (display:none) mais monté : le contexte
                WebGL et la scène survivent à l'entrée/sortie du focus. */}
            <div className={`flex-1 min-w-[200px] flex flex-col ${focusActive ? 'hidden' : ''}`}>
              {showExpert && (
                <div className="h-7 border-b border-stagespace-border flex items-center px-2 bg-stagespace-panel flex-shrink-0">
                  <span className="text-gray-400 text-xs font-medium">3D Preview</span>
                  <span className="text-gray-500 text-xs ml-2">orbit: drag · zoom: scroll</span>
                  <div className="flex-1" />
                  {import.meta.env.DEV && (
                    <button
                      onClick={() => setDebugPerfVisible(!debugPerfVisible)}
                      className={`p-1 rounded transition-colors ${debugPerfVisible ? 'text-stagespace-accent bg-stagespace-accent/20' : 'text-gray-500 hover:text-gray-300'}`}
                      title="DEBUG PERF overlay — dev tool"
                    >
                      <Activity size={11} />
                    </button>
                  )}
                  <button
                    onClick={() => setExpertSplit(expertSplit > 0.7 ? 0.5 : 0.78)}
                    className="text-gray-500 hover:text-white px-1"
                    title={expertSplit > 0.7 ? 'Restore 50/50 split' : 'Enlarge the node editor'}
                  >
                    {expertSplit > 0.7 ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
                  </button>
                </div>
              )}
              <div className="flex-1 min-h-0">
                <Scene3D width="100%" height="100%" />
              </div>
            </div>
          </div>
        </div>
        </ErrorBoundary>

        {/* Colonne droite : Inspector (collapsible + redimensionnable) */}
        <ErrorBoundary zone="Inspector">
        {!focusActive && (rightCollapsed ? (
          <button
            onClick={() => setRightCollapsed(false)}
            className="w-7 border-l border-stagespace-border bg-stagespace-panel flex flex-col items-center pt-3 flex-shrink-0 hover:bg-gray-800 transition-colors group"
            title="Show the Inspector"
          >
            <PanelRightOpen size={13} className="text-gray-500 group-hover:text-white" />
            <span className="text-gray-400 text-xs mt-2" style={{ writingMode: 'vertical-rl' }}>Inspector</span>
          </button>
        ) : (
          <>
            {/* Splitter — poignée de redimensionnement */}
            <div
              onMouseDown={startRightResize}
              className="w-1.5 flex-shrink-0 bg-stagespace-border hover:bg-stagespace-accent/50 cursor-col-resize transition-colors relative group"
              title="Drag to resize"
            >
              <div className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-px bg-stagespace-border group-hover:bg-stagespace-accent" />
            </div>
            <div style={{ width: rightWidth }} className="border-l border-stagespace-border flex-shrink-0 relative flex flex-col">
            <button
              onClick={() => setRightCollapsed(true)}
              className="absolute -left-3 top-2 z-overlay w-6 h-6 bg-stagespace-panel border border-stagespace-border rounded-full flex items-center justify-center text-gray-500 hover:text-white hover:bg-gray-800 transition-colors text-xs"
              title="Hide the Inspector"
            >
              <PanelRightClose size={11} />
            </button>
            {/* Audio Panel — collapsible : c'est du monitoring/config, pas
                l'outil de travail. Replié il laisse toute la hauteur à
                l'Inspector (params du slot/node, TrackGrid, macros). */}
            <div className="flex-shrink-0 flex flex-col border-b border-stagespace-border max-h-[40%]">
              <button
                onClick={() => setAudioExpanded(!audioExpanded)}
                className="flex items-center gap-1 px-3 py-1.5 flex-shrink-0 bg-gray-900/30 hover:bg-gray-800/40 transition-colors"
                title={audioExpanded ? 'Collapse audio monitoring' : 'Expand audio monitoring'}
              >
                {audioExpanded ? <ChevronDown size={11} className="text-gray-400" /> : <ChevronRight size={11} className="text-gray-400" />}
                <span className="text-gray-400 text-xs uppercase tracking-wider font-medium">Audio IN</span>
              </button>
              {audioExpanded && (
                <div className="overflow-y-auto min-h-0">
                  <AudioPanel />
                </div>
              )}
            </div>
            {/* Inspector — prend le reste de l'espace */}
            <div className="flex-1 overflow-y-auto">
              <Inspector />
            </div>
          </div>
          </>
        ))}
        </ErrorBoundary>
      </div>
        </>
      )}

      {/* StatusBar — monitoring moteur persistant, visible dans TOUS les
          modes (Edit et Perform). Le statut/FPS/erreurs ne dépendent plus
          des composants démontés par le mode live. */}
      <StatusBar />

      {/* Release des objets tenus en manuel — visible dans tous les modes
          (un objet figé doit pouvoir être relâché où qu'on soit). */}

      {/* Toast notifications — erreurs backend, alerts OSC, etc. */}
      <ToastContainer />

      {/* Premier lancement — show d'exemple ou départ vide. Rouvrable
          depuis Help → Example shows… : les shows scénarisés sont le
          matériel d'apprentissage, accessibles au-delà du premier run. */}
      {(showWelcome || activeAppModal === 'welcome') && (
        <WelcomeModal onClose={() => { setShowWelcome(false); setActiveAppModal(null); }} />
      )}

      {/* Aide raccourcis — `?` key ou menu Help */}
      {shortcutsOpen && <ShortcutsModal />}

      {/* Modales applicatives pilotées par la menubar — montées ici pour
          survivre au démontage de la menubar (jamais, mais le pattern
          est le même que shortcutsOpen). */}
      {activeAppModal === 'settings' && (
        <SettingsModal onClose={() => setActiveAppModal(null)} />
      )}
      {activeAppModal === 'about' && (
        <AboutModal onClose={() => setActiveAppModal(null)} />
      )}
      {/* Garde "unsaved changes" — armée par guardDirty (Load, Recent,
          Quit, fermeture fenêtre). Save first / Discard / Cancel. */}
      <UnsavedChangesModal />
      {activeAppModal === 'load-path' && <LoadPathModal />}
      <StopLoadConfirmModal />
      {activeAppModal === 'new-show' && (
        <ConfirmModal
          title="New Show"
          message={
            <>
              Clear everything — moves, cues, graphs, zones, macros.
              <br />
              <span className="text-gray-500">
                The venue is kept: tracks, OSC config and .hol import
                survive. Save the current show first if needed.
              </span>
            </>
          }
          confirmLabel="New empty show"
          onConfirm={() => {
            setActiveAppModal(null);
            void newShow();
          }}
          onCancel={() => setActiveAppModal(null)}
        />
      )}
    </div>
  );
}

export default App;
