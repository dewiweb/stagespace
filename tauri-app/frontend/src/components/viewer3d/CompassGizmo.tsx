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

/// Planes de translation — logique Blender : chaque plane est spannée par
/// deux axes et colorée par l'axe exclu (sa normale). XY = le plateau
/// (x right, y depth) — le plan de translation le plus naturel du métier.
/// Left-drag sur une plane = translation caméra contrainte à ce plan.
const PLANES: Array<{ id: string; axes: [string, string]; normal: string }> = [
  { id: 'xy', axes: ['x', 'y'], normal: 'z' },
  { id: 'xz', axes: ['x', 'z'], normal: 'y' },
  { id: 'yz', axes: ['y', 'z'], normal: 'x' },
];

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
  const dragRef = useRef<{ x: number; y: number; moved: boolean; snapTarget: { axis: string; sign: number } | null; plane?: string } | null>(null);
  // Polygones écran des planes + positions pour hit-test — mutés dans la
  // boucle rAF comme les axes.
  const planeElsRef = useRef<Record<string, SVGPolygonElement | null>>({});
  const planeScreenRef = useRef<Record<string, Array<{ x: number; y: number }>>>({});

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
      // Planes de translation — parallélogramme dans le coin entre les
      // deux axes positifs (modèle Blender), coloré par l'axe exclu.
      for (const p of PLANES) {
        const [u, v] = p.axes;
        const pu = screenPosRef.current[`${u}+`];
        const pv = screenPosRef.current[`${v}+`];
        const el = planeElsRef.current[p.id];
        if (!pu || !pv || !el) continue;
        // directions écran unitaires depuis le centre
        const du = { x: pu.x - CENTER, y: pu.y - CENTER };
        const dv = { x: pv.x - CENTER, y: pv.y - CENTER };
        const lu = Math.hypot(du.x, du.y) || 1;
        const lv = Math.hypot(dv.x, dv.y) || 1;
        // Quad ancré à l'origine du gizmo (modèle Blender) — le premier
        // coin est le centre, la plane s'étend dans le coin des deux axes.
        const f = 0.55; // extension le long de chaque axe
        const corners = [
          { x: CENTER, y: CENTER },
          { x: CENTER + (du.x / lu) * RADIUS * f, y: CENTER + (du.y / lu) * RADIUS * f },
          { x: CENTER + (du.x / lu) * RADIUS * f + (dv.x / lv) * RADIUS * f, y: CENTER + (du.y / lu) * RADIUS * f + (dv.y / lv) * RADIUS * f },
          { x: CENTER + (dv.x / lv) * RADIUS * f, y: CENTER + (dv.y / lv) * RADIUS * f },
        ];
        planeScreenRef.current[p.id] = corners;
        el.setAttribute('points', corners.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' '));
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

  /// Plane sous un point widget (coords locales) — point-in-polygon
  /// convexe, null si aucune. Partagé par le hit-test du drag et le
  /// highlight au survol.
  const planeAt = (x: number, y: number): string | null => {
    for (const p of PLANES) {
      const poly = planeScreenRef.current[p.id];
      if (!poly || poly.length !== 4) continue;
      let inside = false;
      for (let i = 0, j = 3; i < 4; j = i++) {
        if ((poly[i].y > y) !== (poly[j].y > y) && x < ((poly[j].x - poly[i].x) * (y - poly[i].y)) / (poly[j].y - poly[i].y) + poly[i].x) inside = !inside;
      }
      if (inside) return p.id;
    }
    return null;
  };

  /// Highlight de la plane survolée — affordance avant le geste : la
  /// plane annonce qu'elle est saisissable (feedback précède conséquence).
  const highlightPlane = (id: string | null) => {
    for (const p of PLANES) {
      const el = planeElsRef.current[p.id];
      if (!el) continue;
      const on = p.id === id;
      el.setAttribute('fill-opacity', on ? '0.55' : '0.22');
      el.setAttribute('stroke-opacity', on ? '1' : '0.5');
    }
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
    // Hit-test des planes de translation AVANT le drag générique —
    // left-drag sur une plane = translation contrainte (modèle Blender).
    const planeTarget = snapTarget ? null : planeAt(x, y);
    dragRef.current = { x: e.clientX, y: e.clientY, moved: false, snapTarget, plane: planeTarget ?? undefined };
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // pointeur inactif — pas bloquant
    }
    e.stopPropagation();
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) {
      // Survol hors drag — la plane sous le curseur se highlight
      // (affordance : elle annonce qu'elle est saisissable).
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      highlightPlane(planeAt(e.clientX - rect.left, e.clientY - rect.top));
      return;
    }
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
    if (d.plane) {
      // Translation contrainte au plan (Blender) — caméra ET target
      // glissent ensemble le long des deux axes du plan. Le mouvement
      // écran est projeté sur la direction écran de chaque axe : le
      // curseur reste cohérent avec le déplacement monde perçu.
      const plane = PLANES.find((p) => p.id === d.plane);
      if (!plane) return;
      const dist = camera.position.distanceTo(target);
      const scale = dist * 0.0012;
      const delta = new THREE.Vector3();
      for (const axisId of plane.axes) {
        const a = AXES.find((x) => x.id === axisId);
        const sp = screenPosRef.current[`${axisId}+`];
        if (!a || !sp) continue;
        const dirX = sp.x - CENTER, dirY = sp.y - CENTER;
        const len = Math.hypot(dirX, dirY) || 1;
        // composante du mouvement écran le long de cet axe
        const comp = (dx * (dirX / len) + dy * (dirY / len)) * scale;
        delta.add(a.dir.clone().multiplyScalar(comp));
      }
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
      title="Compass — drag to orbit, drag a colored plane to translate along it, click an axis tip to snap (ringed green = upstage)"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => highlightPlane(null)}
      onContextMenu={(e) => e.preventDefault()}
    >
    <svg ref={svgRef} width={SIZE} height={SIZE}>
      <circle cx={CENTER} cy={CENTER} r={CENTER - 2} fill="rgba(10,12,16,0.55)" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
      {/* Planes de translation (Blender) — colorées par l'axe exclu,
          géométrie mutée dans la boucle rAF. Sous les axes. */}
      {PLANES.map((p) => {
        const normalAxis = AXES.find((a) => a.id === p.normal);
        return (
          <polygon
            key={p.id}
            ref={(el) => {
              planeElsRef.current[p.id] = el;
            }}
            points=""
            fill={normalAxis?.color ?? '#888'}
            fillOpacity="0.22"
            stroke={normalAxis?.color ?? '#888'}
            strokeOpacity="0.5"
            strokeWidth="0.8"
          />
        );
      })}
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
