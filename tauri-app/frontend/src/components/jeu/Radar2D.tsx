/// Radar 2D top-down (plan X/Y) — positions MERGÉES live colorées par
/// source-de-contrôle (fallback emittedPositions = réellement envoyées),
/// auto-fit amorti sur les bounds réels. Drag un objet = grab & throw :
/// la vélocité du flick (~200ms) devient la vélocité du lancer.
/// Partagé par la surface Jeu et la fenêtre ?view=run.
import React from 'react';
import { useGraphStore } from '../../store/useGraphStore';
import { usePoseStore } from '../../store/usePoseStore';
import { poseGhostEntries } from '../../utils/poseGhosts';
import { doThrow, doClearPosition } from '../../utils/liveActions';
import ContextMenu from '../ui/ContextMenu';
import { ViewToggles } from '../viewer3d/ViewToggles';
import { buildViewMenuItems } from '../../utils/viewMenuItems';
import { buildObjectMenuItems } from '../../utils/objectMenuItems';
import { sourceHex, SOURCE_LABEL, SOURCE_HEX } from '../../utils/sourceColors';
import { VIZ, UI_HEX } from '../../utils/uiColors';
import { ObjectInspectBar } from '../viewer3d/ObjectInspectBar';
import { defaultCirclePositions } from '../../store/slices/holProjectSlice';
import type { Zone } from '../../store/slices/spatialFxSlice';

/// Vue radar — même vocabulaire que le 3D (top/front/side).
/// top   : plan X/Y   — +y vers le bas d'écran (FRONT = -y, en haut).
/// front : élévation X/Z — +z vers le haut (ySign -1).
/// side  : profil Y/Z — +y vers la droite, +z vers le haut.
export type RadarView = 'top' | 'front' | 'side';
/// Axes de projection — xSign/ySign appliqués aux coords monde. Le radar
/// épouse l'orientation du viewer 3D (`viewerTopOrientation`, settings) :
/// 'upstage-up' = +Y en haut d'écran (avec −X à droite — les vues top
/// physique-cohérentes n'ont que deux orientations possibles, rotations
/// 180° l'une de l'autre) ; 'downstage-up' = l'inverse. front invariant.
const viewAxes = (up: boolean): Record<RadarView, { a: number; b: number; xSign: number; ySign: number; label: string }> => ({
  top:   { a: 0, b: 1, xSign: up ? -1 : 1, ySign: up ? -1 : 1, label: 'FRONT' },
  front: { a: 0, b: 2, xSign: 1,           ySign: -1,          label: 'UP' },
  side:  { a: 1, b: 2, xSign: up ? -1 : 1, ySign: -1,          label: 'UP' },
});

/// Empreinte d'une zone dans le plan projeté (axes a,b) — bounds utilisés
/// par l'auto-fit du radar (une zone lointaine ne doit pas clipper).
function zoneBounds(z: Zone, a: number, b: number): number[] {
  if (z.shape.shape === 'sphere') {
    const r = z.shape.radius + z.falloff;
    return [Math.abs(z.shape.center[a]) + r, Math.abs(z.shape.center[b]) + r];
  }
  const f = z.falloff;
  return [
    Math.max(Math.abs(z.shape.min[a]), Math.abs(z.shape.max[a])) + f,
    Math.max(Math.abs(z.shape.min[b]), Math.abs(z.shape.max[b])) + f,
  ];
}

export const Radar2D: React.FC<{ view: RadarView }> = ({ view: radarView }) => {
  const emittedPositions = useGraphStore((s) => s.emittedPositions);
  const objectStates = useGraphStore((s) => s.objectStates);
  const manualOscIds = useGraphStore((s) => s.manualOscIds);
  // Fantômes au repos (Settings) — objets jamais animés rendus en
  // pointillé à leur origine (track_position), sinon invisibles.
  const trackPositions = useGraphStore((s) => s.trackPositions);
  const restGhosts = useGraphStore((s) => s.viewerRestGhosts);
  // Fantômes de pose (P6) — cibles de la pose sélectionnée dans le
  // panel, en pointillé teal target (warning si la track n'est plus patchée).
  // Même pref « fantômes » que les origines — étendue aux poses.
  const selectedPoseName = usePoseStore((s) => s.selectedPoseName);
  const poses = usePoseStore((s) => s.poses);
  const selectedPose = poses.find((p) => p.name === selectedPoseName) ?? null;
  const poseGhosts = restGhosts && selectedPose ? poseGhostEntries(selectedPose, manualOscIds) : [];
  // Trail des derniers échantillons du geste — la vélocité de lancer se
  // calcule sur la fenêtre ~200ms (flick), pas sur le déplacement total :
  // tenir l'objet avant de relâcher ne doit pas tuer la vélocité.
  const throwDrag = React.useRef<{
    id: number;
    x: number;
    y: number;
    t: number;
    trail: { x: number; y: number; t: number }[];
  } | null>(null);

  // Positions LIVE : l'event backend 'global-positions' remplit
  // movementPositions['global'] à 60fps. emittedPositions n'est qu'un
  // fallback — elle n'est refreshée qu'à 1.5Hz par pollLive (vue de
  // confiance, pas du temps réel). Intervalle ~25fps plutôt qu'un
  // abonnement React : même raisonnement que le render loop 3D.
  const [livePositions, setLivePositions] = React.useState<Record<number, [number, number, number]>>({});
  React.useEffect(() => {
    const t = setInterval(() => {
      const g = useGraphStore.getState().movementPositions?.['global'];
      if (!g?.length) {
        // Flux arrêté (stop-all / panic) — ne pas figer le radar sur le
        // dernier frame : vider → fallback emittedPositions (état réel).
        setLivePositions((prev) => (Object.keys(prev).length ? {} : prev));
        return;
      }
      const m: Record<number, [number, number, number]> = {};
      for (const p of g) m[p.index] = [p.x, p.y, p.z];
      setLivePositions(m);
    }, 40);
    return () => clearInterval(t);
  }, []);
  // viewerShowIdle (menu View) — les tracks hors de tout move restent
  // visibles : positions manuelles en solide (réelles — composition de
  // pose à l'arrêt), origines/cercle par défaut en fantômes.
  const showIdle = useGraphStore((s) => s.viewerShowIdle);
  const manualPositionsStore = useGraphStore((s) => s.manualPositions);
  const basePositions = Object.keys(livePositions).length > 0 ? livePositions : emittedPositions;
  const positions = React.useMemo(() => {
    if (!showIdle) return basePositions;
    const merged: Record<number, [number, number, number]> = { ...basePositions };
    manualOscIds.forEach((_tid, i) => {
      if (!merged[i] && manualPositionsStore[i]) merged[i] = manualPositionsStore[i];
    });
    return merged;
  }, [showIdle, basePositions, manualOscIds, manualPositionsStore]);
  // Origines des objets sans position émise — fantômes au repos. showIdle
  // étend la chaîne au cercle par défaut pour les tracks sans trackpos :
  // TOUT le pool est visible, sinon impossible de viser une formation.
  const idleDefaults = React.useMemo(
    () => (showIdle ? defaultCirclePositions(Math.max(manualOscIds.length, 1)) : null),
    [showIdle, manualOscIds.length],
  );
  const restGhostPos: [number, [number, number, number]][] = restGhosts || showIdle
    ? manualOscIds.flatMap((tid, i): [number, [number, number, number]][] => {
        if (positions[i]) return [];
        const rp = trackPositions[tid] ?? idleDefaults?.[i];
        return rp ? [[i, rp]] : [];
      })
    : [];
  const selectedObj = useGraphStore((s) => s.selectedObjIndex);
  const manipSelection = useGraphStore((s) => s.manipSelection);
  const setSelectedObj = useGraphStore((s) => s.setSelectedObjIndex);
  // Menu clic-droit sur un objet — Release/Park/Copy/Paste position.
  const [objMenu, setObjMenu] = React.useState<{ x: number; y: number; obj: number } | null>(null);
  const [viewMenu, setViewMenu] = React.useState<{ x: number; y: number } | null>(null);
  const zones = useGraphStore((s) => s.zones);
  // Vue projetée — top/front/side, choisie via le sélecteur dans le
  // header du panneau (PerformView) — mêmes conventions que le viewer 3D,
  // orientation partagée incluse (settings généraux).
  const topOri = useGraphStore((s) => s.viewerTopOrientation);
  const { a: va, b: vb, xSign, ySign, label: axisLabel } = viewAxes(topOri === 'upstage-up')[radarView];

  // Auto-fit : échelle sur les bounds réels PROJETÉS, AVEC hystérésis —
  // un objet lancé loin ne rescale pas la vue d'un coup : zoom-out
  // immédiat (on doit voir l'objet), zoom-in amorti.
  const maxRef = React.useRef(5);
  const targetR = Math.max(
    5,
    ...Object.values(positions).flatMap((p) => [Math.abs(p[va]), Math.abs(p[vb])]),
    // Les fantômes au repos comptent dans le fit — ils font partie du
    // champ spatial (les origines où panic les renvoie).
    ...restGhostPos.flatMap(([, p]) => [Math.abs(p[va]), Math.abs(p[vb])]),
    // Les fantômes de pose aussi — une cible lointaine ne doit pas clipper.
    ...poseGhosts.flatMap((g) => [Math.abs(g.position[va]), Math.abs(g.position[vb])]),
    // Les zones incluent leur empreinte dans le fit — sinon une zone
    // lointaine clipperait hors cadre.
    ...zones.flatMap((z) => zoneBounds(z, va, vb)),
  );
  maxRef.current = targetR > maxRef.current
    ? targetR
    : maxRef.current + (targetR - maxRef.current) * 0.08;
  const maxR = maxRef.current;
  const k = 100 / maxR;
  // Projette une position monde [x,y,z] → coords écran du plan actif.
  const proj = (p: readonly number[]): [number, number] => [p[va] * k * xSign, p[vb] * k * ySign];

  // Inspect de l'objet sélectionné — délégué à ObjectInspectBar (partagé
  // avec le viewer 3D) : état source + position + release/park.
  // Position écran du drag-throw courant — la flèche montre la direction
  // et la longueur du flick pendant le geste (feedback : le lancer était
  // invisible avant).
  const [throwCursor, setThrowCursor] = React.useState<{ x: number; y: number } | null>(null);
  // Marquee (VI5) — drag à vide = sélection multiple dans la sélection
  // transverse (VI4c la rend possible hors manipulate). pending au down,
  // active au-delà du seuil ; tap sans drag = comportement menu existant.
  const marqueeRef = React.useRef<{ x0: number; y0: number; active: boolean; pending: boolean } | null>(null);
  const [marqueeRect, setMarqueeRect] = React.useState<{ x: number; y: number; w: number; h: number } | null>(null);

  return (
    <>
    <div className="relative flex-1 min-h-0">
    <svg
      viewBox="-110 -110 220 220"
      className="flex-1 min-h-0"
      preserveAspectRatio="xMidYMid meet"
      onPointerDown={(e) => {
        // Sélection par proximité : un objet en mouvement est dur à viser —
        // on prend le plus proche du clic dans un seuil de ~18 unités
        // viewBox (≈15px écran). Le ring suit l'objet par index — stable
        // quelles que soient ses positions.
        const rect = e.currentTarget.getBoundingClientRect();
        const vx = ((e.clientX - rect.left) / rect.width) * 220 - 110;
        const vy = ((e.clientY - rect.top) / rect.height) * 220 - 110;
        let best = -1;
        let bd = 18;
        for (const [id, p] of Object.entries(positions)) {
          const [px, py] = proj(p);
          const d = Math.hypot(px - vx, py - vy);
          if (d < bd) { bd = d; best = Number(id); }
        }
        if (best >= 0) {
          setSelectedObj(best);
          // VI4c — convergence : la désignation radar écrit la sélection
          // transverse, même grammaire que le 3D (clic = remplacer).
          useGraphStore.getState().setManipSelection(new Set([best]));
        }
        else if (e.button === 0) {
          // VI5 — drag à vide = marquee. Le menu de vue est différé au
          // relâchement sans drag (tap), comme le clic-à-vide du 3D.
          marqueeRef.current = { x0: vx, y0: vy, active: false, pending: true };
        }
      }}
      onPointerMove={(e) => {
        // Marquee — activation au seuil puis suivi (coords viewBox directes).
        const mq = marqueeRef.current;
        if (mq && (mq.pending || mq.active)) {
          const rect = e.currentTarget.getBoundingClientRect();
          const mvx = ((e.clientX - rect.left) / rect.width) * 220 - 110;
          const mvy = ((e.clientY - rect.top) / rect.height) * 220 - 110;
          if (mq.pending) {
            if (Math.hypot(mvx - mq.x0, mvy - mq.y0) < 4) return;
            mq.pending = false;
            mq.active = true;
          }
          setMarqueeRect({
            x: Math.min(mq.x0, mvx), y: Math.min(mq.y0, mvy),
            w: Math.abs(mvx - mq.x0), h: Math.abs(mvy - mq.y0),
          });
          return;
        }
        const drag = throwDrag.current;
        if (!drag) return;
        drag.trail.push({ x: e.clientX, y: e.clientY, t: Date.now() });
        if (drag.trail.length > 12) drag.trail.shift();
        // Position du curseur en viewBox pour la flèche de lancer.
        const rect = e.currentTarget.getBoundingClientRect();
        setThrowCursor({
          x: ((e.clientX - rect.left) / rect.width) * 220 - 110,
          y: ((e.clientY - rect.top) / rect.height) * 220 - 110,
        });
      }}
      onPointerUp={(e) => {
        // Clôture du marquee — capture des objets dans le rectangle
        // (coords viewBox, pas d'occlusion en 2D) ; tap = menu de vue.
        const mq = marqueeRef.current;
        if (mq) {
          marqueeRef.current = null;
          setMarqueeRect(null);
          const rect = e.currentTarget.getBoundingClientRect();
          const vx = ((e.clientX - rect.left) / rect.width) * 220 - 110;
          const vy = ((e.clientY - rect.top) / rect.height) * 220 - 110;
          if (mq.active) {
            const minX = Math.min(mq.x0, vx), maxX = Math.max(mq.x0, vx);
            const minY = Math.min(mq.y0, vy), maxY = Math.max(mq.y0, vy);
            const inside = new Set<number>();
            for (const [id, p] of Object.entries(positions)) {
              const [px, py] = proj(p);
              if (px >= minX && px <= maxX && py >= minY && py <= maxY) inside.add(Number(id));
            }
            const st = useGraphStore.getState();
            if (e.shiftKey) {
              const union = new Set(st.manipSelection);
              inside.forEach((i) => union.add(i));
              st.setManipSelection(union);
            } else {
              st.setManipSelection(inside);
            }
            if (inside.size === 1) st.setSelectedObjIndex([...inside][0]);
          } else {
            // Tap sans drag — comportement existant préservé.
            setViewMenu({ x: e.clientX, y: e.clientY });
          }
          return;
        }
        const drag = throwDrag.current;
        if (!drag) return;
        throwDrag.current = null;
        setThrowCursor(null);
        const rect = e.currentTarget.getBoundingClientRect();
        const totalDt = (Date.now() - drag.t) / 1000;
        const totalDx = e.clientX - drag.x;
        const totalDy = e.clientY - drag.y;
        // Tap (<6px, <0.5s) sur l'objet = SÉLECTION — avant, le <g>
        // interceptait tout pointerdown et un clic direct ne sélectionnait
        // jamais (il fallait viser à côté). Tap = select, fling = throw.
        if (Math.hypot(totalDx, totalDy) < 6 && totalDt < 0.5) {
          setSelectedObj(drag.id);
          useGraphStore.getState().setManipSelection(new Set([drag.id]));
          return;
        }
        // Vélocité = fenêtre trailing ~200ms du geste (flick), pas la
        // durée totale du press — tenir avant de lâcher ne tue pas le lancer.
        const now = Date.now();
        const recent = drag.trail.filter((s) => now - s.t < 200);
        const from = recent.length > 0 ? recent[0] : { x: drag.x, y: drag.y, t: drag.t };
        const dt = Math.max(0.05, (now - from.t) / 1000);
        const scale = 220 / rect.width / k; // px → viewBox → mètres
        // Vélocité écran → monde selon la vue : l'axe a = droite écran,
        // l'axe b = bas écran × ySign (top : +y monde vers le bas → pas
        // de négation ; front/side : +z vers le haut → négation).
        const velA = ((e.clientX - from.x) * scale * xSign) / dt;
        const velB = ((e.clientY - from.y) * scale * ySign) / dt;
        const v: [number, number, number] = [0, 0, 0];
        v[va] = velA;
        v[vb] = velB;
        if (Math.hypot(velA, velB) > 0.5) doThrow(drag.id, v[0], v[1], v[2]);
      }}
      onContextMenu={(e) => {
        // Clic-droit proximité — comme le 3D : menu sur l'objet le plus
        // proche sans viser le cercle r=4 en mouvement. Release = 1er item
        // du menu ; Ctrl+clic reste le release instantané.
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        const vx = ((e.clientX - rect.left) / rect.width) * 220 - 110;
        const vy = ((e.clientY - rect.top) / rect.height) * 220 - 110;
        let best = -1;
        let bd = 18;
        for (const [id, p] of Object.entries(positions)) {
          const [px, py] = proj(p);
          const d = Math.hypot(px - vx, py - vy);
          if (d < bd) { bd = d; best = Number(id); }
        }
        if (best >= 0) setObjMenu({ x: e.clientX, y: e.clientY, obj: best });
      }}
    >
      <circle cx="0" cy="0" r="105" fill="none" stroke={VIZ.radarGrid} strokeWidth="1" />
      <circle cx="0" cy="0" r="52" fill="none" stroke={VIZ.radarGrid} strokeWidth="0.5" />
      <line x1="0" y1="-105" x2="0" y2="105" stroke={VIZ.radarGrid} strokeWidth="0.5" />
      <line x1="-105" y1="0" x2="105" y2="0" stroke={VIZ.radarGrid} strokeWidth="0.5" />
      <text x="0" y={radarView === 'top' && topOri === 'upstage-up' ? 93 : -99} fill={VIZ.faintLabel} fontSize="8" textAnchor="middle">{axisLabel} · {maxR.toFixed(0)}m</text>
      {/* Axes projetés — la vue ne dit rien si on ne sait pas quels
          axes on regarde. */}
      {marqueeRect && (
        <rect
          x={marqueeRect.x}
          y={marqueeRect.y}
          width={marqueeRect.w}
          height={marqueeRect.h}
          fill="rgba(59,130,246,0.12)"
          stroke="var(--color-stagespace-accent,#3b82f6)"
          strokeWidth="0.8"
        />
      )}
      {marqueeRect && (
        <rect
          x={marqueeRect.x}
          y={marqueeRect.y}
          width={marqueeRect.w}
          height={marqueeRect.h}
          fill="rgba(59,130,246,0.12)"
          stroke="var(--color-stagespace-accent,#3b82f6)"
          strokeWidth="0.8"
        />
      )}
      <text x="103" y="107" fill={VIZ.faintLabel} fontSize="7" textAnchor="end">
        {'XYZ'[va]}/{'XYZ'[vb]}
      </text>
      {/* En side : repère FRONT (-y) au bord — le côté dépend de
          l'orientation partagée (gauche en downstage-up, droite sinon). */}
      {radarView === 'side' && topOri !== 'upstage-up' && (
        <text x="-103" y="107" fill={VIZ.faintLabel} fontSize="7" textAnchor="start">← FRONT</text>
      )}
      {radarView === 'side' && topOri === 'upstage-up' && (
        <text x="103" y="107" fill={VIZ.faintLabel} fontSize="7" textAnchor="end">FRONT →</text>
      )}
      {/* En front : repère LEFT/RIGHT implicite = ±x, rien à marquer. */}
      {/* Empreintes des zones — cyan, collection nommée.
          Plein = noyau (influence 1), pointillé = falloff externe.
          Les zones à effet positionnel (repel/vortex…) reçoivent un
          contour renforcé — elles DÉPLACENT les objets maintenant. */}
      {[
        ...zones.map((z) => ({ z, color: VIZ.zoneManual })),
      ].map(({ z, color }, zi) => {
        if (!z.enabled) return null;
        const strokeW = z.effect ? 1.6 : 0.7;
        const dash = z.effect ? 'none' : '3 2';
        if (z.shape.shape === 'sphere') {
          // Sphère projetée = cercle dans n'importe quelle vue ortho.
          const cx = z.shape.center[va] * k * xSign;
          const cy = z.shape.center[vb] * k * ySign;
          const r = z.shape.radius * k;
          const rf = (z.shape.radius + z.falloff) * k;
          return (
            <g key={`z${zi}`} pointerEvents="none">
              <circle cx={cx} cy={cy} r={r} fill={color} fillOpacity={0.05} stroke={color} strokeOpacity={0.5} strokeWidth={strokeW} strokeDasharray={dash} />
              {z.falloff > 0 && (
                <circle cx={cx} cy={cy} r={rf} fill="none" stroke={color} strokeOpacity={0.25} strokeWidth={0.5} strokeDasharray="3 3" />
              )}
            </g>
          );
        }
        // Box projetée : rect dans le plan (a,b) — le ySign exige un min
        // sur les deux coins écran, pas sur les coords monde.
        const x1 = z.shape.min[va] * k * xSign;
        const x2 = z.shape.max[va] * k * xSign;
        const y1 = z.shape.min[vb] * k * ySign;
        const y2 = z.shape.max[vb] * k * ySign;
        const w = Math.abs(x2 - x1);
        const h = Math.abs(y2 - y1);
        const x = Math.min(x1, x2);
        const y = Math.min(y1, y2);
        const f = z.falloff * k;
        return (
          <g key={`z${zi}`} pointerEvents="none">
            <rect x={x} y={y} width={w} height={h} fill={color} fillOpacity={0.05} stroke={color} strokeOpacity={0.5} strokeWidth={strokeW} strokeDasharray={dash} />
            {z.falloff > 0 && (
              <rect x={x - f} y={y - f} width={w + 2 * f} height={h + 2 * f} fill="none" stroke={color} strokeOpacity={0.25} strokeWidth={0.5} strokeDasharray="3 3" />
            )}
          </g>
        );
      })}
      {Object.entries(positions).map(([id, p]) => {
        const t = Number(id);
        const src = objectStates[t] ?? 'track';
        const [px, py] = proj(p);
        // Hors-cadre : jamais un point figé — flèche de bearing sur le
        // bord + distance réelle. L'auto-fit couvre normalement tous les
        // objets du set ; ceci est le filet de sécurité (position en
        // transition, objet hors fit).
        const dist = Math.hypot(px, py);
        const out = dist > 105;
        const bs = out ? 105 / dist : 1;
        const cx = out ? px * bs : px;
        const cy = out ? py * bs : py;
        const ang = Math.atan2(py, px) * 180 / Math.PI;
        // Distance réelle dans le plan projeté, en mètres.
        const distM = Math.hypot(p[va], p[vb]);
        const isManual = src === 'manual';
        const isSelected = selectedObj === t;
        // Membre de la sélection transverse (VI5/VI4c) — le marquee radar
        // capture dans manipSelection : les membres DOIVENT être visibles
        // sur cette surface (VI3 — la sélection se voit là où on la fait).
        const inManipSelection = manipSelection.has(t);
        return (
          <g
            key={id}
            style={{ cursor: 'grab' }}
            onContextMenu={(e) => {
              // Clic-droit sur l'objet = menu (Release en 1er item) —
              // le release instantané reste dispo en Ctrl+clic et via
              // l'inspect bar.
              e.preventDefault();
              e.stopPropagation();
              setObjMenu({ x: e.clientX, y: e.clientY, obj: t });
            }}
            onPointerDown={(e) => {
              if (e.ctrlKey) {
                // Ctrl+clic = relâcher l'objet tenu en manuel (clic-droit
                // = menu natif webview ; Alt+clic = move-fenêtre du WM).
                e.stopPropagation();
                doClearPosition(t);
                return;
              }
              throwDrag.current = { id: t, x: e.clientX, y: e.clientY, t: Date.now(), trail: [] };
              e.stopPropagation();
            }}
          >
            {isSelected && (
              <circle cx={cx} cy={cy} r={8} fill="none" stroke={VIZ.selRing} strokeWidth="1.5" opacity="0.9" />
            )}
            {inManipSelection && !isSelected && (
              <circle cx={cx} cy={cy} r={7} fill="none" stroke={VIZ.selRing} strokeWidth="0.8" opacity="0.6" />
            )}
            {out ? (
              <>
                {/* Chevron de bearing — pointe vers l'extérieur (angle
                    du vecteur projeté). */}
                <g transform={`translate(${cx},${cy}) rotate(${ang})`}>
                  <path d="M -4,-4 L 5,0 L -4,4 z" fill={sourceHex(src)} />
                </g>
                <text
                  x={cx * 0.93} y={cy * 0.93}
                  fill={sourceHex(src)} fontSize="7" textAnchor="middle" fontWeight="bold"
                >
                  {distM.toFixed(1)}m
                </text>
              </>
            ) : (
              <circle
                cx={cx}
                cy={cy}
                r="4"
                fill={src === 'freeze' ? 'none' : sourceHex(src)}
                stroke={src === 'freeze' ? sourceHex(src) : 'none'}
                strokeWidth={src === 'freeze' ? 1.5 : 0}
              >
                <title>#{manualOscIds[t] ?? t + 1} · {SOURCE_LABEL[src] ?? src}</title>
              </circle>
            )}
            {isManual && (
              <text
                x={cx + 8}
                y={cy - 6}
                fill={UI_HEX.warning}
                fontSize="11"
                fontWeight="bold"
                style={{ cursor: 'pointer' }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  doClearPosition(t);
                }}
              >
                ×
              </text>
            )}
            <text x={cx} y={cy - 7} fill={VIZ.dimLabel} fontSize="7" textAnchor="middle">
              {/* track_id (même numérotation que les pads et la 3D) — pas obj_index */}
              {manualOscIds[t] ?? t + 1}
            </text>
          </g>
        );
      })}
      {/* Fantômes au repos — objets jamais animés (aucune position
          émise) rendus à leur origine en pointillé. pointerEvents=none :
          ce sont des repères, pas des cibles de geste. */}
      {restGhostPos.map(([i, p]) => {
        const [cx, cy] = proj(p);
        return (
          <g key={`ghost${i}`} pointerEvents="none" opacity={0.45}>
            <circle cx={cx} cy={cy} r="4" fill="none" stroke={VIZ.restGhost} strokeWidth="0.8" strokeDasharray="2 2" />
            <text x={cx} y={cy - 7} fill={VIZ.restGhost} fontSize="7" textAnchor="middle">
              {manualOscIds[i] ?? i + 1}
            </text>
          </g>
        );
      })}
      {/* Fantômes de pose — cibles de la pose sélectionnée. Teal target
          patché (vocabulaire destination) / warning non patché (serait
          skippée au recall), label pose#track pour identifier la
          formation sans le panel. */}
      {poseGhosts.map((g) => {
        const [cx, cy] = proj(g.position);
        const color = g.patched ? VIZ.target : VIZ.targetInvalid;
        return (
          <g key={`poseghost${g.trackId}`} pointerEvents="none" opacity={0.8}>
            <circle cx={cx} cy={cy} r="6" fill="none" stroke={color} strokeWidth="1" strokeDasharray="3 2.5" />
            <text x={cx} y={cy - 9} fill={color} fontSize="7" textAnchor="middle">
              {selectedPose?.name} #{g.trackId}
            </text>
          </g>
        );
      })}
      {/* Flèche du lancer en cours — direction + longueur du flick.
          Le geste était invisible : impossible de viser le lancer.
          Teal target : une prédiction de destination (doctrine viz). */}
      {throwCursor && throwDrag.current && positions[throwDrag.current.id] && (() => {
        const [x1, y1] = proj(positions[throwDrag.current!.id]);
        return (
          <line
            x1={x1} y1={y1} x2={throwCursor.x} y2={throwCursor.y}
            stroke={VIZ.target} strokeWidth="1.5" strokeOpacity="0.8"
            markerEnd="url(#throwArrow)" pointerEvents="none"
          />
        );
      })()}
      <defs>
        <marker id="throwArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill={VIZ.target} fillOpacity="0.8" />
        </marker>
      </defs>
    </svg>
    {/* A3.1 — toggles visibilité en overlay (coin haut-droit), même
        composant que la toolbar 3D — un seul geste à apprendre. */}
    <div className="absolute top-1 right-1 flex gap-0.5 z-overlay">
      <ViewToggles compact />
    </div>
    </div>
    {/* Menu clic-droit objet — Release/Park/Copy/Paste position */}
    {objMenu && (
      <ContextMenu
        x={objMenu.x}
        y={objMenu.y}
        header={`Object ${objMenu.obj + 1}`}
        onClose={() => setObjMenu(null)}
        items={buildObjectMenuItems(
          objMenu.obj,
          objectStates[objMenu.obj] ?? 'track',
          emittedPositions[objMenu.obj],
        )}
      />
    )}
    {viewMenu && (
      <ContextMenu
        x={viewMenu.x}
        y={viewMenu.y}
        header="View"
        onClose={() => setViewMenu(null)}
        items={buildViewMenuItems()}
      />
    )}
    {/* Inspect de l'objet sélectionné — composant partagé avec le 3D */}
    <ObjectInspectBar positions={positions} />
    {/* Légende des couleurs source-de-contrôle — les points colorés
        n'avaient aucune clé de lecture. */}
    <div className="flex flex-wrap gap-x-2 gap-y-0.5 px-1 mt-0.5 flex-shrink-0">
      {(['move', 'manual', 'hold', 'park', 'freeze', 'psn'] as const).map((src) => (
        <span key={src} className="flex items-center gap-0.5 text-[9px] text-gray-500">
          {/* Freeze = stase pink comme park (doctrine) mais HOLLOW —
              sinon les deux entrées de légende sont indiscernables (U6). */}
          <span
            className="w-1.5 h-1.5 rounded-full"
            style={
              src === 'freeze'
                ? { border: `1.5px solid ${SOURCE_HEX[src]}`, backgroundColor: 'transparent', boxSizing: 'border-box' }
                : { backgroundColor: SOURCE_HEX[src] }
            }
          />
          {src}
        </span>
      ))}
    </div>
    </>
  );
};

export default Radar2D;
