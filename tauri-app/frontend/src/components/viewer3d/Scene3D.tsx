import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { useGraphStore } from '../../store/useGraphStore';
import { TriangleAlert } from 'lucide-react';
import { debugPerf } from '../../utils/debugPerf';

// Exposer debugPerf sur window pour le render loop et le listener IPC
window.__debugPerf = debugPerf;
import { ViewerToolbar } from './ViewerToolbar';
import { ViewerStatusBar } from './ViewerStatusBar';
import { ViewerToolPalette } from './ViewerToolPalette';
import { fromThree } from '../../utils/coords';
import { boundingSphereOfPoints, computeFraming } from '../../utils/frameSelection';
import { isModalOpen } from '../../utils/modalGuard';
import { emptyOfflineFormationCentroid } from '../../utils/formationVisual';
import { toast } from '../../utils/toast-helpers';
import { TrajectoryVisualization } from './TrajectoryVisualization';
import { ZoneVisualization } from './ZoneVisualization';
import { useHolMarkers } from '../../hooks/useHolMarkers';
import { usePoseGhosts } from '../../hooks/usePoseGhosts';
import { useObjects3D } from '../../hooks/useObjects3D';
import { useManipulateHandle } from '../../hooks/useManipulateHandle';
import { useInteractionModes } from '../../hooks/useInteractionModes';
import { useDrawMode } from '../../hooks/useDrawMode';
import { useRenderLoop } from '../../hooks/useRenderLoop';
import { useScenePicking } from '../../hooks/useScenePicking';
import { useSceneGestures } from '../../hooks/useSceneGestures';
import { useInputSpine, lockReason } from '../../hooks/useInputSpine';
import { SceneInteractionLayers } from './SceneInteractionLayers';
import ContextMenu from '../ui/ContextMenu';
import { buildViewMenuItems } from '../../utils/viewMenuItems';
import { buildZoneMenuItems } from '../../utils/zoneMenuItems';
import { buildObjectMenuItems } from '../../utils/objectMenuItems';
import { buildMultiMenuItems, menuScopeFor } from '../../utils/multiMenuItems';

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
  const formationDesignated = useGraphStore((s) => s.editingSlotId != null);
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
          idx = holProj.tracks.findIndex((t) => t.id === oscId);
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

  // UX-017 — « F » cadre la sélection dans le viewer (réflexe Blender/Unity).
  // Priorité de sélection : multi-sélection manipulate > objet inspecté >
  // tous les objets visibles (frame-all de repli). La vérité visuelle fait
  // foi : positions des meshes, pas le pipeline de position — ce qu'on
  // voit est ce qu'on cadre. La direction de vue est préservée (orbite).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'f' && e.key !== 'F') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // Modal ouvert — cadrer derrière un dialog est une surprise muette.
      if (isModalOpen()) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
        if (tag === 'BUTTON') return;
      }
      // Viewer invisible (autre surface, mode focus) — cadrer à l'aveugle
      // ne ferait que surprendre au retour.
      const container = containerRef.current;
      if (!container || container.offsetParent === null) return;
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      if (!camera || !controls) return;

      const st = useGraphStore.getState();
      const meshes = objectsRef.current;
      const visible = meshes
        .map((mesh, i) => ({ mesh, i }))
        .filter(({ mesh }) => mesh.visible);
      if (visible.length === 0) return;

      let members = visible;
      if (st.manipSelection.size > 0) {
        members = visible.filter(({ i }) => st.manipSelection.has(i));
      } else if (st.selectedObjIndex != null) {
        const hit = visible.filter(({ i }) => i === st.selectedObjIndex);
        if (hit.length > 0) members = hit;
      }
      if (members.length === 0) return;

      const pts = members.map(({ mesh }): [number, number, number] => [
        mesh.position.x,
        mesh.position.y,
        mesh.position.z,
      ]);
      const sphere = boundingSphereOfPoints(pts);
      if (!sphere) return;

      const frame = computeFraming(
        sphere,
        [camera.position.x, camera.position.y, camera.position.z],
        [controls.target.x, controls.target.y, controls.target.z],
        camera.fov,
        camera.aspect,
        { margin: 1.15, minRadius: 1.5, minDist: controls.minDistance, maxDist: controls.maxDistance },
      );
      camera.position.set(...frame.position);
      controls.target.set(...frame.target);
      controls.update();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [objectsRef]);
  const { handleRef, trajectoryLineRef, constellationHandleRef } = useManipulateHandle({ sceneRef, formationDesignated });
  // Centroïde offline du slot stoppé — TrajectoryVisualization l'écrit au
  // sampling, useRenderLoop le lit à 60fps sans re-render React.
  const offlineCentroidRef = useRef(emptyOfflineFormationCentroid());
  // Lignes de trajectoire — partagées TrajectoryVisualization ↔ épine :
  // le drag de formation les translate en direct pendant le geste.
  const trajectoryLinesRef = useRef<import('three').Line[]>([]);
  useInteractionModes({ controlsRef, rendererRef, drawMode, assignMode });

  // Plan de travail du draw mode — grille de visu créée par useRenderLoop.
  const workPlaneRef = useRef<THREE.Group | null>(null);
  // Readout curseur de la status bar — span muté direct (60Hz sans React).
  const cursorReadoutRef = useRef<HTMLSpanElement | null>(null);

  // ── Hooks extraits (handlers d'interaction) ──
  const { drawCanvasRef, marqueeDivRef, handleDrawStart, handleDrawMove, handleDrawEnd, handleDrawDoubleClick } =
    useDrawMode({ cameraRef, containerRef, controlsRef, cursorReadoutRef });
  const { handleZoomWheel, raycastAt, pickObjectIndexAt, zoneIdAt } =
    useScenePicking({ cameraRef, controlsRef, containerRef, sceneRef, objectsRef });
  // Membres du drag en cours — lu par le render loop pour garder les
  // membres visibles pendant le drag. Possédé ici, écrit par l'épine
  // (useInputSpine — seul contexte de drag depuis la tranche 5).
  const draggingSetRef = useRef<Set<number>>(new Set());

  // ── Épine d'input du neutre (reboot) — possède TOUT l'input quand
  // aucun mode n'est armé : arbitrage par cible (contenu/vide), caméra
  // manuelle, verbes à étendue. Le neutre est l'état de manipulation
  // depuis la tranche 5 — manipulate comme mode n'existe plus.
  const { handleSpineDown, handleSpineMove, handleSpineUp, handleSpineCancel, handleSpineWheel } =
    useInputSpine({
      cameraRef,
      controlsRef,
      containerRef,
      objectsRef,
      handleRef,
      constellationHandleRef,
      pickObjectIndexAt,
      raycastAt,
      zoneIdAt,
      draggingSetRef,
      trajectoryLinesRef,
      offlineCentroidRef,
    });

  // ── Gestes extraits — pick/raycast, zones, gestes transverses ──
  // useScenePicking : NDC→raycast + pick objet proximité + zone index + zoom
  // useZoneGestures : place + drag/resize des zones manuelles
  // useSceneGestures : tap-select + release clic-droit + assign
  // Menu clic-droit objet — état lu via getState() à l'ouverture (pas de
  // subscription 30Hz à emittedPositions ici).
  const [objMenu, setObjMenu] = useState<{ x: number; y: number; obj: number; multi: number[] | null } | null>(null);
  const objMenuAt = React.useRef(0);
  const [zoneMenu, setZoneMenu] = useState<{ x: number; y: number; zoneId: string } | null>(null);
  const zoneMenuAt = React.useRef(0);
  const [viewMenu, setViewMenu] = React.useState<{ x: number; y: number; world: [number, number, number] | null } | null>(null);
  const { handleScenePointerDown, handleScenePointerUp, handleAssignDown } =
    useSceneGestures({
      pickObjectIndexAt,
      raycastAt,
      zoneIdAt,
      // Clic-droit tap sur un objet → menu (Release/Park/Copy/Paste) —
      // instantané reste Ctrl+clic, géré dans le hook. Membre d'une
      // multi-sélection marquee (≥ 2) → menu du GROUPE (capture pose,
      // origins batch, park/release groupés) ; la sélection n'est pas
      // modifiée par le clic-droit.
      onObjectContextMenu: (obj, x, y) => {
        objMenuAt.current = Date.now();
        const sel = useGraphStore.getState().manipSelection;
        const multi = menuScopeFor(obj, sel) === 'multi' ? [...sel] : null;
        setObjMenu({ x, y, obj, multi });
      },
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
    constellationHandleRef,
    trajectoryLineRef,
    offlineCentroidRef,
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

  // Render loop (scène + animate 60fps) → useRenderLoop hook ci-dessus
  // Handle resize → fusionné dans le ResizeObserver ci-dessus
  // .hol tracks markers + labels → useHolMarkers hook
  // Objects sphères + labels → useObjects3D hook
  // TrajectoryVisualization → composant séparé (voir <TrajectoryVisualization /> ci-dessous)
  // Toggle OrbitControls + pointer events → useInteractionModes hook
  // Build trajectory handle + line → useManipulateHandle hook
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
        onPointerDown={(e) => {
          handleScenePointerDown(e);
          // Menu contextuel ouvert — le press ne doit pas devenir un
          // geste : le clic qui ferme le menu est absorbé (convention).
          // Sans ce gate, les events du menu (portal React — ils bullent
          // dans l'arbre React même rendus hors du canvas) sélectionneraient
          // ou dragueraient ce qui se trouve derrière le menu.
          if (!objMenu && !zoneMenu && !viewMenu) handleSpineDown(e);
        }}
        onPointerUp={(e) => {
          handleScenePointerUp(e);
          handleSpineUp(e);
        }}
        onPointerCancel={handleSpineCancel}
        onWheel={handleSpineWheel}
        onPointerMove={(e) => {
          handleSpineMove(e);
          // Hover-highlight — feedback pré-sélection : l'entité détectée
          // sous le pointeur (objet d'abord, zone sinon) est surlignée.
          // Throttle ~60ms : le raycast à chaque move serait du gaspillage.
          // Actif hors modes interactifs — en draw/assign le geste a
          // sa propre grammaire.
          const now = performance.now();
          if (now - lastHoverRef.current > 60) {
            lastHoverRef.current = now;
            const st = useGraphStore.getState();
            const hoverActive = !st.drawMode && !st.assignMode;
            if (hoverActive) {
              const objIdx = pickObjectIndexAt(e, { proximityPx: 40 });
              if (objIdx !== null) {
                st.setHoveredEntity({ kind: 'object', index: objIdx });
              } else {
                const r = raycastAt(e);
                const zid = r ? zoneIdAt(r) : null;
                st.setHoveredEntity(zid ? { kind: 'zone', id: zid } : null);
              }
            } else if (st.hoveredEntity !== null) {
              st.setHoveredEntity(null);
            }
            // Curseur-refus (refus-dit, tranche 2) : la provenance
            // verrouillée le dit AVANT la tentative — not-allowed au
            // survol ; les cibles manipulables annoncent leur prise.
            // Impératif : muter style.cursor ne re-rend pas React.
            if (containerRef.current) {
              // Re-getState : `st` date d'avant le setHoveredEntity ci-
              // dessus (zustand set est synchrone, le snapshot non).
              const fresh = useGraphStore.getState();
              const hov = fresh.hoveredEntity;
              let cur = '';
              if (hov?.kind === 'object') {
                cur = lockReason(fresh.objectStates[hov.index]) ? 'not-allowed' : 'grab';
              } else if (hov?.kind === 'zone') {
                cur = 'grab';
              }
              if (containerRef.current.style.cursor !== cur) containerRef.current.style.cursor = cur;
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
          if (containerRef.current) containerRef.current.style.cursor = '';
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
        offlineCentroidRef={offlineCentroidRef}
        pathLinesRef={trajectoryLinesRef}
      />
      {/* Zones d'effets spatiaux — volumes translucides (sphere/box + falloff) */}
      <ZoneVisualization sceneRef={sceneRef} />
      {/* Interaction layer — canvas draw + overlays des modes
          (exclusifs par le slice) : assign, draw */}
      <SceneInteractionLayers
        drawMode={drawMode}
        assignMode={assignMode}
        drawCanvasRef={drawCanvasRef}
        marqueeDivRef={marqueeDivRef}
        handleDrawStart={handleDrawStart}
        handleDrawMove={handleDrawMove}
        handleDrawEnd={handleDrawEnd}
        handleDrawDoubleClick={handleDrawDoubleClick}
        handleZoomWheel={handleZoomWheel}
        raycastAt={raycastAt}
        handleAssignDown={handleAssignDown}
      />
      {/* Menu clic-droit sur un objet — Release/Park/Copy/Paste position.
          Positions/état lus à l'ouverture via getState(). */}
      {objMenu && (() => {
        const st = useGraphStore.getState();
        return (
          <ContextMenu
            x={objMenu.x}
            y={objMenu.y}
            header={
              objMenu.multi
                ? `${objMenu.multi.length} objects selected`
                : `Object ${st.manualOscIds[objMenu.obj] ?? objMenu.obj + 1}`
            }
            onClose={() => setObjMenu(null)}
            items={
              objMenu.multi
                ? buildMultiMenuItems(objMenu.multi)
                : buildObjectMenuItems(
                    objMenu.obj,
                    st.objectStates[objMenu.obj] ?? 'track',
                    st.emittedPositions[objMenu.obj],
                  )
            }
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
            header={zone.name ? `Zone "${zone.name}"` : 'Zone'}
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
            // Création en scène — le geste naturel du neutre :
            // on crée une zone là où on regarde, sphère r=2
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
      {movements.length === 0 && editingSlotId === null && !drawMode && (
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
