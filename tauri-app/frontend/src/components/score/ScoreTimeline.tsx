/// Moitié basse du score — en-têtes de lanes (colonne fixe) +
/// zone timeline scrollable (ruler, lanes globales, lanes objets,
/// clips, curseur). Le scrollTop des en-têtes est synchronisé avec
/// la timeline (mêmes hauteurs de rangées).
import React, { useEffect, useRef, useState } from 'react';
import { SCORE_DRAG_MIME, biblioDragRef } from '../../utils/scoreDopesheet';
import {
  useScoreStore,
  GLOBALFX_LANE, MODULATION_LANE, CONDUCTOR_LANE, OSC_LANE, SPATIALFX_LANE, GLOBAL_LANES, clipLaneIds,
  type ScoreClipDoc, type ScoreKeyframe, type ScoreLaneMode, type ScoreMarker,
} from '../../store/useScoreStore';
import { NumField } from '../ui/NumField';
import { CLIP_COLORS, estimateInstantTextWidth, fmtMs, layoutInstants, rulerTicks, snapTo, type InstantLayoutEntry, followScrollTarget } from './scoreUtils';
import { effectiveTrackIds } from '../../utils/scoreResolve';
import { writeThroughOpenClipIds } from '../../utils/writeThroughTake';
import { ScoreClipBlock, type ClipDragMode } from './ScoreClipBlock';
import { marqueeClipIds } from './scoreMarquee';

export interface ScoreLane {
  id: string;
  trackId: number;
  ghost: boolean;
}
export interface ScoreLaneLayout {
  height: number;
  rowOf: Map<string, number>;
}

/// Cible d'un clic droit — le menu contextuel se construit dessus.
/// `clip` porte la lane où le rendu a été cliqué (déliage par piste) ;
/// `empty` = corps de lane vide (ajout de clip à cet instant) ;
/// `ruler` = bornes de loop + marqueur à poser ; `marker` = repère
/// existant (renommer/supprimer) ; `lane` = en-tête (mute/mode).
export type ScoreMenuTarget =
  | { kind: 'clip'; clipId: string; laneId: string; trackId?: number }
  | { kind: 'lane'; laneId: string; trackId?: number }
  | { kind: 'empty'; laneId: string; ms: number; trackId?: number }
  | { kind: 'ruler'; ms: number }
  | { kind: 'marker'; markerId: string };

export const ScoreTimeline: React.FC<{
  /// Part de la hauteur restante allouée à la zone timeline (0–1).
  grow: number;
  durationMs: number;
  displayCursor: number;
  /// Playheads des curseurs additionnels (S4) — superposés en lecture
  /// seule, couleur osc cyan (distincte du maître accent-blue).
  cursorHeads?: { id: string; ms: number }[];
  playing: boolean;
  laneH: number;
  rowH: number;
  ms2px: (ms: number) => number;
  px2ms: (px: number) => number;
  /// Zoom horizontal courant + setter — le contrôle vit dans la case
  /// coin de la colonne des noms de lanes, au niveau de la règle qu'il
  /// pilote (pattern NLE — Edius/Premiere : le zoom de la timeline est
  /// contextuel à la timeline, pas relégué dans la barre de transport).
  pxPerSec: number;
  onZoomPx: (pxPerSec: number) => void;
  loopStartMs?: number;
  loopEndMs?: number;
  seekScore: (ms: number) => void;
  /// Bornes de loop draggées sur la règle.
  onSetLoop: (startMs: number | undefined, endMs: number | undefined) => void;
  /// Marqueurs de règle — affichés, déplaçables au drag.
  markers: ScoreMarker[];
  onMoveMarker: (id: string, ms: number) => void;
  /// Pas de snap magnétique (ms) — 0 = libre.
  snapMs: number;
  /// Le playhead reste visible pendant la lecture (auto-scroll).
  follow: boolean;
  lanes: ScoreLane[];
  laneLayout: Map<string, ScoreLaneLayout>;
  laneModeOf: (laneId: string) => ScoreLaneMode;
  laneMutedOf: (laneId: string) => boolean;
  clips: ScoreClipDoc[];
  globalFxCurves?: Record<string, ScoreKeyframe[]>;
  modulationCurves?: Record<string, ScoreKeyframe[]>;
  /// Courbes de la lane spatialfx (ksmooth, zone:*, mod:*).
  spatialFxCurves?: Record<string, ScoreKeyframe[]>;
  /// Automations OSC — `adresse → sous-piste` ; normalisées en
  /// `adresse → keyframes` à la volée pour l'aperçu-points (même
  /// rendu que les autres lanes).
  oscCurves?: Record<string, { keyframes: ScoreKeyframe[] }>;
  /// Courbes depth/canaux des lanes objet (laneId → param → kfs).
  objectCurves?: Record<string, Record<string, ScoreKeyframe[]>>;
  selGlobal: string | null;
  selected: string | null;
  onSelectLane: (laneId: string) => void;
  onClearSelection: () => void;
  onOpenPicker: (laneId: string, x: number, y: number, startMs?: number) => void;
  onToggleLaneMute: (laneId: string) => void;
  onSetLaneMode: (laneId: string, mode: ScoreLaneMode) => void;
  clipOrphan: (c: ScoreClipDoc) => boolean;
  effFades: (c: ScoreClipDoc) => { inMs: number; outMs: number };
  /// Offset (ms) où le move meurt de sa mort naturelle dans la
  /// fenêtre du clip — undefined pour les boucles internes
  /// (loop sans repeat) et les non-slot.
  moveEndOf: (c: ScoreClipDoc) => number | undefined;
  clipLabel: (c: ScoreClipDoc) => string;
  onClipPointerDown: (e: React.PointerEvent, clip: ScoreClipDoc, mode: ClipDragMode, origMs?: number) => void;
  /// Clips en cours de drag — exclus du layout des ponctuels
  /// (lane figée pendant le geste), rendus en rangée fixe.
  draggedClipIds?: string[];
  onClipPointerMove: (e: React.PointerEvent, clip: ScoreClipDoc) => void;
  onClipPointerUp: (e: React.PointerEvent) => void;
  onContextMenu: (target: ScoreMenuTarget, x: number, y: number) => void;
  /// Drop d'un item de bibliothèque sur une lane (payload
  /// SCORE_DRAG_MIME) — la validation lane↔ref est côté parent.
  onLaneDrop?: (laneId: string, ms: number, payload: string) => void;
  /// Ref du conteneur scrollable — fournie par le parent (UX-009 : le
  /// zoom ancré ajuste scrollLeft depuis ScoreView).
  scrollRef?: React.RefObject<HTMLDivElement | null>;
}> = ({
  grow, durationMs, displayCursor, cursorHeads, playing, laneH, rowH,
  ms2px, px2ms, pxPerSec, onZoomPx, loopStartMs, loopEndMs, seekScore,
  onSetLoop, markers, onMoveMarker, snapMs, follow, scrollRef,
  lanes, laneLayout, laneModeOf, laneMutedOf,
  clips, globalFxCurves, modulationCurves, spatialFxCurves, objectCurves, oscCurves,
  selGlobal, selected, onSelectLane, onClearSelection, onOpenPicker,
  onToggleLaneMute, onSetLaneMode,
  clipOrphan, effFades, moveEndOf, clipLabel,
  onClipPointerDown, onClipPointerMove, onClipPointerUp, onContextMenu, draggedClipIds,
  onLaneDrop,
}) => {
  const selClipIds = useScoreStore((st) => st.selClipIds);
  /// Sélection visuelle — primary (paneau params) OU membre de la multi.
  const isSel = (id: string) => selected === id || selClipIds.includes(id);

  /// UX-002 — sélection au lasso (marquee). pointerdown sur le FOND d'une
  /// rangée de lane (pas un clip, pas la règle) arme le geste ; au-delà
  /// de 5 px le rectangle s'affiche ; au relâchement les clips dont la
  /// fenêtre temps ET la lane croisent le rectangle entrent en sélection
  /// (shift = ajout). Les coordonnées vivent en espace CLIENT — le div de
  /// rendu est `fixed`, la conversion ms ne se fait qu'au dénouement.
  const [marqueeRect, setMarqueeRect] = useState<{ l: number; t: number; w: number; h: number } | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const onMarqueePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    // Uniquement le fond d'une rangée — les clips/marqueurs ont leurs
    // propres gestes et ne portent pas data-lane-row sur eux-mêmes.
    if (!target.hasAttribute('data-lane-row')) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const additive = e.shiftKey;
    let active = false;
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    const bounds = () => tlScrollRef.current?.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      const b = bounds();
      const cx = b ? clamp(ev.clientX, b.left, b.right) : ev.clientX;
      const cy = b ? clamp(ev.clientY, b.top, b.bottom) : ev.clientY;
      if (!active && Math.hypot(cx - startX, cy - startY) < 5) return;
      if (!active) {
        active = true;
        // Le click qui suit un vrai drag ne doit ni sélectionner la lane
        // ni vider la sélection (onClick du conteneur) — suppression au
        // capture, une seule fois.
        window.addEventListener('click', (cev) => { cev.stopPropagation(); cev.preventDefault(); }, { capture: true, once: true });
      }
      setMarqueeRect({
        l: Math.min(startX, cx),
        t: Math.min(startY, cy),
        w: Math.abs(cx - startX),
        h: Math.abs(cy - startY),
      });
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setMarqueeRect(null);
      if (!active) return;
      const content = contentRef.current;
      if (!content) return;
      const rect = content.getBoundingClientRect();
      const msOf = (clientX: number) => Math.max(0, px2ms(clientX - rect.left));
      // Lanes touchées verticalement — les rangées portent data-lane-row.
      const y1 = Math.min(startY, ev.clientY);
      const y2 = Math.max(startY, ev.clientY);
      const laneSet = new Set<string>();
      content.querySelectorAll<HTMLElement>('[data-lane-row]').forEach((row) => {
        const r = row.getBoundingClientRect();
        if (r.bottom >= y1 && r.top <= y2) laneSet.add(row.dataset.laneRow ?? '');
      });
      laneSet.delete('');
      const objLaneIds = lanes.map((ln) => ln.id);
      const ids = marqueeClipIds(clips, [msOf(startX), msOf(ev.clientX)], laneSet, objLaneIds);
      useScoreStore.getState().setClipSelection(ids, additive);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  /// UX-003 — double-clic sur le fond d'une lane = créer un clip à
  /// cet instant (réflexe DAW). Même chemin que le clic-droit guidé :
  /// le picker s'ouvre positionné au ms cliqué. La garde « fond de
  /// rangée » épouse celle du marquee — double-cliquer un clip garde
  /// son comportement propre.
  const onLaneDoubleClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (!target.hasAttribute('data-lane-row')) return;
    const laneId = target.getAttribute('data-lane-row');
    if (!laneId) return;
    const rect = target.getBoundingClientRect();
    const ms = Math.max(0, px2ms(e.clientX - rect.left));
    onOpenPicker(laneId, e.clientX, e.clientY, ms);
  };

  /// En-têtes de lanes — scrollTop synchronisé avec la timeline
  /// (les rangées ont les mêmes hauteurs : ruler 24 + 2×24
  /// lanes globales + hauteur de lane). overflow-y: hidden mais
  /// scrollable par code.
  const laneHeadRef = useRef<HTMLDivElement>(null);
  /// Conteneur scrollable de la timeline — le scroll horizontal pilote
  /// le follow du playhead en lecture. Ref externe si le parent la
  /// fournit (zoom ancré UX-009), interne sinon.
  const internalScrollRef = useRef<HTMLDivElement>(null);
  const tlScrollRef = (scrollRef ?? internalScrollRef) as React.RefObject<HTMLDivElement>;
  /// Drag en cours sur la règle — scrub du playhead (fonctionne en
  /// lecture : `score_timeline_seek` rebase live), déplacement des
  /// bornes/corps de la région de boucle, déplacement d'un marqueur.
  const rulerDrag = useRef<
    | { mode: 'scrub' }
    | { mode: 'loopEdge'; edge: 'start' | 'end' }
    | { mode: 'loopMove'; startX: number; origStart: number; origEnd: number }
    | { mode: 'marker'; id: string }
    | null
  >(null);
  /// Throttle du scrub — un seek = rebase transport backend (~33Hz
  /// suffit pour un scrub fluide sans flooder l'IPC).
  const lastScrubAt = useRef(0);
  /// La règle porte le repère px→ms — les drags capturés par ses
  /// enfants (poignées, bande, marqueurs) lisent toujours SON rect.
  const rulerRef = useRef<HTMLDivElement>(null);
  const rulerMsAt = (clientX: number) => {
    const rect = rulerRef.current?.getBoundingClientRect();
    return snapTo(Math.max(0, px2ms(rect ? clientX - rect.left : 0)), snapMs);
  };
  const scrub = (clientX: number) => {
    const now = performance.now();
    if (now - lastScrubAt.current < 30) return;
    lastScrubAt.current = now;
    seekScore(rulerMsAt(clientX));
  };
  /// Handler commun des drags de la règle — posé sur l'élément qui a
  /// capturé le pointeur (règle, bande de loop, poignée, marqueur).
  const rulerMove = (e: React.PointerEvent) => {
    const d = rulerDrag.current;
    if (!d) return;
    if (d.mode === 'scrub') { scrub(e.clientX); return; }
    if (d.mode === 'marker') { onMoveMarker(d.id, rulerMsAt(e.clientX)); return; }
    if (d.mode === 'loopEdge') {
      const ms = rulerMsAt(e.clientX);
      if (d.edge === 'start') onSetLoop(Math.min(ms, (loopEndMs ?? 0) - 50), loopEndMs);
      else onSetLoop(loopStartMs, Math.max(ms, (loopStartMs ?? 0) + 50));
      return;
    }
    // loopMove — translation de la région, longueur préservée.
    const deltaMs = px2ms(e.clientX - d.startX);
    const len = d.origEnd - d.origStart;
    const s = snapTo(Math.max(0, Math.min(d.origStart + deltaMs, durationMs - len)), snapMs);
    onSetLoop(s, s + len);
  };
  const rulerUp = () => { rulerDrag.current = null; };
  const captureDrag = (e: React.PointerEvent, d: NonNullable<typeof rulerDrag.current>) => {
    e.preventDefault();
    e.stopPropagation();
    rulerDrag.current = d;
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }
    catch { /* pointeur déjà relâché — le geste survit sans capture */ }
  };
  /// Props de drag communes (move/up) — attachées à chaque élément
  /// draggable de la règle.
  const rulerDragProps = {
    onPointerMove: rulerMove,
    onPointerUp: rulerUp,
  };

  /// Follow — le playhead reste dans le champ pendant la lecture
  /// (page-flip : ré-ancre à ~20% du bord gauche quand il sort), et la
  /// vue suit les seeks À L'ARRÊT (friction acte 14 : un curseur sauté
  /// hors du champ sans réaction de la fenêtre se vit comme « j'ai
  /// appuyé et rien ne s'est passé »). Le toggle follow est scopé
  /// lecture — la navigation explicite amène toujours le curseur dans
  /// le champ. Décision pure dans scoreUtils.followScrollTarget.
  useEffect(() => {
    const el = tlScrollRef.current;
    if (!el) return;
    const target = followScrollTarget({
      x: ms2px(displayCursor),
      scrollLeft: el.scrollLeft,
      clientWidth: el.clientWidth,
      playing,
      follow,
    });
    if (target != null) el.scrollLeft = target;
  }, [displayCursor, playing, follow, ms2px, tlScrollRef]);

  /// Graduation adaptative — majeure labellisée ~80-160px + mineures.
  const { minorMs, majorMs } = rulerTicks(ms2px(1000));
  /// Drag & drop bibliothèque → lane : ms calculé au point de drop
  /// (snap de la grille).
  const dropProps = (laneId: string) => ({
    onDragOver: (e: React.DragEvent) => {
      /// biblioDragRef est la source de vérité — sous WebView2,
      /// `dataTransfer.types` peut ne pas lister le MIME custom.
      if (biblioDragRef.payload != null || Array.from(e.dataTransfer.types).includes(SCORE_DRAG_MIME)) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    },
    onDrop: (e: React.DragEvent) => {
      const p = biblioDragRef.payload ?? e.dataTransfer.getData(SCORE_DRAG_MIME);
      biblioDragRef.payload = null;
      if (!p) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      onLaneDrop?.(laneId, Math.max(0, snapTo(px2ms(e.clientX - rect.left), snapMs)), p);
    },
  });
    /// Layouts des ponctuels par lane globale — calculés une fois pour
  /// les en-têtes ET les corps (la hauteur auto doit être cohérente
  /// entre les deux colonnes). Hauteur : 24px tant que tout tient en
  /// rangée unique, 48px dès qu'une cascade produit une rangée basse.
  const globalLaneLayouts = new Map<string, { layout: InstantLayoutEntry[]; laneH: number; laneClips: ScoreClipDoc[] }>();
  const dragSet = new Set(draggedClipIds ?? []);
  for (const laneId of GLOBAL_LANES) {
    const laneClips = clips.filter((c) => clipLaneIds(c, effectiveTrackIds(c)).includes(laneId));
    const instants = laneClips.filter((c) => c.durationMs == null);
    // Pendant un drag, les clips draggés sont HORS du layout — la lane
    // reste figée (aucun reflow des stationnaires au passage) et les
    // chips draggées sont rendues à part, rangée fixe, au-dessus.
    const statics = instants.filter((c) => !dragSet.has(c.id));
    const layout = layoutInstants(
      statics.map((c) => ({ id: c.id, x: ms2px(c.startMs), textW: estimateInstantTextWidth(clipLabel(c)) })),
    );
    const twoRows = layout.some((e) => e.row === 1) || statics.length !== instants.length;
    globalLaneLayouts.set(laneId, { layout, laneH: twoRows ? 48 : 24, laneClips });
  }

  /// Clips ouverts par la prise en cours (write-through) — rendus avec
  /// une durée VIVANTE dérivée du curseur, jamais écrite au store (aucun
  /// hot-swap spam). Lecture non réactive suffisante : ce composant se
  /// re-rend à chaque frame du curseur pendant la lecture, et la clôture
  /// de la prise mute le store. Acte 14 P1 — la prise doit se VOIR se
  /// former pendant le jeu.
  const openRecIds = writeThroughOpenClipIds();

return (
    <div className="flex overflow-hidden min-h-0" style={{ flexGrow: grow, flexBasis: 0 }}>
      <div ref={laneHeadRef} className="w-32 shrink-0 border-r border-gray-800 bg-gray-900/40 flex flex-col overflow-y-hidden">
        {/* Case coin — au niveau exact de la règle temporelle : la
            place naturelle du zoom HORIZONTAL (pattern NLE). Champ
            scrubbable Blender — drag, Shift fin, Ctrl grossier,
            molette, clic = saisie. */}
        <div
          className="h-6 shrink-0 border-b border-gray-800 flex items-center px-1.5"
          title="Horizontal zoom — scrub, wheel, or click to type (ctrl+wheel on the timeline zooms too, anchored on the mouse)"
        >
          <NumField
            value={pxPerSec}
            onChange={(v) => v !== null && onZoomPx(Math.min(400, Math.max(10, v)))}
            min={10} max={400} step={2}
            unit="px/s" decimals={0}
            hideValue
            aria-label="horizontal zoom"
          />
        </div>
        {/* En-têtes des lanes GLOBALES — globalfx (transform du merge +
            markers) et modulation (valeurs SignalOsc). Sélection =
            contexte d'édition des courbes (zone haute). */}
        {GLOBAL_LANES.map((laneId) => {
          const isGfx = laneId === GLOBALFX_LANE;
          const isCond = laneId === CONDUCTOR_LANE;
          const isSfx = laneId === SPATIALFX_LANE;
          const isOsc = laneId === OSC_LANE;
          const sel = selGlobal === laneId;
          const muted = laneMutedOf(laneId);
          return (
            <div
              key={laneId}
              className={`shrink-0 flex items-center gap-1 px-2 border-b border-gray-800 cursor-pointer ${sel ? 'bg-stagespace-accent/10 ring-1 ring-stagespace-accent' : 'hover:bg-gray-800/40'}`}
              style={{ height: globalLaneLayouts.get(laneId)?.laneH ?? 24 }}
              onClick={() => onSelectLane(laneId)}
              onContextMenu={(e) => {
                e.preventDefault();
                onContextMenu({ kind: 'lane', laneId }, e.clientX, e.clientY);
              }}
              title={isCond
                ? 'CONDUCTOR lane — barrier events: cue recall, stopAll, panic (global state transitions)'
                : isOsc
                ? 'OSC lane — arbitrary OSC messages emitted at fire time (lights, video, external consoles): the score orchestrates the show'
                : isGfx
                ? 'GLOBALFX lane — global merge transform (MacroState of the Global FX layer) + markers'
                : isSfx
                ? 'SPATIALFX lane — effects overlay: postGraph + zones + kinematic rules + curves of their scalars'
                : 'MODULATION lane — named values injected into the OSC map, read by SignalOsc nodes'}
            >
              <button
                onClick={(e) => { e.stopPropagation(); onToggleLaneMute(laneId); }}
                title={muted ? 'Lane muted — its events/curves do not play' : 'Mute lane'}
                className={`w-3 h-3 rounded-sm border ${muted ? 'bg-stagespace-warning/80 border-stagespace-warning' : 'border-gray-600'}`}
              />
              <span className={`text-[9px] font-bold tracking-wide flex-1 truncate ${muted ? 'text-gray-600 line-through' : isCond ? 'text-gray-300' : isOsc ? 'text-stagespace-osc' : isGfx ? 'text-stagespace-modulation' : isSfx ? 'text-gray-400' : 'text-stagespace-modulation'}`}>
                {isCond ? 'CONDUCTOR' : isOsc ? 'OSC' : isGfx ? 'GLOBALFX' : isSfx ? 'SPATIALFX' : 'MODULATION'}
              </span>
              {(isCond || isOsc) && (
                <button
                  onClick={(e) => { e.stopPropagation(); onOpenPicker(laneId, e.clientX, e.clientY); }}
                  title={isCond ? 'Add cue / stop / panic' : 'Add OSC-out message'}
                  className="text-gray-500 hover:text-white text-sm leading-none"
                >+</button>
              )}
            </div>
          );
        })}
        {lanes.map((lane) => {
          const muted = laneMutedOf(lane.id);
          const stacked = laneModeOf(lane.id) === 'stacked';
          const sel = selGlobal === lane.id;
          return (
            <div
              key={lane.id}
              className={`shrink-0 flex items-center gap-1 px-2 border-b border-gray-800 cursor-pointer ${sel ? 'bg-stagespace-accent/10 ring-1 ring-stagespace-accent' : 'hover:bg-gray-800/40'}`}
              style={{ height: laneLayout.get(lane.id)?.height ?? laneH }}
              onClick={() => onSelectLane(lane.id)}
              title={`Lane T${lane.trackId} — clips + depth/channel curves (click = edit curves)`}
              onContextMenu={(e) => {
                e.preventDefault();
                onContextMenu({ kind: 'lane', laneId: lane.id, trackId: lane.trackId }, e.clientX, e.clientY);
              }}
            >
              <button
                onClick={() => onToggleLaneMute(lane.id)}
                title={muted ? 'Lane muted — its objects are excluded from clips' : 'Mute lane'}
                className={`w-3 h-3 rounded-sm border ${muted ? 'bg-stagespace-warning/80 border-stagespace-warning' : 'border-gray-600'}`}
              />
              <button
                onClick={() => onSetLaneMode(lane.id, stacked ? 'exclusive' : 'stacked')}
                title={stacked
                  ? 'Stacked — simultaneous clips compose (overlapping moves)'
                  : 'Exclusive — one clip at a time (last-wins, console semantics)'}
                className={`text-[8px] font-mono px-0.5 rounded border ${stacked ? 'border-stagespace-accent text-stagespace-accent' : 'border-gray-700 text-gray-600 hover:text-gray-400'}`}
              >
                {stacked ? 'STK' : 'EXC'}
              </button>
              <span
                className={`text-[10px] font-bold flex-1 truncate ${muted ? 'text-gray-600 line-through' : lane.ghost ? 'text-stagespace-derived' : 'text-gray-300'}`}
                title={lane.ghost ? `Object ${lane.trackId} not patched — clips covering it are silent here` : `track_id ${lane.trackId}`}
              >
                T{lane.trackId}{lane.ghost ? ' ⚠' : ''}
              </span>
            </div>
          );
        })}
        <div className="flex-1" />
      </div>

      {/* Zone timeline — son scroll vertical pilote les en-têtes ;
          tlScrollRef sert le follow du playhead en lecture. */}
      <div
        ref={tlScrollRef}
        className="flex-1 overflow-auto"
        onScroll={(e) => {
          if (laneHeadRef.current) laneHeadRef.current.scrollTop = e.currentTarget.scrollTop;
        }}
        onClick={onClearSelection}
      >
        <div ref={contentRef} className="relative" style={{ width: ms2px(durationMs) + 200, minHeight: '100%' }} onPointerDown={onMarqueePointerDown} onDoubleClick={onLaneDoubleClick}>
          {/* Ruler — sticky en haut (reste visible au scroll down),
              fond opaque pour ne pas laisser passer les clips.
              Drag = scrub du playhead (marche en lecture : seek =
              rebase live backend). Poignées de la bande loop = bornes,
              corps = translation. Marqueurs = drag pour déplacer. */}
          <div
            ref={rulerRef}
            className="sticky top-0 z-20 h-6 border-b border-gray-800 relative cursor-ew-resize bg-gray-900"
            onPointerDown={(e) => {
              e.stopPropagation();
              captureDrag(e, { mode: 'scrub' });
              scrub(e.clientX);
            }}
            {...rulerDragProps}
            onContextMenu={(e) => {
              e.preventDefault();
              const rect = e.currentTarget.getBoundingClientRect();
              onContextMenu({ kind: 'ruler', ms: Math.max(0, px2ms(e.clientX - rect.left)) }, e.clientX, e.clientY);
            }}
          >
            {/* Graduations mineures — fines, sans label */}
            {Array.from({ length: Math.ceil(durationMs / minorMs) + 1 }, (_, i) => i * minorMs)
              .filter((ms) => ms % majorMs !== 0)
              .map((ms) => (
                <div key={ms} className="absolute bottom-0 h-1.5 border-l border-gray-800" style={{ left: ms2px(ms) }} />
              ))}
            {/* Graduations majeures — label mm:ss */}
            {Array.from({ length: Math.ceil(durationMs / majorMs) + 1 }, (_, i) => i * majorMs).map((ms) => (
              <div key={ms} className="absolute top-0 bottom-0 border-l border-gray-700 pl-1 text-[9px] text-gray-500" style={{ left: ms2px(ms) }}>
                {fmtMs(ms).slice(0, 5)}
              </div>
            ))}
            {/* Region de boucle — corps translatable + poignées de
                bornes (drag horizontal, snap de la grille) */}
            {loopStartMs != null && loopEndMs != null && (
              <div
                className="absolute top-0 bottom-0 bg-stagespace-target/15 cursor-grab"
                style={{ left: ms2px(loopStartMs), width: ms2px(loopEndMs - loopStartMs) }}
                title="Loop region — drag to move, handles to adjust"
                onPointerDown={(e) => captureDrag(e, { mode: 'loopMove', startX: e.clientX, origStart: loopStartMs, origEnd: loopEndMs })}
                {...rulerDragProps}
              >
                {(['start', 'end'] as const).map((edge) => (
                  <div
                    key={edge}
                    className={`absolute top-0 bottom-0 w-2 cursor-ew-resize ${edge === 'start' ? 'left-0' : 'right-0'} bg-stagespace-target/40 hover:bg-stagespace-target/80`}
                    title={edge === 'start' ? 'Loop start' : 'Loop end'}
                    onPointerDown={(e) => captureDrag(e, { mode: 'loopEdge', edge })}
                    {...rulerDragProps}
                  />
                ))}
              </div>
            )}
            {/* Marqueurs — repères nommés ; drag = déplacer, clic droit
                = renommer/supprimer */}
            {markers.map((m) => (
              <div
                key={m.id}
                className="absolute top-0 bottom-0 cursor-grab group"
                style={{ left: ms2px(m.ms) }}
                title={`${m.name} — ${fmtMs(m.ms)} (drag = move)`}
                onPointerDown={(e) => captureDrag(e, { mode: 'marker', id: m.id })}
                {...rulerDragProps}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onContextMenu({ kind: 'marker', markerId: m.id }, e.clientX, e.clientY);
                }}
              >
                <div className="w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-t-[7px] border-t-stagespace-accent group-hover:border-t-stagespace-info" />
                <span className="text-[8px] text-stagespace-accent/80 group-hover:text-stagespace-info whitespace-nowrap pl-0.5">{m.name}</span>
              </div>
            ))}
          </div>
          {/* Bornes de loop pleine hauteur (très faible) */}
          {loopStartMs != null && loopEndMs != null && (
            <>
              <div className="absolute top-0 bottom-0 w-px bg-stagespace-target/30 pointer-events-none" style={{ left: ms2px(loopStartMs) }} />
              <div className="absolute top-0 bottom-0 w-px bg-stagespace-target/30 pointer-events-none" style={{ left: ms2px(loopEndMs) }} />
            </>
          )}
          {/* Rangées des lanes GLOBALES — globalfx : markers +
              points de ses courbes ; modulation : points de ses
              courbes nommées (aperçu — l'édition est en zone haute). */}
          {GLOBAL_LANES.map((laneId) => {
            const isGfx = laneId === GLOBALFX_LANE;
            const isSfx = laneId === SPATIALFX_LANE;
            const laneCurves =
              laneId === MODULATION_LANE
                ? modulationCurves
                : isSfx
                  ? spatialFxCurves
                  : isGfx
                    ? globalFxCurves
                    : laneId === OSC_LANE
                      ? Object.fromEntries(
                          Object.entries(oscCurves ?? {}).map(([a, l]) => [a, l.keyframes]),
                        )
                      : undefined;
            return (
              <div
                key={laneId}
                data-lane-row={laneId}
                className={`relative border-b border-gray-800 cursor-pointer ${selGlobal === laneId ? 'bg-stagespace-accent/10' : 'hover:bg-gray-800/20'} ${laneMutedOf(laneId) ? 'opacity-40' : ''}`}
                style={{ height: globalLaneLayouts.get(laneId)?.laneH ?? 24 }}
                {...dropProps(laneId)}
                onClick={(e) => { e.stopPropagation(); onSelectLane(laneId); }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const rect = e.currentTarget.getBoundingClientRect();
                  onContextMenu({ kind: 'empty', laneId, ms: Math.max(0, px2ms(e.clientX - rect.left)) }, e.clientX, e.clientY);
                }}
              >
                {(() => {
                  const { laneClips, layout } = globalLaneLayouts.get(laneId) ?? { laneClips: [], layout: [] };
                  // Ponctuels — chips à cascade deux rangées : la rangée
                  // basse absorbe les paires proches (la lane grandit
                  // automatiquement), le repli ×N ne survit que pour les
                  // bursts 3+ qui dépassent la capacité — clic =
                  // multi-sélection, le zoom résout.
                  const instants = laneClips.filter((c) => c.durationMs == null);
                  const byId = new Map(instants.map((c) => [c.id, c]));
                  return (
                    <>
                      {layout.map((entry) => {
                        if (entry.kind === 'cluster') {
                          const members = entry.ids.map((id) => byId.get(id)!);
                          return (
                            <div
                              key={`cl-${entry.ids[0]}`}
                              className="absolute h-[18px] rounded border border-gray-300 bg-gray-300/15 text-gray-100 text-[9px] font-bold px-1 flex items-center cursor-pointer hover:border-white whitespace-nowrap select-none"
                              style={{ left: entry.x, top: entry.row === 0 ? 3 : 27 }}
                              title={`${entry.ids.length} événements — zoomez pour les séparer :\n${members.map((c) => clipLabel(c)).join('\n')}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                useScoreStore.getState().setClipSelection(entry.ids);
                              }}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                // Le cluster est un GROUPE de clips — le clic
                                // droit sélectionne les membres puis ouvre le
                                // menu clip, qui devient collectif de fait
                                // (multi-aware). Sans ça le geste fuyait vers
                                // le menu de lane vide — fausse porte.
                                useScoreStore.getState().setClipSelection(entry.ids);
                                onContextMenu({ kind: 'clip', clipId: entry.ids[0], laneId }, e.clientX, e.clientY);
                              }}
                            >
                              ×{entry.ids.length}
                            </div>
                          );
                        }
                        const c = byId.get(entry.id)!;
                        const sel = isSel(c.id);
                        return (
                          <div
                            key={c.id}
                            className={`absolute h-[18px] rounded border text-[9px] font-bold pl-[3px] pr-1 flex items-center cursor-grab whitespace-nowrap overflow-hidden bg-transparent text-gray-100 ${sel ? 'border-white' : 'border-gray-400/70'}`}
                            style={{ left: entry.x, top: entry.row === 0 ? 3 : 27, maxWidth: entry.maxW === Infinity ? undefined : Math.max(entry.maxW, 8) }}
                            title={clipLabel(c)}
                            onPointerDown={(e) => onClipPointerDown(e, c, 'move')}
                            onPointerMove={(e) => onClipPointerMove(e, c)}
                            onPointerUp={onClipPointerUp}
                            onClick={(e) => e.stopPropagation()}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              onContextMenu({ kind: 'clip', clipId: c.id, laneId }, e.clientX, e.clientY);
                            }}
                          >
                            <span className={`absolute left-0 top-0 bottom-0 border-l-[3px] rounded-l-sm ${CLIP_COLORS[c.ref.type].split(' ')[1]} pointer-events-none`} />
                            <span className="pointer-events-none pl-0.5">{clipLabel(c)}</span>
                          </div>
                        );
                      })}
                      {/* Chips draggées — rangée haute fixe (pas de
                          saut de rangée sous le curseur), au-dessus du
                          reste, jamais absorbées dans un ×N. */}
                      {instants.filter((c) => dragSet.has(c.id)).map((c) => {
                        const sel = isSel(c.id);
                        return (
                          <div
                            key={c.id}
                            className={`absolute h-[18px] z-10 rounded border text-[9px] font-bold pl-[3px] pr-1 flex items-center cursor-grabbing whitespace-nowrap overflow-hidden bg-gray-900/80 text-gray-100 ${sel ? 'border-white' : 'border-gray-400/70'}`}
                            style={{ left: ms2px(c.startMs), top: 3 }}
                            title={clipLabel(c)}
                            onPointerMove={(e) => onClipPointerMove(e, c)}
                            onPointerUp={onClipPointerUp}
                          >
                            <span className={`absolute left-0 top-0 bottom-0 border-l-[3px] rounded-l-sm ${CLIP_COLORS[c.ref.type].split(' ')[1]} pointer-events-none`} />
                            <span className="pointer-events-none pl-0.5">{clipLabel(c)}</span>
                          </div>
                        );
                      })}
                      {/* Clips à durée — langage bloc inchangé */}
                      {laneClips.filter((c) => c.durationMs != null).map((c) => (
                        <div
                          key={c.id}
                          className={`absolute h-[18px] rounded border text-[9px] font-bold px-1 flex items-center cursor-grab ${CLIP_COLORS[c.ref.type]} ${isSel(c.id) ? 'ring-2 ring-white' : ''}`}
                          style={{ left: ms2px(c.startMs), top: 3, minWidth: 14 }}
                          title={clipLabel(c)}
                          onPointerDown={(e) => onClipPointerDown(e, c, 'move')}
                          onPointerMove={(e) => onClipPointerMove(e, c)}
                          onPointerUp={onClipPointerUp}
                          onClick={(e) => e.stopPropagation()}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            onContextMenu({ kind: 'clip', clipId: c.id, laneId }, e.clientX, e.clientY);
                          }}
                        >
                          <span className="truncate pointer-events-none">{clipLabel(c)}</span>
                        </div>
                      ))}
                    </>
                  );
                })()}
                {Object.entries(laneCurves ?? {}).flatMap(([param, kfs], pi) =>
                  kfs.map((k, i) => (
                    <div
                      key={`${param}-${i}`}
                      title={`${param} @${fmtMs(k.t)} = ${k.v}`}
                      className={`absolute w-1.5 h-1.5 rounded-full 'bg-stagespace-modulation/70'`}
                      style={{ left: ms2px(k.t) - 3, top: 2 + (pi % 3) * 6 }}
                    />
                  )),
                )}
              </div>
            );
          })}
          {/* Lanes objets — un clip couvrant plusieurs objets se
              rend sur CHAQUE lane couverte (copie liée : éditer un
              exemplaire édite l'entité). */}
          {lanes.map((lane) => {
            const lay = laneLayout.get(lane.id) ?? { height: laneH, rowOf: new Map<string, number>() };
            const stacked = laneModeOf(lane.id) === 'stacked';
            return (
              <div
                key={lane.id}
                data-lane-row={lane.id}
                className="relative border-b border-gray-800"
                style={{ height: lay.height, opacity: laneMutedOf(lane.id) ? 0.4 : 1 }}
                {...dropProps(lane.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  const rect = e.currentTarget.getBoundingClientRect();
                  onContextMenu({ kind: 'empty', laneId: lane.id, trackId: lane.trackId, ms: Math.max(0, px2ms(e.clientX - rect.left)) }, e.clientX, e.clientY);
                }}
              >
                {/* Blast radius des cues (clipLaneIds → conductor ;
                    couverture effective du snapshot ; vide = toutes
                    les lanes) — marqueur d'impact, pas un clip. */}
                {clips.filter((c) => c.ref.type === 'cue' && (effectiveTrackIds(c).length === 0 || effectiveTrackIds(c).includes(lane.trackId))).map((c) => (
                  <div
                    key={`blast-${c.id}`}
                    className="absolute top-0 bottom-0 w-0.5 bg-stagespace-conduite/50 pointer-events-none"
                    style={{ left: ms2px(c.startMs) }}
                    title={`${clipLabel(c)} — hits T${lane.trackId}`}
                  />
                ))}
                {/* Appartenance aux poses (clipLaneIds → conductor ;
                    distribution de la pose cible, dérivée live) — snap =
                    instant comme le blast de cue ; goto/morph = SPAN sur
                    la fenêtre du clip : l'objet est EN TRANSIT vers la
                    pose pendant toute la rampe, l'appartenance a une
                    dimension temporelle. Marqueur d'impact, pas un clip.
                    Couleur du TYPE parent (teal — CLIP_COLORS.pose) :
                    l'œil suit le clip conductor vers les lanes touchées. */}
                {clips.filter((c) => c.ref.type === 'pose' && effectiveTrackIds(c).includes(lane.trackId)).map((c) => {
                  const isSnap = (c.ref as { mode?: string }).mode === 'snap';
                  const rampMs = ((c.ref as { duration?: number }).duration ?? 2) * 1000;
                  const spanMs = c.durationMs ?? rampMs;
                  return isSnap ? (
                    <div
                      key={`poseblast-${c.id}`}
                      className="absolute top-0 bottom-0 w-0.5 bg-stagespace-target/50 pointer-events-none"
                      style={{ left: ms2px(c.startMs) }}
                      title={`${clipLabel(c)} — snap T${lane.trackId} to pose`}
                    />
                  ) : (
                    <div
                      key={`poseblast-${c.id}`}
                      className="absolute top-1 bottom-1 rounded-sm bg-stagespace-target/15 border-l-2 border-stagespace-target/60 pointer-events-none"
                      style={{ left: ms2px(c.startMs), width: Math.max(3, ms2px(c.startMs + spanMs) - ms2px(c.startMs)) }}
                      title={`${clipLabel(c)} — T${lane.trackId} in transit to pose`}
                    />
                  );
                })}
                {/* Clips positions — marqueurs interactifs par piste
                    (instantané : set de positions manuelles). */}
                {clips.filter((c) => c.ref.type === 'positions' && effectiveTrackIds(c).includes(lane.trackId)).map((c) => (
                  <div
                    key={`pos-${c.id}`}
                    className={`absolute top-0 bottom-0 w-1 bg-stagespace-target/80 cursor-pointer hover:bg-stagespace-target ${isSel(c.id) ? 'ring-1 ring-white' : ''}`}
                    style={{ left: ms2px(c.startMs) - 2 }}
                    title={clipLabel(c)}
                    onPointerDown={(e) => onClipPointerDown(e, c, 'move')}
                    onPointerMove={(e) => onClipPointerMove(e, c)}
                    onPointerUp={onClipPointerUp}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onContextMenu({ kind: 'clip', clipId: c.id, laneId: lane.id, trackId: lane.trackId }, e.clientX, e.clientY);
                    }}
                  />
                ))}
                {clips.filter((c) => c.ref.type === 'slot' && effectiveTrackIds(c).includes(lane.trackId)).map((c) => {
                  const row = lay.rowOf.get(c.id) ?? 0;
                  const top = stacked ? 2 + row * rowH : 6;
                  const h = stacked ? rowH - 4 : lay.height - 12;
                  const orphan = clipOrphan(c);
                  // Clip ouvert par la prise — la durée vivante suit le
                  // curseur (plancher 200ms pour que le corps naisse
                  // visible). Clampé à 0 en cas de seek/wrap arrière —
                  // la physique du hard-wrap est documentée.
                  const isOpenRec = openRecIds.has(c.id);
                  const cEff = isOpenRec
                    ? { ...c, durationMs: Math.max(200, displayCursor - c.startMs) }
                    : c;
                  const fades = c.ref.type === 'slot' && !isOpenRec ? effFades(c) : null;
                  return (
                    <ScoreClipBlock
                      key={c.id}
                      clip={cEff}
                      label={clipLabel(c)}
                      orphan={orphan}
                      selected={isSel(c.id)}
                      top={top}
                      h={h}
                      ms2px={ms2px}
                      fades={fades}
                      recording={isOpenRec}
                      moveEndMs={moveEndOf(c)}
                      onPointerDown={onClipPointerDown}
                      onPointerMove={onClipPointerMove}
                      onPointerUp={onClipPointerUp}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onContextMenu({ kind: 'clip', clipId: c.id, laneId: lane.id, trackId: lane.trackId }, e.clientX, e.clientY);
                      }}
                    />
                  );
                })}
                {/* Points des courbes depth/canaux de la lane (édition
                    en zone haute quand la lane est sélectionnée). */}
                {Object.entries(objectCurves?.[lane.id] ?? {}).flatMap(([param, kfs], pi) =>
                  kfs.map((k, i) => (
                    <div
                      key={`oc-${param}-${i}`}
                      title={`${param} @${fmtMs(k.t)} = ${k.v}`}
                      className="absolute w-1.5 h-1.5 rounded-full bg-stagespace-modulation/70 pointer-events-none"
                      style={{ left: ms2px(k.t) - 3, top: 2 + (pi % 3) * 6 }}
                    />
                  )),
                )}
              </div>
            );
          })}
          {/* Curseur */}
          {(cursorHeads ?? []).map((h) => (
            <div key={h.id} className="absolute top-0 bottom-0 pointer-events-none" style={{ left: ms2px(h.ms) }}>
              <div className="absolute top-0 bottom-0 w-px bg-stagespace-osc/70" />
              <div className="sticky top-0 -ml-1 w-2 h-2 rotate-45 bg-stagespace-osc/90" title={`Cursor ${h.id}`} />
            </div>
          ))}
          <div className="absolute top-0 bottom-0 w-px bg-stagespace-accent pointer-events-none" style={{ left: ms2px(displayCursor) }} />
        </div>
      </div>
      {/* Rectangle du lasso (UX-002) — rendu en fixed, coordonnées
          client clampées au conteneur pendant le drag. */}
      {marqueeRect && (
        <div
          data-testid="score-marquee"
          className="fixed pointer-events-none z-50 border border-stagespace-accent bg-stagespace-accent/15"
          style={{ left: marqueeRect.l, top: marqueeRect.t, width: marqueeRect.w, height: marqueeRect.h }}
        />
      )}
    </div>
  );
};

