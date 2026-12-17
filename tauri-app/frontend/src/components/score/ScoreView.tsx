/// Surface SCORE (S2/S3 — docs/score-sequencer.md) — le séquenceur
/// multipiste : LES LANES SONT LES OBJETS (une par track_id patché)
/// + deux pseudo-lanes globales reprenant la taxonomie des graphes :
/// GLOBALFX (transform du merge + markers) et MODULATION (valeurs
/// SignalOsc). Un clip couvrant plusieurs objets se rend en copie
/// liée sur chaque lane.
/// Les clips référencent les entités vivantes du show ; l'exécution
/// est backend-side (spawn_move / recall_cue_inner) — la webview
/// n'est qu'une vue : curseur, édition, transport.
///
/// Orchestrateur — les sous-vues vivent dans ./ :
///   scoreParams.ts      catalogues de paramètres courbables
///   scoreUtils.ts       fmtMs / couleurs / labels
///   CurveEditor.tsx     éditeur SVG de keyframes
///   ScoreCurvePane.tsx  zone haute (params + éditeur, split réglable)
///   ScoreTransport.tsx  barre play/loop/zoom
///   ScoreTimeline.tsx   en-têtes de lanes + clips + curseur
///   ScoreClipPicker.tsx popup d'ajout de clip
///   ScoreDopesheet.tsx  vue d'ensemble éditable (aucune sélection)
///   ScoreClipParams.tsx params du clip (ex-inspector, zone haute)
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  useScoreStore, liveScoreCursorMs, GLOBALFX_LANE, MODULATION_LANE, CONDUCTOR_LANE, OSC_LANE, SPATIALFX_LANE, laneIdOf,
  type ScoreClipDoc, type ScoreLaneMode,
} from '../../store/useScoreStore';
import { useGraphStore } from '../../store/useGraphStore';
import { useRecorderStore } from '../../store/useRecorderStore';
import { doRehearsal, doScoreTransportToggle, doScoreStop, doScoreJumpEvent } from '../../utils/liveActions';
import { useCuelistStore } from '../../store/useCuelistStore';
import { buildGraphForSlot, type MoveSlot } from '../../store/slices/moveSlotsTypes';
import {
  nodeParamDefsOf, clipParamDefsOf, globalFxParamDefsOf, spatialFxParamDefsOf, MERGE_BLEND_DEFS, OBJECT_LANE_DEFS,
  type ParamDef,
} from './scoreParams';
import { clipLabel as clipLabelOf, isTextEntryTarget, fmtMs, snapTo } from './scoreUtils';
import { effectiveTrackIds } from '../../utils/scoreResolve';
import { isModalOpen } from '../../utils/modalGuard';
import { ScoreCurvePane } from './ScoreCurvePane';
import type { ParamGroup } from './ScoreParamsPanel';
import { ScoreTransport } from './ScoreTransport';
import { ScoreTimeline, type ScoreLaneLayout, type ScoreMenuTarget } from './ScoreTimeline';
import { chooseZoomAnchor, zoomScrollLeft } from './scoreZoom';
import ContextMenu, { type ContextMenuItem } from '../ui/ContextMenu';
import { clipCtxMenuEntries, ctxClipTargets } from './scoreClipMenu';
import { detachLaneFromClip, makeClipUnique } from '../../utils/scoreDetach';
import { flattenCueClip, reportFlatten } from '../../utils/scoreFlatten';
import { snapshotScoreAt } from '../../utils/scoreSnapshot';
import { validateScore, type ScoreIssue } from '../../utils/scoreValidate';
import { toast } from '../../utils/toast-helpers';
import Modal from '../ui/Modal';
import { ScoreClipPicker, type ScorePickerState } from './ScoreClipPicker';
import { ScoreToolbar } from './ScoreToolbar';
import { ScoreDopesheet } from './ScoreDopesheet';
import { ScoreClipParams } from './ScoreClipParams';
import { ScoreExplorerInfo, type ExplorerItem } from './ScoreExplorerInfo';
import { ScorePoseEditor } from './ScorePoseEditor';
import { usePoseStore } from '../../store/usePoseStore';
import { collectDopesheetRows, type DopeRow } from '../../utils/scoreDopesheet';
import { extractDuration } from '../../store/slices/moveSlotsTypes';
import type { ClipDragMode } from './ScoreClipBlock';

const ScoreView: React.FC = () => {
  const clips = useScoreStore((s) => s.clips);
  const laneStates = useScoreStore((s) => s.laneStates);
  const durationMs = useScoreStore((s) => s.durationMs);
  const playing = useScoreStore((s) => s.playing);
  const scoreRecording = useRecorderStore((s) => s.scoreRecording);
  const playPending = useScoreStore((s) => s.playPending);
  const tcChase = useScoreStore((s) => s.tcChase);
  const cursorMs = useScoreStore((s) => s.cursorMs);
  const scoreCursors = useScoreStore((s) => s.scoreCursors);
  const loopStartMs = useScoreStore((s) => s.loopStartMs);
  const loopEndMs = useScoreStore((s) => s.loopEndMs);
  const globalFxCurves = useScoreStore((s) => s.globalFxCurves);
  const modulationCurves = useScoreStore((s) => s.modulationCurves);
  const spatialFxCurves = useScoreStore((s) => s.spatialFxCurves);
  const objectCurves = useScoreStore((s) => s.objectCurves);
  const oscCurves = useScoreStore((s) => s.oscCurves);
  const pendingSlotIds = useScoreStore((s) => s.pendingSlotIds);
  const { addClip, moveClip, resizeClip, removeClip, duplicateClip, splitClip, glueClips, copyClips, pasteClips, toggleClipMulti, setDurationMs, setClipRepeat, setClipFades, setClipCurve, setClipTrackIds, setLaneCurve, setLoop, seekScore, addOscAutomation, setOscAutomationType, setOscAutomationTarget, setOscAutomationRange, removeOscAutomation, toggleLaneMute, setLaneMode, selectClip, selectGlobalLane, clearScoreSelection, retargetClip, addMarker, moveMarker, renameMarker, removeMarker, setSnapMs } =
    useScoreStore.getState();
  const markers = useScoreStore((s) => s.markers);
  const snapMs = useScoreStore((s) => s.snapMs);
  const moveSlots = useGraphStore((s) => s.moveSlots);
  const macros = useGraphStore((s) => s.macros);
  const manualOscIds = useGraphStore((s) => s.manualOscIds);
  const mergeStrategy = useGraphStore((s) => s.mergeStrategy);
  const setMergeStrategy = useGraphStore((s) => s.setMergeStrategy);
  const cues = useCuelistStore((s) => s.cues);

  const [pxPerSec, setPxPerSec] = useState(60);
  /// UX-004/UX-009 — zoom ancré. Le conteneur scrollable est partagé
  /// avec ScoreTimeline : le ctrl+molette y est écouté (pinch trackpad
  /// inclus — le navigateur le traduit en ctrl+wheel) et l'ancre y est
  /// restaurée après chaque zoom. `pendingZoomAnchor` transporte le
  /// couple (ms ancre, x écran) du déclencheur au useLayoutEffect.
  const scoreScrollRef = useRef<HTMLDivElement>(null);
  const pendingZoomAnchor = useRef<{ ms: number; viewportX: number } | null>(null);
  const applyZoomAnchored = (newPxPerSec: number, anchorMs: number, viewportX: number) => {
    pendingZoomAnchor.current = { ms: anchorMs, viewportX };
    setPxPerSec(newPxPerSec);
  };
  useLayoutEffect(() => {
    const pending = pendingZoomAnchor.current;
    const el = scoreScrollRef.current;
    if (!pending || !el) return;
    pendingZoomAnchor.current = null;
    el.scrollLeft = zoomScrollLeft(pending.ms, pending.viewportX, pxPerSec);
  }, [pxPerSec]);
  /// ctrl+molette sur la timeline — zoom centré sur la SOURIS (réflexe
  /// DAW/pincement). preventDefault exige un listener non-passif.
  useEffect(() => {
    const el = scoreScrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();
      // ctrl+shift+molette = zoom VERTICAL (hauteur des pistes) — même
      // geste que l'horizontal avec un modifieur en plus, symétrie du
      // réflexe DAW. ctrl+molette seul = horizontal ancré sur la souris.
      if (e.shiftKey) {
        const step = e.deltaY < 0 ? 8 : -8;
        setLaneH((h) => Math.min(96, Math.max(24, h + step)));
        return;
      }
      const rect = el.getBoundingClientRect();
      const viewportX = e.clientX - rect.left;
      const contentX = viewportX + el.scrollLeft;
      const anchorMs = (contentX / pxPerSec) * 1000;
      const factor = e.deltaY < 0 ? 1.25 : 1 / 1.25;
      applyZoomAnchored(Math.min(400, Math.max(10, pxPerSec * factor)), anchorMs, viewportX);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [pxPerSec]);
  /// Suivi du playhead en lecture (auto-scroll) — préférence persistée.
  const [follow, setFollow] = useState(() => localStorage.getItem('stagespace.score.follow') !== '0');
  /// Renommage inline d'un marqueur — input posé au point du menu.
  const [markerEdit, setMarkerEdit] = useState<{ id: string; x: number; y: number } | null>(null);
  // Sélection dans le store — toolbar + MenuBar agissent dessus.
  const selected = useScoreStore((s) => s.selectedClipId);
  /// Lane globale sélectionnée (`globalfx`/`modulation`) — contexte
  /// d'édition de la zone haute. Pseudo-lanes épinglées : leurs
  /// courbes vivent au niveau du doc en temps absolu partition.
  const selGlobal = useScoreStore((s) => s.selGlobalLane);
  /// Nom fraîchement saisi pour une nouvelle courbe modulation
  /// (clé libre — `/score/energy`, `/mod/x`… lue par les SignalOsc).
  const [modName, setModName] = useState('');
  /// Adresse fraîchement saisie pour une nouvelle sous-piste
  /// d'automation OSC + typage de création (éditable ensuite — le
  /// choix au commit suit la décision « typage à la création »).
  const [oscAddrInput, setOscAddrInput] = useState('');
  const [oscCreateType, setOscCreateType] = useState<'float' | 'int' | 'bool'>('float');
  const [picker, setPicker] = useState<ScorePickerState | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ target: ScoreMenuTarget; x: number; y: number } | null>(null);
  /// Rapport preflight (validateScore) — null = modale fermée.
  const [issues, setIssues] = useState<ScoreIssue[] | null>(null);
  /// Partage éditeur/timeline — drag sur la poignée, défaut 50/50.
  const [topFrac, setTopFrac] = useState(0.5);
  const splitRootRef = useRef<HTMLDivElement>(null);
  const splitDrag = useRef(false);
  // Curseur animé pendant la lecture — base = dernier état poussé par
  // le backend + delta wall-clock local (l'horloge de vérité reste
  // backend ; ceci n'est que l'affichage).
  const [displayCursor, setDisplayCursor] = useState(cursorMs);
  /// Playheads secondaires animés — positions intégrées localement
  /// depuis les ancres du store (même mécanique que le maître, mais
  /// rate-aware : un curseur 2× défile réellement deux fois plus vite).
  const [cursorHeads, setCursorHeads] = useState<{ id: string; ms: number }[]>([]);
  const playBase = useRef({ at: 0, ms: 0 });
  const transportRev = useScoreStore((s) => s.transportRev);
  useEffect(() => {
    playBase.current = { at: performance.now(), ms: cursorMs };
    if (!playing) setDisplayCursor(cursorMs);
  }, [cursorMs, playing, transportRev]);
  useEffect(() => {
    // Positions au repos — ancrées au dernier event, sans intégration.
    if (!playing) {
      setCursorHeads(scoreCursors.map((c) => ({ id: c.id, ms: c.cursorMs })));
    }
  }, [scoreCursors, playing, transportRev]);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      setDisplayCursor(playBase.current.ms + performance.now() - playBase.current.at);
      setCursorHeads(
        useScoreStore.getState().scoreCursors.map((c) => ({
          id: c.id,
          ms: liveScoreCursorMs(c.id) ?? c.cursorMs,
        })),
      );
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const ms2px = useCallback((ms: number) => (ms / 1000) * pxPerSec, [pxPerSec]);
  const px2ms = useCallback((px: number) => Math.max(0, (px / pxPerSec) * 1000), [pxPerSec]);
  /// Graduation de la règle — adaptative (rulerTicks) côté ScoreTimeline.
  /// Hauteur de piste — réglable globalement (slider transport).
  /// Défaut ~40 px → ~8-9 pistes visibles dans la moitié basse.
  const [laneH, setLaneH] = useState(40);
  const rowH = 20; // hauteur d'une sous-ligne en mode stacked

  // Clip orphelin — sa référence (slotId/cueId) ne pointe plus sur une
  // entité vivante : signalé en édition, pas seulement en toast au play.
  const clipOrphan = (c: ScoreClipDoc): boolean => {
    if (c.ref.type === 'slot')
      return !moveSlots.some((s) => s.id === (c.ref as { slotId: string }).slotId);
    if (c.ref.type === 'cue')
      return !cues.some((q) => String(q.id) === String((c.ref as { cueId: string }).cueId));
    return false;
  };

  // Fades effectifs (ms) : clip-local sinon hérité du slot. Un slot
  // `hold` écrit sa position tenue au lieu de jouer le fade-out —
  // pas de tail (honor_end_mode dans le scheduler).
  const effFades = (c: ScoreClipDoc): { inMs: number; outMs: number } => {
    if (c.ref.type !== 'slot') return { inMs: 0, outMs: 0 };
    const sl = moveSlots.find((x) => x.id === (c.ref as { slotId: string }).slotId);
    return {
      inMs: c.fadeInMs ?? (sl?.fadeIn ?? 0) * 1000,
      outMs: sl?.endMode === 'hold' ? 0 : c.fadeOutMs ?? (sl?.fadeOut ?? 0.5) * 1000,
    };
  };

  const clipLabel = (c: ScoreClipDoc) => clipLabelOf(c, moveSlots, cues);

  /// Offset où le move meurt de sa mort naturelle dans le clip —
  /// oneshot seulement (les boucles internes n'ont pas de fin). La
  /// fin = durée du graphe / speed du slot (le worker meurt quand
  /// t_real × speed ≥ duration ; pingpong ne s'applique qu'en loop).
  const moveEndOf = (c: ScoreClipDoc): number | undefined => {
    if (c.ref.type !== 'slot') return undefined;
    const sl = moveSlots.find((x) => x.id === (c.ref as { slotId: string }).slotId);
    if (sl?.loopMode !== 'oneshot' || !sl.graphJson) return undefined;
    const speed = sl.macros?.speed ?? 1;
    return (extractDuration(sl.graphJson.nodes) * 1000) / (speed || 1);
  };

  // Lanes = les objets patchés (manualOscIds = la liste des
  // track_ids) ∪ les couvertures de clips. Un trackId référencé par
  // un clip mais absent de la config → lane "fantôme" (l'objet n'est
  // plus patché — le clip resterait muet à cet endroit).
  const covered = new Set(clips.flatMap((c) => effectiveTrackIds(c)));
  const laneTids = [...new Set([...manualOscIds, ...covered])].sort((a, b) => a - b);
  const lanes = laneTids.map((tid) => ({ id: laneIdOf(tid), trackId: tid, ghost: !manualOscIds.includes(tid) }));
  const laneModeOf = (laneId: string): ScoreLaneMode => laneStates?.[laneId]?.mode ?? 'exclusive';
  const laneMutedOf = (laneId: string) => !!laneStates?.[laneId]?.muted;

  // Layout par lane — en mode stacked les clips qui se chevauchent
  // sont empilés sur des sous-lignes (packing glouton par startMs) et
  // la lane grandit ; en exclusive une seule ligne (le chevauchement
  // se dessine tel quel — last-wins au fire). Un clip multi-objets a
  // une sous-ligne INDÉPENDANTE par lane couverte.
  const laneLayout = new Map<string, ScoreLaneLayout>();
  for (const lane of lanes) {
    // Seuls les slots occupent des lanes objets — la couverture des
    // barrières (cue) n'est qu'un blast radius visuel.
    const laneClips = clips.filter((c) => c.ref.type === 'slot' && effectiveTrackIds(c).includes(lane.trackId));
    if (laneModeOf(lane.id) !== 'stacked') {
      laneLayout.set(lane.id, { height: laneH, rowOf: new Map(laneClips.map((c) => [c.id, 0])) });
      continue;
    }
    const rowEnd: number[] = [];
    const rowOf = new Map<string, number>();
    for (const c of [...laneClips].sort((a, b) => a.startMs - b.startMs)) {
      const end = c.startMs + (c.durationMs ?? 250);
      let r = rowEnd.findIndex((e) => c.startMs >= e);
      if (r < 0) { r = rowEnd.length; rowEnd.push(0); }
      rowEnd[r] = end;
      rowOf.set(c.id, r);
    }
    laneLayout.set(lane.id, { height: Math.max(laneH, 8 + rowEnd.length * rowH), rowOf });
  }

  // Drag de clip : horizontal → startMs (snap 50ms) ; bord droit →
  // resize ; poignées d'angle → fades clip-local.
  const dragRef = useRef<{
    clipId: string; mode: ClipDragMode; startX: number; origMs: number;
    /// Origines du groupe au drag start — déplacement multi-sélection.
    group?: Map<string, number>;
  } | null>(null);
  /// Ids des clips en cours de drag (lead + groupe) — state (pas ref) :
  /// le layout des ponctuels les EXCLUT entièrement pendant le geste —
  /// les événements stationnaires restent figés (pas de reflow chaotique)
  /// et les chips draggées suivent le curseur en rangée fixe, sans
  /// jamais pouvoir être absorbées dans un ×N.
  const [dragClipIds, setDragClipIds] = useState<string[]>([]);
  const onClipPointerDown = (e: React.PointerEvent, clip: ScoreClipDoc, mode: ClipDragMode, origMs?: number) => {
    e.stopPropagation();
    e.preventDefault();
    if (e.shiftKey && mode === 'move') {
      // Shift+clic = toggle multi-sélection, pas de drag.
      toggleClipMulti(clip.id);
      return;
    }
    selectClip(clip.id);
    // Si le clip est membre de la multi-sélection, tout le groupe bouge.
    const group = new Map<string, number>();
    const members = useScoreStore.getState().selClipIds;
    if (mode === 'move' && members.includes(clip.id)) {
      for (const c of useScoreStore.getState().clips) {
        if (members.includes(c.id)) group.set(c.id, c.startMs);
      }
    }
    dragRef.current = { clipId: clip.id, mode, startX: e.clientX, origMs: origMs ?? (mode === 'move' ? clip.startMs : clip.durationMs ?? 0), group: group.size ? group : undefined };
    setDragClipIds(group.size ? [...group.keys()] : [clip.id]);
    // Listeners WINDOW — le pattern drag robuste : la chip d'origine peut
    // être démontée en cours de geste (les ponctuels sortent du layout
    // pendant le drag) sans que le geste meure avec elle. La capture du
    // pointeur devient un simple bonus, plus une nécessité.
    const move = (ev: PointerEvent) => onClipPointerMoveRef.current(ev, clip);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      dragRef.current = null;
      setDragClipIds([]);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    try { (e.target as HTMLElement).setPointerCapture(e.pointerId); }
    catch { /* pointeur déjà relâché — les listeners window suffisent */ }
  };
  const onClipPointerMoveRef = useRef<(e: { clientX: number }, clip: ScoreClipDoc) => void>(() => {});
  const onClipPointerMove = (e: { clientX: number }, clip: ScoreClipDoc) => {
    const d = dragRef.current;
    if (!d || d.clipId !== clip.id) return;
    // Delta SIGNÉ — pas px2ms (borné à ≥0 pour les positions absolues) :
    // sinon tout drag vers la gauche est écrasé à 0.
    const deltaMs = ((e.clientX - d.startX) / pxPerSec) * 1000;
    if (d.mode === 'move') {
      const snapped = snapTo(d.origMs + deltaMs, snapMs);
      if (d.group) {
        // Delta net du clip mené (après snap) appliqué à tout le groupe.
        const net = snapped - d.origMs;
        const ids = [...d.group.keys()];
        const s0 = useScoreStore.getState();
        // Empreinte absolue — moveClipsBy applique un delta aux positions
        // COURANTES, or le drag réécrit à chaque move : il faut l'ancre
        // d'origine. Write direct depuis les origines capturées.
        useScoreStore.setState({
          clips: s0.clips.map((c) =>
            d.group!.has(c.id)
              ? { ...c, startMs: Math.max(0, Math.min(s0.durationMs, (d.group!.get(c.id) ?? c.startMs) + net)) }
              : c,
          ),
        });
        void ids;
      } else {
        moveClip(clip.id, snapped);
      }
    }
    else if (d.mode === 'resize') resizeClip(clip.id, Math.max(100, snapTo(d.origMs + deltaMs, snapMs)));
    else if (d.mode === 'fadeIn') setClipFades(clip.id, Math.max(0, snapTo(d.origMs + deltaMs, snapMs)), clip.fadeOutMs);
    else if (d.mode === 'fadeOut') setClipFades(clip.id, clip.fadeInMs, Math.max(0, snapTo(d.origMs + deltaMs, snapMs)));
  };
  const onClipPointerUp = () => { dragRef.current = null; setDragClipIds([]); };
  onClipPointerMoveRef.current = onClipPointerMove;

  // Suppression au clavier du clip sélectionné. Phase CAPTURE : le
  // handler global (useLiveShortcuts, Backspace → cue précédent) est
  // en bubbling — on consomme la touche avant lui via preventDefault
  // (il bail sur defaultPrevented). Un modal ouvert ou une saisie
  // texte bloque (les INPUT non-textuels comme les sliders ne
  // bloquent PAS — sinon le slider qui garde le focus rend Delete
  // muet).
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
        if (isModalOpen() || isTextEntryTarget(e.target)) return;
        e.preventDefault();
        const multi = useScoreStore.getState().selClipIds;
        const targets = multi.length > 1 && multi.includes(selected) ? multi : [selected];
        for (const id of targets) removeClip(id);
        clearScoreSelection();
      }
      // S — split du clip sélectionné au curseur (même verbe que la
      // toolbar et le menu Edit).
      if ((e.key === 's' || e.key === 'S') && !e.ctrlKey && !e.metaKey && !e.altKey && selected) {
        if (isModalOpen() || isTextEntryTarget(e.target)) return;
        e.preventDefault();
        splitClip(selected, displayCursor);
      }
      // Ctrl+C/V — copier/coller de clips. Coller au curseur : le
      // premier clip copié atterrit là, les autres gardent leur offset.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'c' || e.key === 'C') && selected) {
        if (isModalOpen() || isTextEntryTarget(e.target)) return;
        e.preventDefault();
        const multi = useScoreStore.getState().selClipIds;
        copyClips(multi.length > 1 && selected && multi.includes(selected) ? multi : [selected]);
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'v' || e.key === 'V')) {
        if (isModalOpen() || isTextEntryTarget(e.target)) return;
        e.preventDefault();
        pasteClips(displayCursor);
      }
      // Ctrl+D — duplication de la sélection (réflexe DAW/éditeurs,
      // UX-007). Multi-aware comme Delete/Ctrl+C : le groupe sélectionné
      // se duplique membre à membre, chaque copie décalée de sa durée.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'd' || e.key === 'D') && selected) {
        if (isModalOpen() || isTextEntryTarget(e.target)) return;
        e.preventDefault();
        const multi = useScoreStore.getState().selClipIds;
        const targets = multi.length > 1 && multi.includes(selected) ? multi : [selected];
        for (const id of targets) duplicateClip(id);
      }
      // Ctrl+J — glue des clips sélectionnés (inverse du split, réflexe
      // DAW, UX-008). Sans perte seulement : même move, même tuile,
      // même couverture — sinon refus explicite toasté.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'j' || e.key === 'J')) {
        if (isModalOpen() || isTextEntryTarget(e.target)) return;
        e.preventDefault();
        const multi = useScoreStore.getState().selClipIds;
        const targets = multi.length > 1 ? multi : selected ? [selected] : [];
        const reason = glueClips(targets);
        if (reason) toast.warning(`Glue impossible — ${reason}`);
      }
      // ── Transport & règle (verbes séquenceur) ──
      if (isModalOpen() || isTextEntryTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      const nudge = snapMs > 0 ? snapMs : 1000;
      if (e.key === 'Home') { e.preventDefault(); seekScore(0); }
      else if (e.key === 'End') { e.preventDefault(); seekScore(durationMs); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        // Saut à l'événement précédent/suivant (bornes de clips) —
        // convention NLE : ↑/↓ = edit points, ←/→ = pas fin. Distinct
        // de ,/. qui navigue les MARQUEURS — deux familles de repères.
        e.preventDefault();
        doScoreJumpEvent(e.key === 'ArrowUp' ? -1 : 1, 'shortcut');
      }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        // Nudge au pas de snap (Shift ×10) — seek rebasé, marche en lecture.
        e.preventDefault();
        const dir = e.key === 'ArrowLeft' ? -1 : 1;
        seekScore(Math.max(0, Math.min(durationMs, displayCursor + dir * nudge * (e.shiftKey ? 10 : 1))));
      } else if (!e.repeat && (e.key === 'l' || e.key === 'L')) {
        // Toggle région de boucle (pleine partition).
        e.preventDefault();
        const on = loopStartMs != null && loopEndMs != null;
        setLoop(on ? undefined : 0, on ? undefined : durationMs);
      } else if (!e.repeat && e.key === 'i') {
        // Borne IN au curseur — clampée avant la fin.
        e.preventDefault();
        if (loopEndMs == null || displayCursor < loopEndMs) setLoop(displayCursor, loopEndMs ?? durationMs);
      } else if (!e.repeat && e.key === 'o') {
        // Borne OUT au curseur — clampée après le début.
        e.preventDefault();
        if (loopStartMs == null || displayCursor > loopStartMs) setLoop(loopStartMs ?? 0, displayCursor);
      } else if (!e.repeat && (e.key === 'm' || e.key === 'M')) {
        // Marqueur au curseur.
        e.preventDefault();
        addMarker(snapTo(displayCursor, snapMs));
      } else if (e.key === ',' || e.key === '.') {
        // Navigation marqueur précédent / suivant.
        const ms = (markers ?? []).map((m) => m.ms).sort((a, b) => a - b);
        if (!ms.length) return;
        e.preventDefault();
        const EPS = 1;
        const target = e.key === ','
          ? [...ms].reverse().find((m) => m < displayCursor - EPS) ?? ms[0]
          : ms.find((m) => m > displayCursor + EPS) ?? ms[ms.length - 1];
        seekScore(target);
      }
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [selected, removeClip, duplicateClip, splitClip, glueClips, copyClips, pasteClips, displayCursor, clearScoreSelection, snapMs, loopStartMs, loopEndMs, durationMs, markers, seekScore, setLoop, addMarker]);

  const addToLane = (ref: ScoreClipDoc['ref'], opts?: { durationMs?: number; trackIds?: number[]; repeatEveryMs?: number }) => {
    addClip(ref, picker?.startMs ?? displayCursor, opts);
    setPicker(null);
  };

  /// Menu contextuel (clic droit) — items par cible. Le clip est
  /// sélectionné au passage pour que l'inspector reflète la cible.
  const ctxMenuItems = (): { header?: string; items: ContextMenuItem[] } => {
    if (!ctxMenu) return { items: [] };
    const t = ctxMenu.target;
    if (t.kind === 'clip') {
      const c = clips.find((x) => x.id === t.clipId);
      if (!c) return { items: [] };
      // Construction extraite (scoreClipMenu) — testable en jsdom, la
      // vue ne résout plus que cible + header. Multi-aware : les verbes
      // collectifs remplacent les singuliers quand le clic droit vise
      // un membre de la multi-sélection.
      const laneSuffix = t.trackId !== undefined ? ` — T${t.trackId}` : '';
      return {
        header: `${clipLabel(c)}${laneSuffix}`,
        items: clipCtxMenuEntries({ clip: c, trackId: t.trackId, selClipIds: useScoreStore.getState().selClipIds }),
      };
    }
    if (t.kind === 'lane') {
      const muted = laneMutedOf(t.laneId);
      const isObj = t.trackId !== undefined;
      const stacked = laneModeOf(t.laneId) === 'stacked';
      const items: ContextMenuItem[] = [
        { label: muted ? 'Unmute lane' : 'Mute lane', onClick: () => toggleLaneMute(t.laneId) },
        {
          label: stacked ? 'Switch to exclusive' : 'Switch to stacked',
          disabled: !isObj,
          title: isObj ? 'Clip overlap mode on this lane' : 'Global lanes are exclusive by nature',
          onClick: () => setLaneMode(t.laneId, stacked ? 'exclusive' : 'stacked'),
        },
        { separator: true },
        {
          label: 'Add clip here…',
          disabled: t.laneId === GLOBALFX_LANE || t.laneId === MODULATION_LANE || t.laneId === SPATIALFX_LANE,
          title: t.laneId === OSC_LANE
            ? 'OSC-out message clip (lights/video/external consoles)'
            : 'Global lane curves are edited in the upper pane',
          onClick: () => setPicker({ laneId: t.laneId, x: ctxMenu.x, y: ctxMenu.y }),
        },
      ];
      return { header: isObj ? `Lane T${t.trackId}` : t.laneId, items };
    }
    if (t.kind === 'empty') {
      const canAdd = t.laneId === CONDUCTOR_LANE || t.laneId === OSC_LANE || t.trackId !== undefined;
      return {
        items: [{
          label: `Add clip at ${fmtMs(t.ms)}…`,
          disabled: !canAdd,
          title: canAdd ? undefined : 'Global lane curves are edited in the upper pane',
          onClick: () => setPicker({ laneId: t.laneId, x: ctxMenu.x, y: ctxMenu.y, startMs: t.ms }),
        }],
      };
    }
    // marker — repère de règle (renommer/supprimer)
    if (t.kind === 'marker') {
      const m = markers?.find((x) => x.id === t.markerId);
      return {
        header: m ? `${m.name} — ${fmtMs(m.ms)}` : 'Marker',
        items: [
          {
            label: 'Rename…',
            onClick: () => setMarkerEdit({ id: t.markerId, x: ctxMenu.x, y: ctxMenu.y }),
          },
          {
            label: 'Delete marker',
            danger: true,
            onClick: () => removeMarker(t.markerId),
          },
        ],
      };
    }
    // ruler — bornes de loop + marqueur à poser
    const armed = loopStartMs != null && loopEndMs != null;
    return {
      header: fmtMs(t.ms),
      items: [
        {
          label: 'Loop: start here',
          disabled: armed && t.ms >= loopEndMs!,
          title: 'Region start must precede end',
          onClick: () => setLoop(t.ms, loopEndMs ?? durationMs),
        },
        {
          label: 'Loop: end here',
          disabled: loopStartMs == null || t.ms <= loopStartMs,
          title: loopStartMs == null ? 'Set the start first' : 'End must follow start',
          onClick: () => setLoop(loopStartMs, t.ms),
        },
        { separator: true },
        {
          label: `Marker here`,
          onClick: () => addMarker(snapTo(t.ms, snapMs)),
        },
        { separator: true },
        {
          label: 'Disarm loop',
          disabled: !armed,
          onClick: () => setLoop(undefined, undefined),
        },
      ],
    };
  };

  const openCtxMenu = (target: ScoreMenuTarget, x: number, y: number) => {
    setPicker(null);
    if (target.kind === 'clip') {
      // Multi-aware (convention DAW/NLE) — clic droit sur un membre de
      // la multi-sélection conserve le groupe, les verbes collectifs du
      // menu viseront l'ensemble ; ailleurs le clip cliqué devient la
      // sélection. Sans ça le clic droit détruisait la multi-sélection
      // avant même l'ouverture du menu — glue/duplicate groupés
      // impossibles au clic droit (trou 2 de l'audit CRUD).
      const st = useScoreStore.getState();
      if (ctxClipTargets(st.selClipIds, target.clipId).length === 1) {
        selectClip(target.clipId);
      }
    }
    setCtxMenu({ target, x, y });
  };

  // Zone haute — contexte d'édition des courbes (docs/score-sequencer.md
  // §Surface) : clip slot → enveloppe + params per-move (écrits sur le
  // transform du worker) ; GLOBALFX → transform global (merge,
  // /stagespace/macro) ; MODULATION → valeurs nommées SignalOsc.
  const [curveParam, setCurveParam] = useState<string>('envelope');

  const selClip = clips.find((x) => x.id === selected);
  // Graphe du slot sélectionné → params modulables du move (les vrais
  // params : radius, speed de node…) — fallback rebuild depuis le
  // preset quand graphJson n'est pas persisté.
  const selSlot: MoveSlot | undefined =
    selClip?.ref.type === 'slot'
      ? moveSlots.find((s) => s.id === (selClip.ref as { slotId: string }).slotId)
      : undefined;
  const nodeDefs = selSlot
    ? nodeParamDefsOf(
        selSlot.graphJson?.nodes ??
          buildGraphForSlot(selSlot.templateId, Math.max(1, selSlot.trackIds?.length ?? 1))?.nodes,
      )
    : [];
  // Ligne plate = valeur connue à l'insertion : transform du slot pour
  // le transform per-move, transform global courant pour globalfx.
  const clipDefs = clipParamDefsOf(selSlot);
  const globalFxDefs = globalFxParamDefsOf(macros);
  // Lane MODULATION — valeurs nommées libres (clés OSC-like, lues par
  // les SignalOsc des graphs de modulation). Plage convention ±1 :
  // le graph de modulation met à l'échelle, comme pour une vraie
  // source OSC. Pas de "base connue" → ligne plate à 0.
  const selLaneIsGlobalFx = selGlobal === GLOBALFX_LANE;
  const selLaneIsMod = selGlobal === MODULATION_LANE;
  // Lane SPATIALFX — surcouche d'effets : les defs zone:*/mod:* sont
  // dérivées des clips zones/chanMods installés (une courbe ne module
  // qu'une contrainte qui existe) + ksmooth + clés orphelines.
  const selLaneIsSpatialFx = selGlobal === SPATIALFX_LANE;
  const spatialFxDefs = spatialFxParamDefsOf(clips, spatialFxCurves);
  // Lane objet sélectionnée (`obj-<trackId>`) — courbes depth/canaux.
  const selObjLane = selGlobal?.startsWith('obj-') ? selGlobal : null;
  // Lane OSC — événements one-shot (messages externes) : aucune courbe.
  const selLaneIsOsc = selGlobal === OSC_LANE;
  const modNames = Object.keys(modulationCurves ?? {}).sort();
  const modDefs: ParamDef[] = modNames.map((n) => ({ id: n, min: -1, max: 1, def: 0, label: n }));
  // Lane OSC — automation : une sous-piste par adresse. La plage de
  // l'éditeur vient de la sous-piste (min/max éditoriaux), sinon le
  // défaut du typage : int 0–255 (DMX-like, le strict-int le plus
  // courant), float/bool 0–1 (continu canonique).
  const oscAutoAddrs = Object.keys(oscCurves ?? {}).sort();
  const oscAutoDefs: ParamDef[] = oscAutoAddrs.map((addr) => {
    const lane = oscCurves![addr];
    return {
      id: addr,
      min: lane.min ?? 0,
      max: lane.max ?? (lane.valueType === 'int' ? 255 : 1),
      def: 0,
      label: addr,
    };
  });
  const isSlot = selClip?.ref.type === 'slot';
  const ctxParams = selLaneIsGlobalFx
    ? globalFxDefs
    : selLaneIsMod
      ? modDefs
      : selLaneIsSpatialFx
        ? spatialFxDefs
        : selObjLane
          ? OBJECT_LANE_DEFS
          : selLaneIsOsc
            ? oscAutoDefs
            : [...nodeDefs, ...clipDefs, ...MERGE_BLEND_DEFS];
  const ctxFirst = selLaneIsGlobalFx
    ? globalFxDefs[0].id
    : selLaneIsMod
      ? (modNames[0] ?? '')
      : selLaneIsSpatialFx
        ? spatialFxDefs[0].id
        : selObjLane
          ? OBJECT_LANE_DEFS[0].id
          : selLaneIsOsc
            ? (oscAutoAddrs[0] ?? '')
            : selClip
              ? 'clip'
              : 'envelope';
  // Le chip actif doit exister dans le contexte courant — sinon
  // retombe sur la première entrée du catalogue. Contexte modulation :
  // le nom fraîchement saisi (pas encore de courbe) reste valide.
  // Contexte clip : 'envelope' est une rangée hors catalogue.
  const effParam =
    ctxParams.some((p) => p.id === curveParam) || curveParam === ctxFirst ||
    (isSlot && curveParam === 'envelope')
      ? curveParam
      : selLaneIsMod && modName && curveParam === modName
        ? curveParam
        : selLaneIsOsc && curveParam && oscCurves?.[curveParam]
          ? curveParam
          : ctxFirst;

  // ── Dopesheet (rien de sélectionné) — vue d'ensemble éditable de
  //    toute l'automation. Rangées collectées depuis le doc courant.
  const dopeRows = useMemo(
    () => collectDopesheetRows(
      {
        laneStates, clips, durationMs,
        globalFxCurves, modulationCurves, spatialFxCurves, objectCurves,
      },
      (c) => clipLabelOf(c, moveSlots, cues),
    ),
    [laneStates, clips, durationMs, globalFxCurves, modulationCurves, spatialFxCurves, objectCurves, moveSlots, cues],
  );
  /// ParamDef de la rangée — pour le drag vertical (valeur). Les defs
  /// clip-scoped dépendent du slot porteur de CHAQUE clip.
  const dopeParamDefOf = useCallback((row: DopeRow): ParamDef | undefined => {
    if (row.kind === 'events') return undefined;
    if (row.kind === 'lane-curve') {
      if (row.laneId === GLOBALFX_LANE) return globalFxDefs.find((d) => d.id === row.paramId);
      if (row.laneId === SPATIALFX_LANE) return spatialFxDefs.find((d) => d.id === row.paramId);
      if (row.laneId === MODULATION_LANE) return modDefs.find((d) => d.id === row.paramId);
      if (row.laneId === OSC_LANE) return oscAutoDefs.find((d) => d.id === row.paramId);
      return OBJECT_LANE_DEFS.find((d) => d.id === row.paramId);
    }
    const clip = clips.find((c) => c.id === row.clipId);
    const slot = clip?.ref.type === 'slot'
      ? moveSlots.find((s) => s.id === (clip.ref as { slotId: string }).slotId)
      : undefined;
    return [...nodeParamDefsOf(
      slot?.graphJson?.nodes ??
        (slot ? buildGraphForSlot(slot.templateId, Math.max(1, slot.trackIds?.length ?? 1))?.nodes : undefined),
    ), ...clipParamDefsOf(slot), ...MERGE_BLEND_DEFS].find((d) => d.id === row.paramId);
  }, [clips, moveSlots, globalFxDefs, spatialFxDefs, modDefs, oscAutoDefs]);
  /// Sélection d'une rangée → bascule vers son contexte d'édition.
  const onDopeSelectRow = useCallback((row: DopeRow) => {
    if (row.kind === 'clip-curve' && row.clipId) {
      selectClip(row.clipId);
      if (row.paramId) setCurveParam(row.paramId);
    } else if (row.laneId) {
      selectGlobalLane(row.laneId);
      if (row.paramId) setCurveParam(row.paramId);
    }
  }, [selectClip, selectGlobalLane]);
  /// Drag ◆ courbe — retime (t) + valeur (v). Le setter re-trie.
  const onDopeMoveKf = useCallback((row: DopeRow, kfIdx: number, t: number, v?: number) => {
    const read = () => row.kind === 'clip-curve'
      ? clips.find((c) => c.id === row.clipId)?.curves?.[row.paramId ?? '']
      : row.laneId === GLOBALFX_LANE ? globalFxCurves?.[row.paramId ?? '']
        : row.laneId === SPATIALFX_LANE ? spatialFxCurves?.[row.paramId ?? '']
          : row.laneId === MODULATION_LANE ? modulationCurves?.[row.paramId ?? '']
            : row.laneId === OSC_LANE ? oscCurves?.[row.paramId ?? '']?.keyframes
            : objectCurves?.[row.laneId ?? '']?.[row.paramId ?? ''];
    const kfs = read();
    if (!kfs || !row.paramId) return;
    const next = kfs.map((k, i) => (i === kfIdx ? { ...k, t, v: v ?? k.v } : k));
    if (row.kind === 'clip-curve' && row.clipId) setClipCurve(row.clipId, row.paramId, next);
    else if (row.laneId) setLaneCurve(row.laneId, row.paramId, next);
  }, [clips, globalFxCurves, spatialFxCurves, modulationCurves, objectCurves, oscCurves, setClipCurve, setLaneCurve]);

  /// Rangées du dopesheet exposées dans la colonne PARAMÈTRES —
  /// `ParamRow.id` = `DopeRow.key` → onSelectParam. Partagées avec le
  /// plot (`groups`) pour l'alignement vertical strict.
  const dopeGroups: ParamGroup[] = useMemo(() => [
    ...(dopeRows.some((r) => r.kind === 'events')
      ? [{
          header: 'events',
          rows: dopeRows.filter((r) => r.kind === 'events').map((r) => ({
            id: r.key,
            active: false,
            hasData: true,
            title: `Lane ${r.laneLabel} — select`,
            display: r.laneLabel,
          })),
        }]
      : []),
    ...(dopeRows.some((r) => r.kind !== 'events')
      ? [{
          header: 'automation',
          rows: dopeRows.filter((r) => r.kind !== 'events').map((r) => ({
            id: r.key,
            active: false,
            hasData: true,
            title: `${r.laneLabel} ${r.paramLabel ?? ''} — open curve editor`,
            display: `${r.laneLabel} ${r.paramLabel ?? ''}`,
          })),
        }]
      : []),
  ], [dopeRows]);
  /// Scroll V synchronisé colonne compacte ↔ plot (mode dopesheet).
  const [dopeVScroll, setDopeVScroll] = useState(0);

  // ── Bibliothèque (explorer) — moves + cues disponibles, drag & drop
  //    vers la timeline ; l'item sélectionné affiche sa fiche
  //    « mediainfo » dans la colonne éditeur.
  type ExplorerSel = { kind: 'slot' | 'cue' | 'pose'; id: string };
  const [explorerSel, setExplorerSel] = useState<ExplorerSel | null>(null);
  const biblioPoses = usePoseStore((st) => st.poses);
  const refreshPoses = usePoseStore((st) => st.refreshPoses);
  useEffect(() => { void refreshPoses(); }, [refreshPoses]);
  const biblioPoseNames = useMemo(() => biblioPoses.map((p) => p.name), [biblioPoses]);
  const biblioGroups: ParamGroup[] = useMemo(() => [
    ...(moveSlots.length
      ? [{
          header: 'library — moves',
          headerClass: 'text-stagespace-slot',
          rows: moveSlots.map((s) => {
            const dur = s.graphJson ? extractDuration(s.graphJson.nodes) * 1000 : 30_000;
            return {
              id: `bib:slot:${s.id}`,
              active: explorerSel?.kind === 'slot' && explorerSel.id === s.id,
              hasData: false,
              title: `Move — tracks ${s.trackIds.join(', ') || '—'} — drag onto an object lane`,
              display: `▸ ${s.name}`,
              dragPayload: JSON.stringify({
                ref: { type: 'slot', slotId: s.id },
                durationMs: dur,
                repeatEveryMs: s.loopMode !== 'oneshot' ? dur : undefined,
              }),
            };
          }),
        }]
      : []),
    ...(cues.length
      ? [{
          header: 'library — cues',
          headerClass: 'text-stagespace-conduite',
          rows: cues.map((c, i) => ({
            id: `bib:cue:${c.id}`,
            active: explorerSel?.kind === 'cue' && explorerSel.id === String(c.id),
            hasData: false,
            title: `Cue ${c.cue_number ?? i + 1} — drag onto the CONDUCTOR lane`,
            display: `◆ CUE ${c.cue_number ?? i + 1} ${c.name}`,
            dragPayload: JSON.stringify({ ref: { type: 'cue', cueId: String(c.id) } }),
          })),
        }]
      : []),
    // Poses — le clip par défaut est un goto 2s (musical, cible tenue) ;
    // snap/morph et la durée s'éditent dans l'inspector après dépôt.
    // La fiche pose est ÉDITABLE (x/y/z numérique) — seule fiche non
    // read-only de la bibliothèque.
    ...(biblioPoseNames.length
      ? [{
          header: 'library — poses',
          headerClass: 'text-stagespace-target',
          rows: biblioPoseNames.map((name) => ({
            id: `bib:pose:${name}`,
            active: explorerSel?.kind === 'pose' && explorerSel.id === name,
            hasData: false,
            title: `Pose '${name}' — drag onto the CONDUCTOR lane (goto 2s default)`,
            display: `◈ ${name}`,
            dragPayload: JSON.stringify({
              ref: { type: 'pose', name, mode: 'goto', duration: 2 },
              durationMs: 2000,
            }),
          })),
        }]
      : []),
  ], [moveSlots, cues, biblioPoseNames, explorerSel]);
  /// Rangées panel en mode dopesheet — bibliothèque EN DESSOUS des
  /// rangées du plot pour préserver l'alignement vertical.
  const dopePanelGroups = useMemo(() => [...dopeGroups, ...biblioGroups], [dopeGroups, biblioGroups]);

  // ── Navigation entre vues de la zone haute — 'auto' suit la
  //    sélection timeline ; 'dopesheet'/'biblio' sont des overrides
  //    manuels via les onglets de la colonne paramètres.
  type PaneView = 'auto' | 'dopesheet' | 'biblio';
  const [paneView, setPaneView] = useState<PaneView>('auto');
  /// Un override manuel retombe en 'auto' dès que la sélection
  /// timeline change — la sélection gagne toujours.
  const paneCtxKey = `${selClip?.id ?? ''}|${selGlobal ?? ''}`;
  const [prevPaneCtx, setPrevPaneCtx] = useState(paneCtxKey);
  if (prevPaneCtx !== paneCtxKey) {
    setPrevPaneCtx(paneCtxKey);
    if (paneView !== 'auto') setPaneView('auto');
  }
  const contextAvailable =
    !!selClip || selLaneIsGlobalFx || selLaneIsMod || selLaneIsSpatialFx || selLaneIsOsc || !!selObjLane;
  const resolvedView: 'context' | 'dopesheet' | 'biblio' =
    paneView !== 'auto' ? paneView
      : contextAvailable ? 'context'
      : selGlobal ? 'dopesheet'
      : explorerSel ? 'biblio'
      : 'dopesheet';
  const paneTabs = [
    ...(contextAvailable ? [{ id: 'auto', label: 'selection' }] : []),
    { id: 'dopesheet', label: 'dopesheet' },
    { id: 'biblio', label: 'library' },
  ];

  /// Payload d'insertion d'un item de bibliothèque (drag ou ⤵).
  const biblioPayloadOf = useCallback((sel: ExplorerSel) => {
    if (sel.kind === 'slot') {
      const s = moveSlots.find((x) => x.id === sel.id);
      if (!s) return null;
      const dur = s.graphJson ? extractDuration(s.graphJson.nodes) * 1000 : 30_000;
      return { ref: { type: 'slot', slotId: s.id } as const, durationMs: dur, repeatEveryMs: s.loopMode !== 'oneshot' ? dur : undefined };
    }
    if (sel.kind === 'cue') return { ref: { type: 'cue', cueId: sel.id } as const };
    return { ref: { type: 'pose', name: sel.id, mode: 'goto', duration: 2 } as const, durationMs: 2000 };
  }, [moveSlots]);
  /// Drop bibliothèque → lane : moves sur lanes objet, cues sur
  /// CONDUCTOR — les autres cibles sont refusées avec un toast.
  const onBiblioDrop = useCallback((laneId: string, ms: number, payload: string) => {
    let p: { ref: ScoreClipDoc['ref']; durationMs?: number; repeatEveryMs?: number };
    try { p = JSON.parse(payload); } catch { return; }
    if (p.ref.type === 'slot' && !laneId.startsWith('obj-')) {
      toast.warning('Moves drop onto object lanes');
      return;
    }
    if ((p.ref.type === 'cue' || p.ref.type === 'pose') && laneId !== CONDUCTOR_LANE) {
      toast.warning(`${p.ref.type === 'cue' ? 'Cues' : 'Poses'} drop onto the CONDUCTOR lane`);
      return;
    }
    addClip(p.ref, ms, { durationMs: p.durationMs, repeatEveryMs: p.repeatEveryMs });
  }, [addClip]);
  /// Insertion au playhead (bouton ⤵ de la fiche) — mêmes règles :
  /// slot → première lane objet, cue → CONDUCTOR.
  const onBiblioInsert = useCallback(() => {
    if (!explorerSel) return;
    const p = biblioPayloadOf(explorerSel);
    if (!p) return;
    // laneId n'est utilisé que pour la validation — la couverture du
    // clip dérive du ref, pas de la lane cible.
    onBiblioDrop(p.ref.type === 'slot' ? 'obj-1' : CONDUCTOR_LANE, Math.max(0, Math.round(displayCursor / 50) * 50), JSON.stringify(p));
  }, [explorerSel, biblioPayloadOf, displayCursor, onBiblioDrop]);

  /// Groupes de lignes de la colonne paramètres — le panneau ne
  /// connaît pas le contexte, ScoreView le résout.
  const paramGroups: ParamGroup[] = resolvedView === 'biblio'
    ? biblioGroups
    : resolvedView === 'dopesheet'
    ? dopePanelGroups
    : selLaneIsGlobalFx
    ? [{
        rows: globalFxDefs.map((p) => ({
          id: p.id,
          active: effParam === p.id,
          hasData: globalFxCurves?.[p.id] != null,
          title: `globalfx curve ${p.id} — global transform (merge) — base ${p.def}`,
        })),
      }]
    : selLaneIsMod
      ? [{
          rows: [
            ...modDefs.map((p) => ({
              id: p.id,
              active: effParam === p.id,
              hasData: modulationCurves?.[p.id] != null,
              title: `Named value ${p.id} — injected into the OSC map, read by SignalOsc`,
            })),
            ...(effParam && !modDefs.some((p) => p.id === effParam)
              ? [{
                  id: effParam,
                  active: true,
                  hasData: false,
                  title: 'New value — edit the curve on the right to create it',
                }]
              : []),
          ],
        }]
      : selLaneIsSpatialFx
        ? [{
            rows: spatialFxDefs.map((p) => ({
              id: p.id,
              active: effParam === p.id,
              hasData: spatialFxCurves?.[p.id] != null,
              title: `Curve ${p.label ?? p.id} — rewrites the definition in the current table (influence is still evaluated by the merge)`,
              display: p.label,
            })),
          }]
        : selLaneIsOsc
        ? [{
            rows: oscAutoAddrs.map((addr) => {
              const lane = oscCurves![addr];
              return {
                id: addr,
                active: effParam === addr,
                hasData: lane.keyframes.length > 0,
                title: `Automation ${addr} — ${lane.valueType}${lane.target ? ` → ${lane.target}` : ''} — continuous curve emitted as OSC (delta-filtered)`,
              };
            }),
          }]
        : selObjLane
        ? [{
            rows: OBJECT_LANE_DEFS.map((p) => ({
              id: p.id,
              active: effParam === p.id,
              hasData: objectCurves?.[selObjLane]?.[p.id] != null,
              title: p.id === 'depth'
                ? `depth curve — per_track_depth of ${selObjLane} (read by PerTrackDepth, absent = 1.0)`
                : `Curve ${p.id} — spatial channel of ${selObjLane} (SpatialChannel, emitted over OSC) — base ${p.def}`,
            })),
          }]
        : selClip
        ? [
            {
              rows: [
                {
                  id: 'clip',
                  active: effParam === 'clip',
                  hasData: false,
                  title: 'Clip parameters — coverage, timing, reference',
                },
                ...(isSlot
                  ? [{
                      id: 'envelope',
                      active: effParam === 'envelope',
                      hasData: false,
                      title: 'effective clip fade-in / fade-out',
                    }]
                  : []),
              ],
            },
            ...(isSlot && nodeDefs.length > 0
              ? [{
                  header: 'graph — move params',
                  rows: nodeDefs.map((p) => ({
                    id: p.id,
                    active: effParam === p.id,
                    hasData: selClip.curves?.[p.id] != null,
                    title: `${p.label} — modulable graph param (base ${p.base}) — absolute curve, type-wide`,
                    display: p.label,
                  })),
                }]
              : []),
            ...(isSlot
              ? [{
                  header: 'Transform — per-move',
                  rows: clipDefs.map((p) => ({
                    id: p.id,
                    active: effParam === p.id,
                    hasData: selClip.curves?.[p.id] != null,
                    title: `Curve ${p.id} — per-move (move transform) — base ${p.def}`,
                  })),
                }]
              : []),
            ...(isSlot
              ? [{
                  header: 'Merge — blend',
                  rows: MERGE_BLEND_DEFS.map((p) => ({
                    id: p.id,
                    active: effParam === p.id,
                    hasData: selClip.curves?.[p.id] != null,
                    title: `Curve ${p.label} — set_move_${p.id.slice(6)}: fade × weight = effective weight (Crossfade/Blend/Override) — base ${p.def}`,
                    display: p.label,
                  })),
                }]
              : []),
          ]
        // Rien sélectionné (ou lane sans courbes : conductor) —
        // rangées du dopesheet + bibliothèque.
        : dopePanelGroups;

  /// Click d'une rangée — bibliothèque : sélection explorer (fiche
  /// mediainfo) ; dopesheet : sélection du contexte ; sinon paramètre.
  const onSelectParamRow = useCallback((id: string) => {
    if (id.startsWith('bib:slot:')) { setExplorerSel({ kind: 'slot', id: id.slice(9) }); setPaneView('biblio'); return; }
    if (id.startsWith('bib:cue:')) { setExplorerSel({ kind: 'cue', id: id.slice(8) }); setPaneView('biblio'); return; }
    if (id.startsWith('bib:pose:')) { setExplorerSel({ kind: 'pose', id: id.slice(9) }); setPaneView('biblio'); return; }
    setExplorerSel(null);
    const r = dopeRows.find((x) => x.key === id);
    if (r) onDopeSelectRow(r);
    else setCurveParam(id);
  }, [dopeRows, onDopeSelectRow]);

  return (
    <div ref={splitRootRef} className="flex-1 flex flex-col bg-gray-950 text-gray-200 overflow-hidden select-none">
      <ScoreCurvePane
        topFrac={topFrac}
        selGlobal={selGlobal}
        selClip={selClip ?? null}
        selLaneIsGlobalFx={selLaneIsGlobalFx}
        selLaneIsMod={selLaneIsMod}
        selLaneIsSpatialFx={selLaneIsSpatialFx}
        spatialFxDefs={spatialFxDefs}
        spatialFxCurves={spatialFxCurves}
        selLaneIsOsc={selLaneIsOsc}
        oscCurves={oscCurves}
        oscAutomationActions={{
          setType: setOscAutomationType,
          setTarget: setOscAutomationTarget,
          setRange: setOscAutomationRange,
          remove: removeOscAutomation,
        }}
        selObjLane={selObjLane}
        objectCurves={objectCurves}
        effParam={effParam}
        durationMs={durationMs}
        globalFxDefs={globalFxDefs}
        globalFxCurves={globalFxCurves}
        modDefs={modDefs}
        modulationCurves={modulationCurves}
        nodeDefs={nodeDefs}
        clipDefs={clipDefs}
        selFades={selClip ? effFades(selClip) : undefined}
        onFades={selClip ? (inMs, outMs) => setClipFades(selClip.id, inMs, outMs) : undefined}
        selClipLabel={selClip ? clipLabel(selClip) : undefined}
        paramGroups={paramGroups}
        paramEmptyContent={
          <span className="text-[11px] text-gray-600 italic px-1 py-2">
            Select a clip or global lane to edit its curves.
          </span>
        }
        modName={selLaneIsOsc ? oscAddrInput : modName}
        setModName={selLaneIsOsc ? setOscAddrInput : setModName}
        modNamePlaceholder={selLaneIsOsc ? '/light/dimmer — new automation address' : undefined}
        modNameExtra={selLaneIsOsc ? (
          <select
            value={oscCreateType}
            onChange={(e) => setOscCreateType(e.target.value as 'float' | 'int' | 'bool')}
            title="OSC wire type of the new automation — float32 continuous, int32 rounded (strict consoles), bool threshold"
            className="bg-gray-800 border border-gray-700 rounded px-1 py-0.5 text-[10px] text-stagespace-osc"
          >
            <option value="float">float</option>
            <option value="int">int</option>
            <option value="bool">bool</option>
          </select>
        ) : undefined}
        onModNameCommitOverride={selLaneIsOsc ? (addr) => {
          // Création explicite — la sous-piste porte un typage
          // obligatoire, contrairement aux valeurs modulation qui se
          // matérialisent à la première keyframe écrite.
          addOscAutomation(addr, oscCreateType);
          setCurveParam(addr);
          setOscAddrInput('');
        } : undefined}
        setCurveParam={setCurveParam}
        onSelectParam={onSelectParamRow}
        dopeSync={resolvedView === 'dopesheet' ? { scrollTop: dopeVScroll, onVScroll: setDopeVScroll } : undefined}
        view={resolvedView}
        paramTabs={paneTabs}
        activeParamTab={resolvedView === 'context' ? 'auto' : resolvedView}
        onParamTab={(id) => setPaneView(id as 'auto' | 'dopesheet' | 'biblio')}
        mergeStrategy={mergeStrategy}
        setMergeStrategy={setMergeStrategy}
        setLaneCurve={setLaneCurve}
        setClipCurve={setClipCurve}
        explorerInfo={(() => {
          if (!explorerSel) return undefined;
          if (explorerSel.kind === 'pose') {
            const pose = biblioPoses.find((x) => x.name === explorerSel.id);
            return pose ? <ScorePoseEditor pose={pose} onInsert={onBiblioInsert} /> : undefined;
          }
          const item: ExplorerItem | undefined = explorerSel.kind === 'slot'
            ? (() => { const s = moveSlots.find((x) => x.id === explorerSel.id); return s ? { kind: 'slot' as const, slot: s } : undefined; })()
            : (() => { const i = cues.findIndex((c) => String(c.id) === explorerSel.id); return i >= 0 ? { kind: 'cue' as const, cue: cues[i], index: i } : undefined; })();
          return item ? <ScoreExplorerInfo item={item} onInsert={onBiblioInsert} /> : undefined;
        })()}
        dopesheet={
          <ScoreDopesheet
            rows={dopeRows}
            durationMs={durationMs}
            displayCursor={displayCursor}
            loopStartMs={loopStartMs}
            loopEndMs={loopEndMs}
            paramDefOf={dopeParamDefOf}
            onSelectRow={onDopeSelectRow}
            onSeek={seekScore}
            onMoveKf={onDopeMoveKf}
            onMoveClip={moveClip}
            groups={dopeGroups}
            scrollTop={dopeVScroll}
            onVScroll={setDopeVScroll}
            snapMs={snapMs}
          />
        }
        clipParams={selClip ? (
          <ScoreClipParams
            clip={selClip}
            slot={selClip.ref.type === 'slot'
              ? moveSlots.find((x) => x.id === (selClip.ref as { slotId: string }).slotId)
              : undefined}
            slotPending={selClip.ref.type === 'slot'
              && pendingSlotIds.includes((selClip.ref as { slotId: string }).slotId)}
            playing={playing}
            onSlotEdit={(field, v) => {
              if (selClip.ref.type !== 'slot') return;
              const id = (selClip.ref as { slotId: string }).slotId;
              const g = useGraphStore.getState();
              if (field === 'loopMode') g.setSlotLoopMode(id, v as 'loop' | 'oneshot');
              else if (field === 'direction') g.setSlotDirection(id, v as 'forward' | 'backward' | 'ping_pong');
              else if (field === 'endMode') g.setSlotEndMode(id, v as 'revert' | 'hold');
              else if (field === 'anchorMode') g.setSlotAnchorMode(id, v as 'origin' | 'current' | 'follow' | 'pose');
              else if (field === 'anchorTarget') g.setSlotAnchorTarget(id, Number(v));
              else if (field === 'anchorPose') g.setSlotAnchorPose(id, String(v));
              else if (field === 'speed') g.setSlotMacros(id, { speed: Number(v) });
            }}
            clipLabel={clipLabel}
            manualOscIds={manualOscIds}
            covered={covered}
            durationMs={durationMs}
            onMoveClip={moveClip}
            onResizeClip={resizeClip}
            onSetClipFades={setClipFades}
            onSetClipRepeat={setClipRepeat}
            onSetClipTrackIds={setClipTrackIds}
            onDuplicateClip={duplicateClip}
            onUpdateRef={retargetClip}
          />
        ) : undefined}
        footer={
          <div className="flex items-center justify-end gap-2 text-[9px] text-gray-600">
            <span>{clips.length} clip(s)</span>
            <button className="hover:text-gray-300" onClick={() => {
              useScoreStore.getState().clearScore();
              toast.info('Score cleared');
            }}>Clear score</button>
          </div>
        }
      />
      {/* Poignée de partage éditeur/timeline */}
      <div
        className="h-1 shrink-0 cursor-row-resize bg-gray-800 hover:bg-stagespace-accent/40 border-y border-gray-900"
        title="Drag to adjust editor / timeline split"
        onPointerDown={(e) => {
          e.preventDefault();
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          splitDrag.current = true;
        }}
        onPointerMove={(e) => {
          if (!splitDrag.current || !splitRootRef.current) return;
          const r = splitRootRef.current.getBoundingClientRect();
          setTopFrac(Math.min(0.8, Math.max(0.15, (e.clientY - r.top) / r.height)));
        }}
        onPointerUp={() => { splitDrag.current = false; }}
      />
      <ScoreTransport
        recording={scoreRecording}
        onToggleRec={() => doRehearsal(scoreRecording ? 'stop' : 'record', 'score-transport')}
        playing={playing}
        playPending={playPending}
        displayCursor={displayCursor}
        durationMs={durationMs}
        loopStartMs={loopStartMs}
        loopEndMs={loopEndMs}
        laneH={laneH}
        onPlayStop={() => doScoreTransportToggle('score-transport')}
        onStop={() => doScoreStop('score-transport')}
        onPrevEvent={() => doScoreJumpEvent(-1, 'score-transport')}
        onNextEvent={() => doScoreJumpEvent(1, 'score-transport')}
        onSetDurationMs={setDurationMs}
        onSetLoop={setLoop}
        onLaneH={setLaneH}
        onCaptureCue={() => {
          // Re-capture arrangement→cue : état de la partition au curseur
          // → StoreScoreCueRequest complet (aucune capture live).
          void (async () => {
            try {
              const { holProject } = useGraphStore.getState();
              const { request, skipped } = await snapshotScoreAt(displayCursor, { holProject, manualOscIds });
              request.name = `Score @${fmtMs(displayCursor)}`;
              const cue = await useCuelistStore.getState().storeScoreCue(request);
              const detail = skipped.length ? ` — skipped: ${skipped.join(', ')}` : '';
              toast.success(`Cue "${cue.name}" captured (${request.moves.length} move(s))${detail}`);
            } catch (e) {
              toast.error(`Cue capture failed: ${e}`);
            }
          })();
        }}
        onValidate={() => setIssues(validateScore())}
        tcChase={tcChase}
        onTcChase={() => useScoreStore.getState().setTcChase(!tcChase)}
        snapMs={snapMs}
        onSnapMs={setSnapMs}
        follow={follow}
        onFollow={() => setFollow((f) => { localStorage.setItem('stagespace.score.follow', f ? '0' : '1'); return !f; })}
        onSeek={seekScore}
        scoreCursors={scoreCursors}
        onRemoveCursor={(id) => useScoreStore.getState().removeScoreCursor(id)}
        onCursorRate={(id, rate) => useScoreStore.getState().setScoreCursorRate(id, rate)}
      />
      <ScoreToolbar
        selClip={selClip ?? null}
        cursorMs={displayCursor}
        onSplit={splitClip}
        onDuplicate={duplicateClip}
        onDelete={(id) => { removeClip(id); clearScoreSelection(); }}
        onDetachLane={(id, tid, asNewMove) => {
          if (detachLaneFromClip(id, tid, asNewMove)) {
            toast.success(asNewMove ? `T${tid} detached → new move in bank` : `T${tid} detached as independent clip`);
          }
        }}
        onMakeUnique={(id) => {
          const wasCue = clips.find((x) => x.id === id)?.ref.type === 'cue';
          if (makeClipUnique(id)) toast.success(wasCue ? 'Cue duplicated — clip follows the copy' : 'Move duplicated — clip follows the copy');
        }}
        onFlattenCue={(id) => {
          const r = flattenCueClip(id);
          if (r) { const rep = reportFlatten(r); toast[rep.kind](rep.message); }
        }}
        onToggleFollow={(id) => {
          const c = clips.find((x) => x.id === id);
          if (c) setClipTrackIds(id, c.trackIds === undefined ? effectiveTrackIds(c) : undefined);
        }}
      />
      <ScoreTimeline
        grow={1 - topFrac}
        durationMs={durationMs}
        displayCursor={displayCursor}
        cursorHeads={cursorHeads}
        playing={playing}
        laneH={laneH}
        rowH={rowH}
        ms2px={ms2px}
        pxPerSec={pxPerSec}
        onZoomPx={(v) => {
          const el = scoreScrollRef.current;
          if (!el) { setPxPerSec(v); return; }
          const anchor = chooseZoomAnchor(displayCursor, el.scrollLeft, el.clientWidth, pxPerSec);
          applyZoomAnchored(v, anchor.ms, anchor.viewportX);
        }}
        px2ms={px2ms}
        loopStartMs={loopStartMs}
        loopEndMs={loopEndMs}
        seekScore={seekScore}
        onSetLoop={setLoop}
        markers={markers ?? []}
        onMoveMarker={moveMarker}
        snapMs={snapMs}
        follow={follow}
        scrollRef={scoreScrollRef}
        lanes={lanes}
        laneLayout={laneLayout}
        laneModeOf={laneModeOf}
        laneMutedOf={laneMutedOf}
        clips={clips}
        globalFxCurves={globalFxCurves}
        modulationCurves={modulationCurves}
        spatialFxCurves={spatialFxCurves}
        objectCurves={objectCurves}
        oscCurves={oscCurves}
        selGlobal={selGlobal}
        selected={selected}
        onSelectLane={(laneId) => { selectGlobalLane(laneId); setPicker(null); }}
        onClearSelection={() => { clearScoreSelection(); setPicker(null); }}
        onOpenPicker={(laneId, x, y, startMs) => {
          // Les lanes à courbes (globalfx/modulation/spatialfx) s'éditent
          // dans le paneau haut — pas de création de clip, même garde que
          // le menu contextuel.
          if (laneId === GLOBALFX_LANE || laneId === MODULATION_LANE || laneId === SPATIALFX_LANE) return;
          setPicker({ laneId, x, y, startMs });
        }}
        onToggleLaneMute={toggleLaneMute}
        onSetLaneMode={setLaneMode}
        clipOrphan={clipOrphan}
        effFades={effFades}
        moveEndOf={moveEndOf}
        clipLabel={clipLabel}
        onClipPointerDown={onClipPointerDown}
        draggedClipIds={dragClipIds}
        onClipPointerMove={onClipPointerMove}
        onClipPointerUp={onClipPointerUp}
        onContextMenu={openCtxMenu}
        onLaneDrop={onBiblioDrop}
      />

      {/* Picker d'ajout de clip — globalfx → markers ; lane objet →
          slots/cues. La couverture du clip suit l'assignation : slot
          → ses trackIds, cue → la couverture dérivée du snapshot. */}
      {picker && (
        <ScoreClipPicker
          picker={picker}
          moveSlots={moveSlots}
          cues={cues}
          onPick={addToLane}
          onClose={() => setPicker(null)}
        />
      )}

      {/* Menu contextuel timeline — items dépendent de la cible
          (clip/lane/corps vide/ruler). */}
      {ctxMenu && (() => {
        const { header, items } = ctxMenuItems();
        return (
          <ContextMenu
            x={ctxMenu.x}
            y={ctxMenu.y}
            header={header}
            items={items}
            onClose={() => setCtxMenu(null)}
          />
        );
      })()}

      {/* Renommage inline d'un marqueur — input posé au point du menu
          contextuel, commit au blur/Enter. */}
      {markerEdit && (
        <input
          autoFocus
          defaultValue={markers?.find((m) => m.id === markerEdit.id)?.name}
          className="fixed z-menu bg-gray-900 border border-stagespace-accent rounded px-2 py-1 text-xs text-gray-200"
          style={{ left: markerEdit.x, top: markerEdit.y, width: 160 }}
          onBlur={(e) => { renameMarker(markerEdit.id, e.target.value.trim()); setMarkerEdit(null); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setMarkerEdit(null);
          }}
        />
      )}

      {/* Preflight — rapport de la résolution sèche (✓ check) */}
      {issues && (
        <Modal
          title={`Preflight — ${issues.length === 0 ? 'score clean' : `${issues.filter((i) => i.level === 'error').length} error(s), ${issues.filter((i) => i.level === 'warning').length} warning(s)`}`}
          onClose={() => setIssues(null)}
          widthClass="max-w-lg"
        >
          {issues.length === 0 ? (
            <p className="text-xs text-stagespace-live px-1 py-2">No issues detected — the score will play as displayed.</p>
          ) : (
            <ul className="max-h-72 overflow-y-auto space-y-1 px-1 py-1">
              {issues.map((it, i) => (
                <li key={i} className={`text-[11px] leading-snug ${it.level === 'error' ? 'text-stagespace-danger' : 'text-stagespace-warning'}`}>
                  <span className="font-bold mr-1">{it.level === 'error' ? '✕' : '⚠'}</span>
                  {it.message}
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}

    </div>
  );
};

export default ScoreView;
