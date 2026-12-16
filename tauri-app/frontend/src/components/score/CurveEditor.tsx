/// Éditeur de courbe — keyframes {t, v} sur [0, endMs]. Grammaire par
/// cible, zéro mode : clic vide = pose un point · drag point = déplace
/// (toute la sélection si le point est dedans) · shift+drag vide =
/// marquee · clic droit point = MENU (delete/interp — jamais de
/// destruction directe, même convention que les clips) · drag poignée
/// = tangente bezier. Interp par keyframe (linear/step/smooth/bezier) —
/// la sélection révèle le sélecteur et les poignées. Évaluée par le
/// backend au play — le ghost rend exactement la même math (bissection
/// 40 itérations, mêmes clamps) via scoreCurveMath.
import React, { useRef, useState } from 'react';
import { useScoreStore, type CurveTarget } from '../../store/useScoreStore';
import type { ScoreKeyframe, ScoreInterp } from '../../store/useScoreStore';
import type { ParamDef } from './scoreParams';
import { useElementSize } from './useElementSize';
import { sampleKfs, curvePolyline } from '../../utils/scoreCurveMath';
import { UI_HEX } from '../../utils/uiColors';
import ContextMenu, { type ContextMenuItem } from '../ui/ContextMenu';

const SNAP_MS = 50;

/// Clipboard courbes — module-level : copier sur une courbe, coller sur
/// une autre (autre param, autre lane, autre clip). Une seule courbe à
/// la fois — c'est le geste "reprends ce profil là-bas".
let curveClipboard: ScoreKeyframe[] | null = null;

/// Tangentes par défaut à la conversion bezier — horizontal, tiers de
/// la span voisine (convention DCC : la conversion ne déforme pas la
/// courbe, elle la lisse).
function autoTangents(kfs: ScoreKeyframe[], i: number, endMs: number): Pick<ScoreKeyframe, 'tin' | 'tout'> {
  const k = kfs[i];
  const prevT = i > 0 ? kfs[i - 1].t : 0;
  const nextT = i < kfs.length - 1 ? kfs[i + 1].t : endMs;
  return {
    tin: [-Math.max(50, (k.t - prevT) / 3), 0],
    tout: [Math.max(50, (nextT - k.t) / 3), 0],
  };
}

export const CurveEditor: React.FC<{
  kfs?: ScoreKeyframe[];
  endMs: number;
  param: ParamDef;
  onCurve: (kfs: ScoreKeyframe[] | undefined) => void;
  /// Cible undo (clip/lane + param) — active le bouton undo score-scoped.
  undoTarget?: CurveTarget;
}> = ({ kfs, endMs, param: p, onCurve, undoTarget }) => {
  const end = endMs;
  const [wrapRef, measured] = useElementSize<HTMLDivElement>();
  const W = measured.width > 0 ? measured.width : 600;
  const H = measured.height > 0 ? measured.height : 100;
  const pad = 12;
  const spanX = Math.max(1, W - pad * 2);
  const spanY = Math.max(1, H - 16);
  const x = (t: number) => pad + (t / end) * spanX;
  const y = (v: number) => 8 + (1 - (v - p.min) / (p.max - p.min)) * spanY;
  const xInv = (px: number) => ((px - pad) / spanX) * end;
  const yInv = (py: number) => p.min + (1 - (py - 8) / spanY) * (p.max - p.min);

  const [selection, setSelection] = useState<Set<number>>(new Set());
  const [snapOn, setSnapOn] = useState(true);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [kfMenu, setKfMenu] = useState<{ x: number; y: number } | null>(null);

  type DragTarget =
    | { kind: 'point'; idx: number; startT: number; startV: number; origin: Map<number, ScoreKeyframe> }
    | { kind: 'tangent'; idx: number; side: 'tin' | 'tout' }
    | { kind: 'marquee' };
  const dragRef = useRef<DragTarget | null>(null);

  const snapT = (t: number) => (snapOn ? Math.round(t / SNAP_MS) * SNAP_MS : Math.round(t));
  const clampT = (t: number) => Math.max(0, Math.min(end, t));
  const clampV = (v: number) => Math.max(p.min, Math.min(p.max, Math.round(v * 100) / 100));

  const svgRef = useRef<SVGSVGElement | null>(null);
  const toLocal = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r) return { px: 0, py: 0 };
    return { px: e.clientX - r.left, py: e.clientY - r.top };
  };

  const sorted = (arr: ScoreKeyframe[]) => [...arr].sort((a, b) => a.t - b.t);

  /// Sélecteur d'interp — s'applique à toute la sélection. La conversion
  /// bezier pose des tangentes par défaut (sinon fallback linéaire muet).
  const setInterp = (mode: ScoreInterp) => {
    if (!kfs || selection.size === 0) return;
    const next = kfs.map((k, i) => {
      if (!selection.has(i)) return k;
      if (mode === 'bezier' && k.interp !== 'bezier') {
        return { ...k, interp: mode, ...autoTangents(kfs, i, end) };
      }
      return { ...k, interp: mode };
    });
    onCurve(next);
  };

  /// Drag de poignée — réécrit l'offset [dt, dv] relatif au point,
  /// clampé en temps dans la span du segment côté concerné. La poignée
  /// opposée pivote pour rester colinéaire en gardant sa longueur
  /// (tangente "smooth" DCC — la cassure se fera par un geste dédié si
  /// le besoin émerge).
  const dragTangent = (i: number, side: 'tin' | 'tout', px: number, py: number) => {
    if (!kfs) return;
    const k = kfs[i];
    const dt = xInv(px) - k.t;
    const dv = yInv(py) - k.v;
    const prevT = i > 0 ? kfs[i - 1].t : 0;
    const nextT = i < kfs.length - 1 ? kfs[i + 1].t : end;
    const cdt = side === 'tout'
      ? Math.max(0, Math.min(nextT - k.t, dt))
      : Math.min(0, Math.max(-(k.t - prevT), dt));
    const len = Math.hypot(cdt, dv);
    if (len < 1e-6) return;
    const next = kfs.map((kk, j) => {
      if (j !== i) return kk;
      const out = { ...kk, [side]: [cdt, dv] as [number, number] };
      // Miroir colinéaire de l'opposée — longueur propre préservée.
      const otherSide = side === 'tin' ? 'tout' : 'tin';
      const other = kk[otherSide];
      if (other) {
        const olen = Math.hypot(other[0], other[1]);
        if (olen > 1e-6) {
          out[otherSide] = [(-cdt / len) * olen, (-dv / len) * olen];
        } else {
          out[otherSide] = [-cdt, -dv];
        }
      }
      return out;
    });
    onCurve(next);
  };

  const selInterp: ScoreInterp | undefined =
    selection.size > 0 && kfs ? kfs[[...selection][0]]?.interp ?? 'linear' : undefined;

  /// Suppression de la sélection courante — le seul chemin destructeur,
  /// atteint par le menu (acte intentionnel labellé). Un keyframe restant
  /// est une courbe valide (valeur constante) ; zéro = courbe effacée.
  const deleteSelection = () => {
    if (!kfs || selection.size === 0) return;
    const next = kfs.filter((_, j) => !selection.has(j));
    setSelection(new Set());
    onCurve(next.length ? next : undefined);
  };

  /// Menu contextuel du keyframe — convention transversale de l'app :
  /// le clic droit PROPOSE, il ne détruit jamais directement (trou
  /// d'audit CRUD — c'était la seule surface inverse). Le menu enseigne
  /// les interps, ✓ sur le mode courant de la sélection.
  const kfMenuItems = (): ContextMenuItem[] => {
    const n = selection.size;
    const modes: { id: ScoreInterp; label: string }[] = [
      { id: 'linear', label: 'linear' },
      { id: 'step', label: 'step' },
      { id: 'smooth', label: 'smooth' },
      { id: 'bezier', label: 'bezier' },
    ];
    return [
      {
        label: n > 1 ? `Delete ${n} keyframes` : 'Delete keyframe',
        danger: true,
        onClick: deleteSelection,
      },
      { separator: true },
      ...modes.map((m): ContextMenuItem => ({
        label: selInterp === m.id ? `✓ ${m.label}` : m.label,
        title: `${m.label} interpolation — selection`,
        onClick: () => setInterp(m.id),
      })),
    ];
  };

  return (
    <div ref={wrapRef} className="flex-1 min-h-0 min-w-0 relative">
      <svg
        ref={svgRef}
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        className="cursor-crosshair"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const { px, py } = toLocal(e);
          if (e.shiftKey) {
            // Marquee — sélection rectangulaire de points.
            dragRef.current = { kind: 'marquee' };
            setMarquee({ x0: px, y0: py, x1: px, y1: py });
            (e.target as Element).setPointerCapture?.(e.pointerId);
            return;
          }
          // Clic sur le fond → nouveau keyframe.
          const t = clampT(snapT(xInv(px)));
          const v = clampV(yInv(py));
          const next = kfs ? [...kfs] : [{ t: 0, v: p.def }];
          next.push({ t, v });
          onCurve(sorted(next));
        }}
        onPointerMove={(e) => {
          if (!dragRef.current || !kfs) return;
          const { px, py } = toLocal(e);
          const drag = dragRef.current;
          if (drag.kind === 'marquee') {
            setMarquee((m) => (m ? { ...m, x1: px, y1: py } : m));
          } else if (drag.kind === 'tangent') {
            dragTangent(drag.idx, drag.side, px, py);
          } else {
            // Drag point — toute la sélection si le point est dedans.
            const dt = snapT(xInv(px)) - drag.startT;
            const dv = yInv(py) - drag.startV;
            const moving = selection.has(drag.idx) ? selection : new Set([drag.idx]);
            const next = kfs.map((k, j) => {
              if (!moving.has(j)) return k;
              const o = drag.origin.get(j) ?? k;
              return { ...k, t: clampT(o.t + dt), v: clampV(o.v + dv) };
            });
            onCurve(sorted(next));
          }
        }}
        onPointerUp={() => {
          if (dragRef.current?.kind === 'marquee' && marquee && kfs) {
            // Sélection des points dans le rectangle (coords écran).
            const [xa, xb] = [Math.min(marquee.x0, marquee.x1), Math.max(marquee.x0, marquee.x1)];
            const [ya, yb] = [Math.min(marquee.y0, marquee.y1), Math.max(marquee.y0, marquee.y1)];
            const hit = new Set<number>();
            kfs.forEach((k, i) => {
              const cx = x(k.t), cy = y(k.v);
              if (cx >= xa && cx <= xb && cy >= ya && cy <= yb) hit.add(i);
            });
            setSelection(hit);
          }
          setMarquee(null);
          dragRef.current = null;
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <rect x={x(0)} y={0} width={x(end) - x(0)} height={H} className="fill-stagespace-modulation/5" />
        <line x1={x(0)} y1={y(p.def)} x2={x(end)} y2={y(p.def)} stroke={UI_HEX.dim} strokeDasharray="4 4" strokeOpacity={0.5} />
        <text x={x(0) + 2} y={y(p.def) - 2} className="fill-gray-500" fontSize={8}>
          {p.def}
        </text>
        {!kfs && (
          <line
            x1={x(0)} y1={y(p.def)} x2={x(end)} y2={y(p.def)}
            stroke={UI_HEX.modulation} strokeOpacity={0.4} strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
        )}
        {kfs ? (
          <>
            {/* Courbe évaluée — la même math que le backend (bezier
                résolu par bissection, pas une simple polyligne). */}
            <polyline
              points={curvePolyline(kfs, end, 120, x, y)}
              fill="none" stroke={UI_HEX.modulation} strokeWidth={1.5} vectorEffect="non-scaling-stroke"
            />
            {/* Poignées des points bezier sélectionnés — lignes + prises. */}
            {kfs.map((k, i) => {
              if (k.interp !== 'bezier' || !selection.has(i)) return null;
              return (
                <g key={`h${i}`}>
                  {k.tin && (
                    <>
                      <line x1={x(k.t)} y1={y(k.v)} x2={x(k.t + k.tin[0])} y2={y(k.v + k.tin[1])} stroke={UI_HEX.tracking} strokeWidth={1} strokeOpacity={0.7} />
                      <circle
                        cx={x(k.t + k.tin[0])} cy={y(k.v + k.tin[1])} r={4}
                        className="stroke-gray-900 cursor-grab" fill={UI_HEX.tracking}
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          e.stopPropagation();
                          dragRef.current = { kind: 'tangent', idx: i, side: 'tin' };
                          (e.target as Element).setPointerCapture(e.pointerId);
                        }}
                      />
                    </>
                  )}
                  {k.tout && (
                    <>
                      <line x1={x(k.t)} y1={y(k.v)} x2={x(k.t + k.tout[0])} y2={y(k.v + k.tout[1])} stroke={UI_HEX.tracking} strokeWidth={1} strokeOpacity={0.7} />
                      <circle
                        cx={x(k.t + k.tout[0])} cy={y(k.v + k.tout[1])} r={4}
                        className="stroke-gray-900 cursor-grab" fill={UI_HEX.tracking}
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          e.stopPropagation();
                          dragRef.current = { kind: 'tangent', idx: i, side: 'tout' };
                          (e.target as Element).setPointerCapture(e.pointerId);
                        }}
                      />
                    </>
                  )}
                </g>
              );
            })}
            {kfs.map((k, i) => (
              <circle
                key={i} cx={x(k.t)} cy={y(k.v)} r={5}
                className="stroke-gray-900 cursor-grab"
                fill={selection.has(i) ? UI_HEX.conduite : UI_HEX.modulation}
                strokeWidth={1.5}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  (e.target as Element).setPointerCapture(e.pointerId);
                  // Sélection : clic simple = remplace, shift = accumule.
                  const next = new Set(selection);
                  if (e.shiftKey) {
                    if (next.has(i)) next.delete(i); else next.add(i);
                  } else if (!next.has(i)) {
                    next.clear();
                    next.add(i);
                  }
                  setSelection(next);
                  const origin = new Map<number, ScoreKeyframe>();
                  kfs.forEach((k2, j) => origin.set(j, { ...k2 }));
                  dragRef.current = { kind: 'point', idx: i, startT: snapT(xInv(toLocal(e).px)), startV: yInv(toLocal(e).py), origin };
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  // Sélection d'abord, menu ensuite — même convention que
                  // les clips : membre d'une multi-sélection = le groupe
                  // est conservé (les verbes visent le groupe) ; hors
                  // sélection = le point cliqué la remplace.
                  if (!selection.has(i)) {
                    setSelection(new Set([i]));
                  }
                  setKfMenu({ x: e.clientX, y: e.clientY });
                }}
              />
            ))}
            <text x={x(end) - 60} y={H - 6} className="fill-stagespace-modulation" fontSize={9}>
              {sampleKfs(kfs, end)?.toFixed(1) ?? p.def}
            </text>
          </>
        ) : (
          <text x={W / 2 - 110} y={H / 2} className="fill-gray-500" fontSize={10}>
            click to place a keyframe — {p.id}
          </text>
        )}
        {marquee && (
          <rect
            x={Math.min(marquee.x0, marquee.x1)}
            y={Math.min(marquee.y0, marquee.y1)}
            width={Math.abs(marquee.x1 - marquee.x0)}
            height={Math.abs(marquee.y1 - marquee.y0)}
            fill={UI_HEX.osc}
            fillOpacity={0.1}
            stroke={UI_HEX.osc}
            strokeDasharray="3 3"
            strokeWidth={1}
          />
        )}
      </svg>
      {/* Sélecteur d'interp + snap — visible dès qu'une sélection vit.
          Propriété du keyframe, pas un mode : la cible est éditée, pas
          l'outil. */}
      {selection.size > 0 && kfs && (
        <div className="absolute top-0 right-0 flex gap-0.5 p-0.5 bg-gray-900/90 rounded-bl">
          {(['linear', 'step', 'smooth', 'bezier'] as const).map((m) => (
            <button
              key={m}
              onClick={() => setInterp(m)}
              className={`px-1.5 py-0.5 text-[9px] rounded ${
                selInterp === m ? 'bg-stagespace-accent text-gray-950' : 'bg-gray-800 text-gray-400 hover:text-gray-200'
              }`}
              title={`${m} interpolation — selection`}
            >
              {m === 'linear' ? 'lin' : m === 'step' ? 'step' : m === 'smooth' ? 'smth' : 'bez'}
            </button>
          ))}
        </div>
      )}
      <div className="absolute bottom-0 left-0 flex gap-0.5 p-0.5">
        <button
          onClick={() => {
            if (kfs) curveClipboard = kfs.map((k) => ({ ...k }));
          }}
          disabled={!kfs}
          className="px-1 py-0.5 text-[9px] rounded bg-gray-800/60 text-gray-500 hover:text-gray-200 disabled:opacity-40"
          title="copy entire curve — paste onto any other curve"
        >
          copy
        </button>
        <button
          onClick={() => {
            // Coller = remplace la courbe — valeurs clampées au param
            // cible (copier entre params d'échelles différentes reste sain),
            // temps clampés à la fenêtre.
            if (!curveClipboard) return;
            const next = curveClipboard.map((k) => ({
              ...k,
              t: Math.max(0, Math.min(end, k.t)),
              v: Math.max(p.min, Math.min(p.max, k.v)),
            }));
            onCurve(next.length ? next : undefined);
          }}
          disabled={!curveClipboard}
          className="px-1 py-0.5 text-[9px] rounded bg-gray-800/60 text-gray-500 hover:text-gray-200 disabled:opacity-40"
          title="paste — replaces the curve (values clamped to parameter)"
        >
          paste
        </button>
        {undoTarget && (
          <UndoButton target={undoTarget} />
        )}
        {undoTarget?.kind === 'lane' && (
          <EndModeButton target={undoTarget} />
        )}
      </div>
      <button
        onClick={() => setSnapOn(!snapOn)}
        className={`absolute bottom-0 right-0 px-1 py-0.5 text-[9px] rounded-tl ${
          snapOn ? 'bg-gray-700 text-gray-200' : 'bg-gray-800/60 text-gray-500'
        }`}
        title={`snap grid ${SNAP_MS}ms ${snapOn ? 'on' : 'off'}`}
      >
        snap
      </button>
      {kfMenu && (
        <ContextMenu
          x={kfMenu.x}
          y={kfMenu.y}
          header={selection.size > 1 ? `${selection.size} keyframes` : `keyframe @${Math.round(kfs?.[[...selection][0]]?.t ?? 0)}ms`}
          items={kfMenuItems()}
          onClose={() => setKfMenu(null)}
        />
      )}
    </div>
  );
};


/// Bouton undo d'une courbe — pile centrale du store, profondeur lue en
/// direct. La pile est module-level (pas de re-render sur push) : la
/// profondeur se relit au clic, pas en continu — le bouton est toujours
/// actif, l'undo vide est un no-op.
const UndoButton: React.FC<{ target: CurveTarget }> = ({ target }) => (
  <button
    onClick={() => {
      const st = useScoreStore.getState();
      if (st.curveUndoDepth(target) > 0) st.curveUndo(target);
    }}
    className="px-1 py-0.5 text-[9px] rounded bg-gray-800/60 text-gray-500 hover:text-gray-200"
    title="undo last edit to this curve"
  >
    undo
  </button>
);


/// Toggle hold/release d'une courbe de lane — end-mode backend (S-END) :
/// hold = la valeur finale est réécrite à chaque tick à vie (la courbe
/// pilote le paramètre pour toujours, écrasant la reprise opérateur) ;
/// release = passé le dernier keyframe la courbe se tait, le paramètre
/// est relâché — la dernière valeur persiste jusqu'à réécriture.
const EndModeButton: React.FC<{ target: CurveTarget }> = ({ target }) => {
  const mode = useScoreStore((st) =>
    target.kind === 'lane' ? (st.curveEndModes?.[`${target.laneId}:${target.paramId}`] ?? 'hold') : 'hold',
  );
  if (target.kind !== 'lane') return null;
  return (
    <button
      onClick={() =>
        useScoreStore.getState().setCurveEndMode(target.laneId, target.paramId, mode === 'release' ? 'hold' : 'release')
      }
      className={`px-1 py-0.5 text-[9px] rounded ${
        mode === 'release' ? 'bg-stagespace-accent text-gray-950' : 'bg-gray-800/60 text-gray-500 hover:text-gray-200'
      }`}
      title={mode === 'release'
        ? 'release — curve releases the parameter after its last point (click for hold)'
        : 'hold — curve drives the parameter forever (click for release)'}
    >
      {mode === 'release' ? 'rel' : 'hold'}
    </button>
  );
};
