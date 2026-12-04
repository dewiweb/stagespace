import { OBJ_PROXIMITY_PX } from '../../utils/interactionConstants';
import React, { useEffect, useRef, useState } from 'react';import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { useGraphStore } from '../../store/useGraphStore';
import { TriangleAlert } from 'lucide-react';
import { debugPerf } from '../../utils/debugPerf';

// Exposer debugPerf sur window pour le render loop et le listener IPC
(window as any).__debugPerf = debugPerf;
import { ViewerToolbar } from './ViewerToolbar';
import { ViewerStatusBar } from './ViewerStatusBar';
import { ViewerToolPalette } from './ViewerToolPalette';
import { fromThree } from '../../utils/coords';
import { toast } from '../../utils/toast-helpers';
import { TrajectoryVisualization } from './TrajectoryVisualization';
import { ZoneVisualization } from './ZoneVisualization';
import { useHolMarkers } from '../../hooks/useHolMarkers';
import { usePoseGhosts } from '../../hooks/usePoseGhosts';
import { useObjects3D } from '../../hooks/useObjects3D';
import { useManipulateHandle } from '../../hooks/useManipulateHandle';
import { useInteractionModes } from '../../hooks/useInteractionModes';
import { useDrawMode } from '../../hooks/useDrawMode';
import { useManipulateMode } from '../../hooks/useManipulateMode';
import { useTransformGizmo } from '../../hooks/useTransformGizmo';
import { useRenderLoop } from '../../hooks/useRenderLoop';
import { useScenePicking } from '../../hooks/useScenePicking';
import { useSceneGestures } from '../../hooks/useSceneGestures';
import { SceneInteractionLayers } from './SceneInteractionLayers';
import { CompassGizmo } from './CompassGizmo';
import ContextMenu from '../ui/ContextMenu';
import { buildViewMenuItems } from '../../utils/viewMenuItems';
import { buildZoneMenuItems } from '../../utils/zoneMenuItems';
import { buildObjectMenuItems } from '../../utils/objectMenuItems';

interface Scene3DProps {
  width?: string | number;
  height?: string | number;
}

// Temps partagés du readout curseur hors-draw (floor plane) — alloués
// une fois, les mousemove ne churnent pas le GC.
const _readoutNdc = new THREE.Vector2();
const _readoutRay = new THREE.Raycaster();
const _readoutHit = new THREE.Vector3();
const _floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

const Scene3D: React.FC<Scene3DProps> = ({ width = '100%', height = '100%' }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const lastHoverRef = useRef(0);
  const controlsRef = useRef<OrbitControls | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const labelRendererRef = useRef<CSS2DRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const [dimensions, setDimensions] = useState({ width: 800, height: 600 });
  const [webglFailed, setWebglFailed] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);
  // Incrémenté par le bouton Retry — refire l'init du render loop
  // (avant : retry était mort, l'effect [] ne se relançait jamais).
  const [initKey, setInitKey] = useState(0);

  const isPlaying = useGraphStore((s) => s.movements.length > 0);
  const macros = useGraphStore((s) => s.macros);
  const nodes = useGraphStore((s) => s.nodes);
  const holProject = useGraphStore((s) => s.holProject);
  const drawMode = useGraphStore((s) => s.drawMode);
  const drawnPoints = useGraphStore((s) => s.drawnPoints);
  const controlPoints = useGraphStore((s) => s.controlPoints);
  const splineClosed = useGraphStore((s) => s.splineClosed);
  const cpSelection = useGraphStore((s) => s.cpSelection);

  // Modes d'interaction — slice du store (le handler Esc global peut les
  // annuler avant le panic ; mutual exclusion gérée par le slice)
  const manipulateMode = useGraphStore((s) => s.manipulateMode);
  const assignMode = useGraphStore((s) => s.assignMode);

  // Multi-movement state — movements et movementPositions sont lus via getState()
  // dans useRenderLoop pour éviter 60 re-renders/seconde.
  // On garde movements pour le useMemo nObjects et le rendu conditionnel.
  const movements = useGraphStore((s) => s.movements);
  // NOTE : manualPositions est lu via getState() dans useRenderLoop — une
  // subscription ici re-rendrait Scene3D ~30×/s pendant un drag d'objet.
  const manualOscIds = useGraphStore((s) => s.manualOscIds);
  const editingSlotId = useGraphStore((s) => s.editingSlotId);

  // Determine object count — utilise le max entre:
  // - le node Objects du slot sélectionné
  // - le nombre total de tracks du projet holophonix
  // - le nombre d'osc_ids manuels (l'espace d'indexation complet : la
  //   sélection peut viser les derniers indices — ex "2ème moitié" sur 8
  //   tracks = indices 4-7, il faut le pool entier même si n_objects=4)
  // - le nombre total d'osc_ids uniques across tous les moves actifs
  const nObjects = React.useMemo(() => {
    const objectsNode = nodes.find((n) => n.data.type === 'Objects');
    const fromGraph = Number(objectsNode?.data.params?.n_objects ?? 0);
    const fromProject = holProject?.tracks?.length ?? 0;
    // Le nombre d'objets doit couvrir le track_index maximum envoyé par le backend.
    // Les positions sont indexées par track_indices (ex: 0,1,10,11 → il faut au moins 12 meshes).
    // On calcule le max track_index depuis les osc_ids des moves actifs.
    const holProj = useGraphStore.getState().holProject;
    let maxTrackIdx = -1;
    movements.forEach((mv) => {
      mv.osc_ids?.forEach((oscId: number) => {
        let idx: number;
        if (holProj) {
          idx = holProj.tracks.findIndex((t: any) => t.id === oscId);
        } else {
          idx = manualOscIds.indexOf(oscId);
        }
        if (idx > maxTrackIdx) maxTrackIdx = idx;
      });
    });
    const fromMoves = maxTrackIdx + 1;
    const result = Math.max(fromGraph, fromProject, fromMoves, holProject ? 0 : manualOscIds.length, 1);
    return result;
  }, [nodes, holProject, movements, manualOscIds]);

  // ── Hooks extraits (création des objets 3D, marqueurs, handle, modes) ──
  const { holMarkersRef } = useHolMarkers({ sceneRef, cameraRef, holProject });
  usePoseGhosts({ sceneRef });
  const { objectsRef } = useObjects3D({ sceneRef, nObjects, sceneReady });
  const { handleRef, trajectoryLineRef } = useManipulateHandle({ sceneRef, manipulateMode });
  // VI7 — le gizmo TransformControls s'attache au handle (flèches/anneaux/
  // cube). tcRef est partagé avec useManipulateMode pour arbitrage des
  // gestes (un drag de gizmo ne doit ni armer le marquee ni saisir un objet).
  const { tcRef } = useTransformGizmo({ sceneRef, cameraRef, containerRef, handleRef, manipulateMode });
  useInteractionModes({ controlsRef, rendererRef, drawMode, manipulateMode, assignMode });

  // Plan de travail du draw mode — grille de visu créée par useRenderLoop.
  const workPlaneRef = useRef<THREE.Group | null>(null);
  // Readout curseur de la status bar — span muté direct (60Hz sans React).
  const cursorReadoutRef = useRef<HTMLSpanElement | null>(null);

  // ── Hooks extraits (handlers d'interaction) ──
  const { drawCanvasRef, marqueeDivRef, handleDrawStart, handleDrawMove, handleDrawEnd, handleDrawDoubleClick } =
    useDrawMode({ cameraRef, containerRef, controlsRef, cursorReadoutRef });
  const { handleZoomWheel, raycastAt, pickObjectIndexAt, zoneIdAt } =
    useScenePicking({ cameraRef, controlsRef, containerRef, sceneRef, objectsRef });
  const {
    draggingObject,
    draggingSetRef,
    handleManipulateDown,
    handleManipulateMove,
    handleManipulateUp,
    handleManipulateWheel,
  } = useManipulateMode({
    cameraRef,
    controlsRef,
    containerRef,
    objectsRef,
    handleRef,
    manipulateMode,
    zoneIdAt,
    tcRef,
  });

  // ── Gestes extraits — pick/raycast, zones, gestes transverses ──
  // useScenePicking : NDC→raycast + pick objet proximité + zone index + zoom
  // useZoneGestures : place + drag/resize des zones manuelles
  // useSceneGestures : tap-select + release clic-droit + assign
  // Menu clic-droit objet — état lu via getState() à l'ouverture (pas de
  // subscription 30Hz à emittedPositions ici).
  const [objMenu, setObjMenu] = useState<{ x: number; y: number; obj: number } | null>(null);
  const objMenuAt = React.useRef(0);
  const [zoneMenu, setZoneMenu] = useState<{ x: number; y: number; zoneId: string } | null>(null);
  const zoneMenuAt = React.useRef(0);
  const [viewMenu, setViewMenu] = React.useState<{ x: number; y: number; world: [number, number, number] | null } | null>(null);
  const { handleScenePointerDown, handleScenePointerUp, handleScenePointerMove, handleAssignDown } =
    useSceneGestures({
      pickObjectIndexAt,
      raycastAt,
      zoneIdAt,
      cameraRef,
      controlsRef,
      containerRef,
      objectsRef,
      // Clic-droit tap sur un objet → menu (Release/Park/Copy/Paste) —
      // instantané reste Ctrl+clic, géré dans le hook.
      onObjectContextMenu: (obj, x, y) => { objMenuAt.current = Date.now(); setObjMenu({ x, y, obj }); },
      onZoneContextMenu: (zoneId, x, y) => { zoneMenuAt.current = Date.now(); setZoneMenu({ x, y, zoneId }); },
    });

  // Resize observer — merge du handle resize en un seul effect
  // Met à jour directement les refs Three.js (pas de re-render React)
  useEffect(() => {
    if (!containerRef.current) return;
    const updateDimensions = () => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const w = Math.max(rect.width, 100);
      const h = Math.max(rect.height, 100);
      setDimensions({ width: w, height: h });
      // Mise à jour directe des refs Three.js — évite un useEffect séparé
      if (cameraRef.current && rendererRef.current && labelRendererRef.current) {
        cameraRef.current.aspect = w / h;
        cameraRef.current.updateProjectionMatrix();
        rendererRef.current.setSize(w, h);
        labelRendererRef.current.setSize(w, h);
      }
    };
    const ro = new ResizeObserver(updateDimensions);
    ro.observe(containerRef.current);
    updateDimensions();
    return () => ro.disconnect();
  }, []);

  // ── Render loop critique 60fps (scène + animate) ──
  // Placé APRÈS le ResizeObserver pour préserver l'ordre d'exécution des effects
  useRenderLoop({
    containerRef,
    sceneRef,
    cameraRef,
    rendererRef,
    labelRendererRef,
    controlsRef,
    objectsRef,
    holMarkersRef,
    handleRef,
    trajectoryLineRef,
    drawCanvasRef,
    macros,
    holProject,
    drawnPoints,
    controlPoints,
    splineClosed,
    cpSelection,
    draggingSetRef,
    workPlaneRef,
    setWebglFailed,
    dimensions,
    initKey,
  });

  // Détecter quand la scène est initialisée (useRenderLoop mutate sceneRef.current)
  // pour déclencher la création des objets dans useObjects3D
  useEffect(() => {
    if (sceneReady) return;
    if (sceneRef.current) {
      setSceneReady(true);
      return;
    }
    // La scène n'est pas encore prête — re-vérifier au prochain tick
    const id = setTimeout(() => {
      if (sceneRef.current) setSceneReady(true);
    }, 0);
    return () => clearTimeout(id);
  }, [sceneReady]);

  // Sonde e2e (dev-bridge) — expose caméra/controls pour la validation
  // browser des gestes caméra (positions avant/après drag). La présence
  // de __live est la condition (DEV ou bridge 127.0.0.1, cf. main.tsx).
  useEffect(() => {
    if (!sceneReady) return;
    // __live arrive par import dynamique (main.tsx) — possiblement APRÈS
    // ce mount : retry jusqu'à son installation (dev/bridge uniquement).
    const w = window as unknown as { __live?: Record<string, unknown> };
    const install = () => {
      if (!w.__live) return false;
      w.__live.viewer = {
        getCamera: () => cameraRef.current,
        getControls: () => controlsRef.current,
        getHandle: () => handleRef.current,
      };
      return true;
    };
    if (install()) return;
    const id = setInterval(() => {
      if (install()) clearInterval(id);
    }, 300);
    return () => {
      clearInterval(id);
      if (w.__live) delete w.__live.viewer;
    };
  }, [sceneReady, cameraRef, controlsRef]);

  // Render loop (scène + animate 60fps) → useRenderLoop hook ci-dessus
  // Handle resize → fusionné dans le ResizeObserver ci-dessus
  // .hol tracks markers + labels → useHolMarkers hook
  // Objects sphères + labels → useObjects3D hook
  // TrajectoryVisualization → composant séparé (voir <TrajectoryVisualization /> ci-dessous)
  // Toggle OrbitControls + pointer events → useInteractionModes hook
  // Build trajectory handle + line → useManipulateHandle hook
  // Manipulate handlers → useManipulateMode hook
  // Draw handlers → useDrawMode hook

  return (
    // Pas d'overflow-hidden ici : le popover transform de la toolbar déborde
    // volontairement dans le canvas. Le canvas garde SON overflow:hidden.
    <div style={{ width, height }} className="flex flex-col">
      {/* Menu bar — contexte document (vues, commit) — layout éditeur :
          palette d'outils à gauche, status bar en bas. */}
      <ViewerToolbar isPlaying={isPlaying} />
      <div className="flex flex-1 min-h-0">
        {/* Palette d'outils verticale — modes + sous-outils draw */}
        <ViewerToolPalette />
      <div
        ref={containerRef}
        style={{ flex: 1, overflow: 'hidden', position: 'relative' }}
        onContextMenu={(e) => {
          // A3.2 — clic-droit sur le vide : options de vue (traj/idle).
          // Le raycast objet (onObjectContextMenu) se déclenche en amont
          // sur le même événement — si un objet a été touché, SON menu
          // a la priorité et celui-ci ne s'ouvre pas.
          e.preventDefault();
          if (Date.now() - objMenuAt.current > 150 && Date.now() - zoneMenuAt.current > 150) {
            // Le point monde sous le clic est capturé MAINTENANT — « Create
            // zone here » en a besoin, et le menu survivrait à un déplacement
            // du curseur. Même projection floor-plane que le readout coords.
            let world: [number, number, number] | null = null;
            const camera = cameraRef.current;
            const container = containerRef.current;
            if (camera && container) {
              const rect = container.getBoundingClientRect();
              _readoutNdc.set(
                ((e.clientX - rect.left) / rect.width) * 2 - 1,
                -((e.clientY - rect.top) / rect.height) * 2 + 1,
              );
              _readoutRay.setFromCamera(_readoutNdc, camera);
              if (_readoutRay.ray.intersectPlane(_floorPlane, _readoutHit)) {
                world = fromThree(_readoutHit.x, _readoutHit.y, _readoutHit.z);
              }
            }
            setViewMenu({ x: e.clientX, y: e.clientY, world });
          }
        }}
        onPointerDown={handleScenePointerDown}
        onPointerUp={handleScenePointerUp}
        onPointerMove={(e) => {
          // Caméra + marquee neutre d'abord (VI4c) — la caméra possède le
          // geste si orbite/pan en cours, le marquee suit son rectangle.
          handleScenePointerMove(e);
          // Hover-highlight — feedback pré-sélection : l'entité détectée
          // sous le pointeur (objet d'abord, zone sinon) est surlignée.
          // Throttle ~60ms : le raycast à chaque move serait du gaspillage.
          // Actif hors modes interactifs + en manipulate (ciblage du drag)
          // — en draw/assign/place le geste a sa propre grammaire.
          const now = performance.now();
          if (now - lastHoverRef.current > 60) {
            lastHoverRef.current = now;
            const st = useGraphStore.getState();
            const hoverActive = (!st.drawMode && !st.assignMode) || st.manipulateMode;
            if (hoverActive) {
              const objIdx = pickObjectIndexAt(e, { proximityPx: OBJ_PROXIMITY_PX });
              if (objIdx !== null) {
                st.setHoveredEntity({ kind: 'object', index: objIdx });
              } else {
                const r = raycastAt(e);
                const zid = r ? zoneIdAt(r) : null;
                st.setHoveredEntity(zid ? { kind: 'zone', id: zid } : null);
              }
              // Curseurs-verbes (VI3) — le curseur annonce ce que le geste
              // ferait : saisir en manipulate, désigner en neutre, déplacer
              // une zone. En drag : grabbing ferme la main. Le feedback
              // précède la conséquence — doctrine du compromis console.
              if (containerRef.current) {
                containerRef.current.style.cursor =
                  draggingObject !== null
                    ? 'grabbing'
                    : st.hoveredEntity?.kind === 'object'
                      ? st.manipulateMode ? 'grab' : 'pointer'
                      : st.hoveredEntity?.kind === 'zone'
                        ? 'move'
                        : '';
              }
            } else if (st.hoveredEntity !== null) {
              st.setHoveredEntity(null);
              if (containerRef.current) containerRef.current.style.cursor = '';
            }
          }
          // Readout floor-plane hors draw mode (en draw, le handler du
          // canvas overlay écrit les coords sur la feuille de la vue).
          const span = cursorReadoutRef.current;
          const camera = cameraRef.current;
          const container = containerRef.current;
          if (!span || !camera || !container || drawMode) return;
          const rect = container.getBoundingClientRect();
          _readoutNdc.set(
            ((e.clientX - rect.left) / rect.width) * 2 - 1,
            -((e.clientY - rect.top) / rect.height) * 2 + 1,
          );
          _readoutRay.setFromCamera(_readoutNdc, camera);
          if (_readoutRay.ray.intersectPlane(_floorPlane, _readoutHit)) {
            const [bx, by, bz] = fromThree(_readoutHit.x, _readoutHit.y, _readoutHit.z);
            span.textContent = `x ${bx.toFixed(2)}  y ${by.toFixed(2)}  z ${bz.toFixed(2)}`;
          }
        }}
        onPointerLeave={() => {
          if (cursorReadoutRef.current) cursorReadoutRef.current.textContent = '';
          const st = useGraphStore.getState();
          if (st.hoveredEntity !== null) st.setHoveredEntity(null);
        }}
      >
      {webglFailed && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-gray-900/90 z-raised p-4">
          <TriangleAlert size={32} className="text-stagespace-warning" />
          <div className="text-white text-sm font-medium">WebGL unavailable</div>
          <div className="text-gray-400 text-xs text-center max-w-xs">
            GPU acceleration is blocked in this environment (sandboxed WebKit).
            <br />
            The 3D preview needs WebGL. You can still use the node editor, cues, macros, and OSC output.
          </div>
          <button
            onClick={() => {
              setWebglFailed(false);
              // Re-tenter l'init réelle — incrémenter initKey refire
              // l'effect du render loop (cleanup + scène recréée).
              setSceneReady(false);
              setInitKey((k) => k + 1);
            }}
            className="px-3 py-1.5 text-xs bg-gray-700 hover:bg-gray-600 text-white rounded"
          >
            Retry
          </button>
        </div>
      )}
      {/* Trajectory visualization — composant séparé qui gère ses propres lignes */}
      <TrajectoryVisualization
        sceneRef={sceneRef}
        objectsRef={objectsRef}
        isPlaying={isPlaying}
        hasMovements={movements.length > 0}
        nObjects={nObjects}
        sceneReady={sceneReady}
      />
      {/* Zones d'effets spatiaux — volumes translucides (sphere/box + falloff) */}
      <ZoneVisualization sceneRef={sceneRef} />
      {/* Interaction layer — canvas draw + overlays des modes
          (exclusifs par le slice) : manipulate, assign, place-zone, edit-zone */}
      <SceneInteractionLayers
        drawMode={drawMode}
        assignMode={assignMode}
        manipulateMode={manipulateMode}
        draggingObject={draggingObject}
        drawCanvasRef={drawCanvasRef}
        marqueeDivRef={marqueeDivRef}
        handleDrawStart={handleDrawStart}
        handleDrawMove={handleDrawMove}
        handleDrawEnd={handleDrawEnd}
        handleDrawDoubleClick={handleDrawDoubleClick}
        handleZoomWheel={handleZoomWheel}
        raycastAt={raycastAt}
        handleAssignDown={handleAssignDown}
        handleManipulateDown={handleManipulateDown}
        handleManipulateMove={handleManipulateMove}
        handleManipulateUp={handleManipulateUp}
        handleManipulateWheel={handleManipulateWheel}
      />
      {/* Compas de navigation (VI1) — orientation permanente + snap ortho
          + orbite au drag. APRÈS les interaction layers : même z-overlay,
          l'ordre DOM décide — la navigation permanente doit recevoir ses
          événements dans tous les modes (le drag y était mort en manipulate). */}
      <CompassGizmo cameraRef={cameraRef} controlsRef={controlsRef} />
      {/* Menu clic-droit sur un objet — Release/Park/Copy/Paste position.
          Positions/état lus à l'ouverture via getState(). */}
      {objMenu && (() => {
        const st = useGraphStore.getState();
        return (
          <ContextMenu
            x={objMenu.x}
            y={objMenu.y}
            header={`Object ${st.manualOscIds[objMenu.obj] ?? objMenu.obj + 1}`}
            onClose={() => setObjMenu(null)}
            items={buildObjectMenuItems(
              objMenu.obj,
              st.objectStates[objMenu.obj] ?? 'track',
              st.emittedPositions[objMenu.obj],
            )}
          />
        );
      })()}
      {zoneMenu && (() => {
        const st = useGraphStore.getState();
        const zone = st.zones.find((z) => z.id === zoneMenu.zoneId);
        if (!zone) return null;
        return (
          <ContextMenu
            x={zoneMenu.x}
            y={zoneMenu.y}
            header={zone.name ? `Zone « ${zone.name} »` : 'Zone'}
            onClose={() => setZoneMenu(null)}
            items={buildZoneMenuItems(zone)}
          />
        );
      })()}
      {viewMenu && (
        <ContextMenu
          x={viewMenu.x}
          y={viewMenu.y}
          header="View"
          onClose={() => setViewMenu(null)}
          items={[
            // Création en scène — le geste naturel du manipulate mode
            // complété : on crée une zone là où on regarde, sphère r=2
            // aux défauts du panneau, puis sélection + ouverture de
            // l'édition pour raffiner (canaux, falloff, nom) — la boucle
            // de raffinement démarre immédiatement.
            ...(viewMenu.world
              ? [{
                  label: `Create zone here (${viewMenu.world[0].toFixed(1)}, ${viewMenu.world[1].toFixed(1)})`,
                  title: 'Sphere radius 2 at this point — refine channels/falloff/name in the panel',
                  onClick: () => {
                    const w = viewMenu.world as [number, number, number];
                    const st = useGraphStore.getState();
                    st.addZone({
                      shape: 'sphere',
                      a: w,
                      radius: 2,
                      falloff: 0.5,
                      channels: { Gain: 1 },
                      name: '',
                    }).then((createdId) => {
                      // L'id revient du backend — sélection directe : l'inspector
                      // bascule en mode zone immédiatement, la boucle de
                      // raffinement démarre sans chercher la zone par géométrie.
                      if (createdId) st.setSelectedZoneId(createdId);
                      toast.success('Zone created — refine it in the inspector');
                    }).catch((e) => toast.error(`Zone creation failed: ${e}`));
                  },
                }]
              : []),
            ...buildViewMenuItems(),
          ]}
        />
      )}
      {/* État vide — aucun move actif, aucun slot en édition : le canvas
          communique la prochaine action au lieu d'afficher une plaine vide.
          pointer-events-none : l'orbit reste utilisable. */}
      {movements.length === 0 && editingSlotId === null && !manipulateMode && !drawMode && (
        <div className="absolute inset-0 z-overlay flex items-center justify-center pointer-events-none">
          <div className="text-center bg-gray-900/70 backdrop-blur rounded-xl px-6 py-4 border border-gray-700/40">
            <div className="text-gray-300 text-xs font-medium">No move running</div>
            <div className="text-gray-500 text-xs mt-1.5 leading-relaxed">
              <span className="text-gray-400">+ Move</span> creates a slot · a <span className="text-gray-400">template</span> fills it · <span className="text-gray-400">▶</span> launches it
            </div>
          </div>
        </div>
      )}
      </div>
      </div>
      {/* Status bar dockée — footer : hint, compteurs, coords, perf */}
      <ViewerStatusBar cursorReadoutRef={cursorReadoutRef} />
    </div>
  );
};

export default Scene3D;
