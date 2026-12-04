import React, { useEffect, useRef, MutableRefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

interface CompassGizmoProps {
  cameraRef: MutableRefObject<THREE.PerspectiveCamera | null>;
  controlsRef: MutableRefObject<OrbitControls | null>;
}

/// Axes en coords BACKEND (le sens métier) exprimés en Three.js :
/// X = right, Y = depth/upstage, Z = up — permutation (x, z, y).
/// +Y backend = direction upstage — le « nord du plateau » (partie 3/5
/// de la revue) : marqué distinctement, c'est l'ancrage spatial permanent.
const AXES: Array<{
  id: string;
  label: string;
  dir: THREE.Vector3; // direction positive en espace Three.js
  color: string;
  upstage?: boolean;
}> = [
  { id: 'x', label: 'X', dir: new THREE.Vector3(1, 0, 0), color: '#e06c75' },
  { id: 'y', label: 'Y', dir: new THREE.Vector3(0, 0, 1), color: '#98c379', upstage: true },
  { id: 'z', label: 'Z', dir: new THREE.Vector3(0, 1, 0), color: '#61afef' },
];

const SIZE = 88;
const CENTER = SIZE / 2;
const RADIUS = 30; // longueur des axes projetés
const DOT_HIT = 9; // hit d'un embout d'axe (px écran du widget)

/**
 * Compas de navigation — chantier VI1 (revue viewer interactions).
 * Coin supérieur droit du viewer : la orientation de la caméra en un
 * coup d'œil permanent + snap ortho au clic sur un embout d'axe +
 * orbite au drag. La direction upstage (+Y backend) est marquée d'un
 * anneau : le nord du plateau, invariant spatial du produit.
 *
 * Rendu SVG muté directement dans une boucle rAF (positions lues de la
 * caméra à chaque frame) — pas de re-render React 60fps.
 */
export const CompassGizmo: React.FC<CompassGizmoProps> = ({ cameraRef, controlsRef }) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  // refs mutables des éléments SVG par axe/signe : lines + dots + labels
  const elsRef = useRef<Record<string, { line: SVGLineElement | null; pos: SVGCircleElement | null; neg: SVGCircleElement | null; posText: SVGTextElement | null }>>({});
  // Vue courante des embouts (pour hit-test) — coords widget.
  const screenPosRef = useRef<Record<string, { x: number; y: number }>>({});
  const dragRef = useRef<{ x: number; y: number; moved: boolean; snapTarget: { axis: string; sign: number } | null; pan?: boolean } | null>(null);

  // Boucle de sync — projette les axes monde dans l'espace caméra.
  useEffect(() => {
    let raf = 0;
    const sync = () => {
      raf = requestAnimationFrame(sync);
      const camera = cameraRef.current;
      if (!camera) return;
      const inv = camera.quaternion.clone().invert();
      for (const a of AXES) {
        const v = a.dir.clone().applyQuaternion(inv);
        // espace vue : x/y écran, z = profondeur (positif = vers le spectateur)
        const sx = CENTER + v.x * RADIUS;
        const sy = CENTER - v.y * RADIUS;
        const nx = CENTER - v.x * RADIUS;
        const ny = CENTER + v.y * RADIUS;
        screenPosRef.current[`${a.id}+`] = { x: sx, y: sy };
        screenPosRef.current[`${a.id}-`] = { x: nx, y: ny };
        const els = elsRef.current[a.id];
        if (!els) continue;
        if (els.line) {
          els.line.setAttribute('x2', sx.toFixed(1));
          els.line.setAttribute('y2', sy.toFixed(1));
        }
        if (els.pos) {
          els.pos.setAttribute('cx', sx.toFixed(1));
          els.pos.setAttribute('cy', sy.toFixed(1));
          // embout face caméra = plein, arrière = atténué (depth cue)
          els.pos.setAttribute('opacity', v.z > 0 ? '1' : '0.35');
        }
        if (els.neg) {
          els.neg.setAttribute('cx', nx.toFixed(1));
          els.neg.setAttribute('cy', ny.toFixed(1));
          els.neg.setAttribute('opacity', v.z > 0 ? '0.35' : '1');
        }
        if (els.posText) {
          els.posText.setAttribute('x', sx.toFixed(1));
          els.posText.setAttribute('y', (sy - 6).toFixed(1));
          els.posText.setAttribute('opacity', v.z > 0 ? '0.9' : '0.3');
        }
      }
    };
    raf = requestAnimationFrame(sync);
    return () => cancelAnimationFrame(raf);
  }, [cameraRef]);

  // Snap caméra le long d'un axe — distance au target préservée,
  // up vector adapté pour les vues verticales (même epsilon que les
  // vues fixées du draw : éviter la singularité de pôle).
  const snapTo = (axis: string, sign: number) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    const a = AXES.find((x) => x.id === axis);
    if (!a) return;
    const t = controls.target;
    const d = Math.max(camera.position.distanceTo(t), 2);
    const dir = a.dir.clone().multiplyScalar(sign);
    // Vue de dessus/dessous (Z backend = Y three) : up vector bascule sur
    // la profondeur — même traitement que le snap ortho du draw.
    if (Math.abs(dir.y) > 0.9) {
      camera.up.set(0, 0, dir.y > 0 ? 1 : -1);
      camera.position.set(t.x, t.y + d * sign * Math.sign(dir.y), t.z + d * 0.001);
      camera.lookAt(t);
      controls.update();
      return;
    }
    camera.up.set(0, 1, 0);
    camera.position.copy(t).add(dir.multiplyScalar(d));
    camera.lookAt(t);
    controls.update();
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    // Hit-test des embouts — positifs et négatifs.
    let snapTarget: { axis: string; sign: number } | null = null;
    for (const a of AXES) {
      for (const sign of [1, -1]) {
        const p = screenPosRef.current[`${a.id}${sign === 1 ? '+' : '-'}`];
        if (p && Math.hypot(p.x - x, p.y - y) < DOT_HIT) {
          snapTarget = { axis: a.id, sign };
          break;
        }
      }
      if (snapTarget) break;
    }
    dragRef.current = { x: e.clientX, y: e.clientY, moved: false, snapTarget, pan: e.button === 2 };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // pointeur inactif — pas bloquant
    }
    e.stopPropagation();
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    d.moved = true;
    d.x = e.clientX;
    d.y = e.clientY;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    const target = controls.target;
    if ((d as { pan?: boolean }).pan) {
      // Right-drag = translation (pan) — même verbe, même bouton que la
      // scène : caméra ET target glissent ensemble dans le plan écran,
      // amplitude proportionnelle à la distance (cohérence d'échelle).
      const dist = camera.position.distanceTo(target);
      const scale = dist * 0.0016;
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
      const delta = right.multiplyScalar(-dx * scale).add(up.multiplyScalar(dy * scale));
      camera.position.add(delta);
      target.add(delta);
      controls.update();
      e.stopPropagation();
      return;
    }
    // Drag = orbite — même cinématique que useCameraGestures.
    const offset = camera.position.clone().sub(target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    sph.theta -= dx * 0.008;
    sph.phi = Math.max(0.05, Math.min(Math.PI - 0.05, sph.phi - dy * 0.008));
    offset.setFromSpherical(sph);
    camera.position.copy(target).add(offset);
    camera.lookAt(target);
    controls.update();
    e.stopPropagation();
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    // Tap sans mouvement sur un embout = snap ortho de cette direction.
    if (d && !d.moved && d.snapTarget) {
      snapTo(d.snapTarget.axis, d.snapTarget.sign);
    }
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // capture déjà relâchée — pas bloquant
    }
    e.stopPropagation();
  };

  return (
    <div
      className="absolute top-2 right-2 z-overlay select-none"
      style={{ cursor: 'grab', touchAction: 'none' }}
      title="Compass — drag to orbit, right-drag to pan, click an axis tip to snap (ringed green = upstage)"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onContextMenu={(e) => e.preventDefault()}
    >
    <svg ref={svgRef} width={SIZE} height={SIZE}>
      <circle cx={CENTER} cy={CENTER} r={CENTER - 2} fill="rgba(10,12,16,0.55)" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
      {AXES.map((a) => (
        <g key={a.id}>
          <line
            ref={(el) => {
              elsRef.current[a.id] = { ...elsRef.current[a.id], line: el };
            }}
            x1={CENTER}
            y1={CENTER}
            x2={CENTER}
            y2={CENTER - RADIUS}
            stroke={a.color}
            strokeWidth="1.5"
            opacity="0.85"
          />
          <circle
            ref={(el) => {
              elsRef.current[a.id] = { ...elsRef.current[a.id], pos: el };
            }}
            cx={CENTER}
            cy={CENTER - RADIUS}
            r={a.upstage ? 5 : 4}
            fill={a.color}
            stroke={a.upstage ? '#fff' : 'none'}
            strokeWidth={a.upstage ? 1.2 : 0}
          />
          <circle
            ref={(el) => {
              elsRef.current[a.id] = { ...elsRef.current[a.id], neg: el };
            }}
            cx={CENTER}
            cy={CENTER + RADIUS}
            r="3"
            fill="none"
            stroke={a.color}
            strokeWidth="1"
          />
          <text
            ref={(el) => {
              elsRef.current[a.id] = { ...elsRef.current[a.id], posText: el };
            }}
            x={CENTER}
            y={CENTER - RADIUS - 6}
            fill={a.color}
            fontSize="8"
            fontWeight="600"
            textAnchor="middle"
            style={{ pointerEvents: 'none', userSelect: 'none' }}
          >
            {a.label}
          </text>
        </g>
      ))}
    </svg>
    </div>
  );
};

export default CompassGizmo;
