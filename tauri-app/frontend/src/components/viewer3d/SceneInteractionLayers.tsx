import React, { MutableRefObject } from 'react';
import * as THREE from 'three';

/// Props du bundle interaction — handlers produits par les hooks
/// (useScenePicking / useZoneGestures / useSceneGestures / useDrawMode /
/// useManipulateMode). Le composant ne connaît rien de la scène : il câble
/// les overlays plein-écran des modes interactifs + le canvas draw.
export interface SceneInteractionLayersProps {
  drawMode: boolean;
  zonePlaceMode: boolean;
  assignMode: boolean;
  manipulateMode: boolean;
  draggingHandle: boolean;
  draggingObject: number | null;
  drawCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  // Rectangle marquee de la sélection CPs — muté direct par useDrawMode.
  marqueeDivRef: MutableRefObject<HTMLDivElement | null>;
  handleDrawStart: (e: React.PointerEvent) => void;
  handleDrawMove: (e: React.PointerEvent) => void;
  handleDrawEnd: (e: React.PointerEvent) => void;
  handleDrawDoubleClick: (e: React.MouseEvent) => void;
  handleZoomWheel: (e: React.WheelEvent) => void;
  raycastAt: (e: { clientX: number; clientY: number }) => THREE.Raycaster | null;
  handleZonePlaceDown: (e: React.PointerEvent) => void;
  handleAssignDown: (e: React.PointerEvent) => void;
  handleManipulateDown: (e: React.PointerEvent) => void;
  handleManipulateMove: (e: React.PointerEvent) => void;
  handleManipulateUp: (e: React.PointerEvent) => void;
  handleManipulateWheel: (e: React.WheelEvent) => void;
}

/**
 * Couches interactives du viewer 3D — overlays plein-écran des modes +
 * canvas draw. L'exclusion mutuelle (slice) garantit qu'un seul overlay
 * est monté ; l'ordre DOM détermine la capture des events.
 */
export const SceneInteractionLayers: React.FC<SceneInteractionLayersProps> = (p) => (
  <>
    <canvas
      ref={p.drawCanvasRef}
      className="absolute inset-0 z-overlay"
      style={{
        width: '100%',
        height: '100%',
        pointerEvents: p.drawMode ? 'auto' : 'none',
        cursor: p.drawMode ? 'crosshair' : 'default',
      }}
      onPointerDown={p.handleDrawStart}
      onPointerMove={p.handleDrawMove}
      onPointerUp={p.handleDrawEnd}
      onPointerCancel={p.handleDrawEnd}
      onDoubleClick={p.handleDrawDoubleClick}
      // Le clic-droit sert à supprimer des CPs en mode edit — pas de menu.
      onContextMenu={p.drawMode ? (e) => e.preventDefault() : undefined}
      onWheel={p.handleZoomWheel}
    />
    <div
      ref={p.marqueeDivRef}
      className="absolute z-overlay pointer-events-none border border-stagespace-target/80 bg-stagespace-target/10"
      style={{ display: 'none' }}
    />
    {p.zonePlaceMode && (
      <div
        className="absolute inset-0 z-overlay"
        style={{ cursor: 'crosshair' }}
        onPointerDown={p.handleZonePlaceDown}
        onWheel={p.handleZoomWheel}
      />
    )}
    {p.assignMode && (
      <div
        className="absolute inset-0 z-overlay"
        style={{ cursor: 'pointer' }}
        onPointerDown={p.handleAssignDown}
        onWheel={p.handleZoomWheel}
      />
    )}
    {p.manipulateMode && (
      <div
        className="absolute inset-0 z-overlay"
        style={{ cursor: p.draggingHandle || p.draggingObject !== null ? 'grabbing' : 'grab' }}
        onPointerDown={p.handleManipulateDown}
        onPointerMove={p.handleManipulateMove}
        onPointerUp={p.handleManipulateUp}
        onPointerCancel={p.handleManipulateUp}
        onWheel={p.handleManipulateWheel}
      />
    )}
  </>
);

export default SceneInteractionLayers;
