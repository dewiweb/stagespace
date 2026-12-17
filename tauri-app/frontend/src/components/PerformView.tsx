import React from 'react';
import { Play } from 'lucide-react';
import Scene3D from './viewer3d/Scene3D';
import TabPanel from './TabPanel';
import CuelistPanel from './panels/CuelistPanel';
import { PosesPanel } from './conduite/PosesPanel';
import EmptyState from './ui/EmptyState';
import { StatusChip } from './ui/StatusChip';
import { SlotTile } from './show/SlotTile';
import { PosePadWall } from './perform/PosePadWall';
import { PadContextMenu } from './perform/PadContextMenu';
import { LiveDrawer } from './perform/LiveDrawer';
import { useShowStatusStore, startShowStatusPolling } from '../store/useShowStatusStore';
import { cueLabel, tcStr } from '../utils/showFormat';
import { useGraphStore } from '../store/useGraphStore';
import { useScoreStore } from '../store/useScoreStore';
import { scoreDrivenSlotIds } from '../utils/scoreClipAdoption';
import { toast } from '../utils/toast-helpers';
import { useCuelistStore } from '../store/useCuelistStore';
import { usePoseStore } from '../store/usePoseStore';
import { doGo, doSolo, doSlotById, doSlotStopById, doStop, doUnsolo, getSoloRestoreIds } from '../utils/liveActions';
import { Radar2D } from './jeu/Radar2D';
import type { RadarView } from './jeu/Radar2D';
import { ScoreProgress } from './jeu/ScoreProgress';
import { RecIndicator } from './jeu/RecIndicator';
import { GestureStrip } from './jeu/GestureStrip';
import { isDetachedWindow } from '../utils/safeStorage';
import { detachWindow } from '../utils/detachWindow';
import { STATUS_TONES } from './ui/StatusChip';
import { PanicButton } from './ui/PanicButton';
import { insertionIndexForPoint } from '../utils/padReorder';
import { OscArmToggle } from './ui/OscArmToggle';
import { CommandDock } from './command/CommandDock';

/// ── PERFORM VIEW ──
/// Surface live réduite : setlist + cues + canvas + params live à la demande.
/// Ce qui est volontairement absent : node editor, templates/bibliothèque,
/// config OSC, suppression/renommage — tout ce qui peut casser le show.
///
/// Sémantique : tap ▶/■ = layer parallèle · GO = setlist crossfade ·
/// RECALL cue = Shift+Enter (ou double-clic cue) · Esc = panic.

export const PerformView: React.FC = () => {
  const moveSlots = useGraphStore((s) => s.moveSlots);
  const setlistOrder = useGraphStore((s) => s.setlistOrder);
  const currentSetlistIndex = useGraphStore((s) => s.currentSetlistIndex);
  const editingSlotId = useGraphStore((s) => s.editingSlotId);
  const selectSlotForEditing = useGraphStore((s) => s.selectSlotForEditing);
  const pendingPlays = useGraphStore((s) => s.pendingPlays);
  const addMoveSlot = useGraphStore((s) => s.addMoveSlot);
  const addToSetlist = useGraphStore((s) => s.addToSetlist);
  const removeFromSetlist = useGraphStore((s) => s.removeFromSetlist);
  const duplicateMoveSlot = useGraphStore((s) => s.duplicateMoveSlot);
  const isRecalling = useCuelistStore((s) => s.isRecalling);
  const cues = useCuelistStore((s) => s.cues);
  const currentCueIndex = useCuelistStore((s) => s.currentCueIndex);
  const armedCueId = useCuelistStore((s) => s.armedCueId);
  const lastTimecode = useCuelistStore((s) => s.lastTimecode);
  const lastTimecodeAt = useCuelistStore((s) => s.lastTimecodeAt);
  const tcChaseEnabled = useCuelistStore((s) => s.tcChaseEnabled);
  const tcFps = useGraphStore((s) => s.timecodeFps);
  const [goFeedback, setGoFeedback] = React.useState<{ ok: boolean; message: string } | null>(null);
  // Mode tactile/busking plein écran supprimés — la surface Jeu EST
  // l'instrument (pads permanents au centre, gestes en strip). La
  // conduite est une surface de première classe (switcher de surface
  // en haut de la menubar, /stagespace/view pour le show-control).
  // État de santé show (parked / consoleAge / armed) — poll unique partagé
  // via useShowStatusStore au lieu d'un setInterval par composant.
  const consoleAge = useShowStatusStore((s) => s.consoleAge);
  // Source-de-contrôle par track (badges pads) + solo actif — même
  // sémantique que l'ex-RunView : objectStates keyed par obj_index.
  const objectStates = useGraphStore((s) => s.objectStates);
  const slotFades = useGraphStore((s) => s.slotFades);
  const manualOscIds = useGraphStore((s) => s.manualOscIds);
  const soloSavedIds = useGraphStore((s) => s.soloSavedIds);
  const movements = useGraphStore((s) => s.movements);
  const scoreClips = useScoreStore((s) => s.clips);
  /// « Joué par le score » (E7) — les slots dont une instance clip
  /// roule en ce moment. Dérivé des movements pollés : la cadence est
  /// celle du refresh existant, pas un canal de plus.
  const scoreDriven = scoreDrivenSlotIds(movements, scoreClips);
  // Panneau central : pads (l'instrument, défaut) ou canvas 3D.
  const [centerView, setCenterView] = React.useState<'pads' | 'poses' | '3d'>('pads');
  // Colonne gauche en tabs : setlist ET cues tenaient mal dans le même
  // 40/60 — chacune prend toute la hauteur à la demande (audit ergo).
  const posesCount = usePoseStore((s) => s.poses.length);
  // Projection du radar — sélecteur dans le header du panneau radar.
  const [radarView, setRadarView] = React.useState<RadarView>('top');
  // UX-013 — mode réorganisation du mur de pads : le mur est la mémoire
  // musculaire spatiale de l'opérateur (console model), indépendant de
  // la setlist (flux temporel). Pendant le mode, les pads ne tirent pas
  // — l'overlay capture tous les gestes pour le drag d'insertion.
  const moveSlotToIndex = useGraphStore((s) => s.moveSlotToIndex);
  const moveSetlistItemTo = useGraphStore((s) => s.moveSetlistItemTo);
  const [reorgMode, setReorgMode] = React.useState(false);
  const [padDrag, setPadDrag] = React.useState<{ slotId: string; targetIndex: number; bar: { x: number; y: number; h: number } | null } | null>(null);
  // UX-020 — drag-reorder des rows setlist : l'ordre du spectacle s'arrange
  // là où il se répète. Même mécanique que les cues (UX-016) — seuil de 6px
  // pour préserver tap=select, barre d'insertion non-déplaçante, pas de mode
  // arrange : la row n'est pas une surface de tir (contrairement au pad),
  // un drag ne déclenche rien de dangereux — la mutation est annulable.
  const [setlistDrag, setSetlistDrag] = React.useState<{ slotId: string; targetIndex: number; bar: { y: number; w: number } | null } | null>(null);
  const setlistDragPending = React.useRef<{ slotId: string; x: number; y: number } | null>(null);
  const suppressRowClick = React.useRef(false);
  const setlistRowsRef = React.useRef<HTMLDivElement>(null);
  // MEN-07 — menu contextuel pad (C17) : le clic-droit sur un slot
  // (mur ou rows) offre les verbes du move. Pas de Delete — doctrine
  // surface live (« tout ce qui peut casser le show » est à l'Atelier).
  const [padMenu, setPadMenu] = React.useState<{ x: number; y: number; slotId: string } | null>(null);
  const padGridRef = React.useRef<HTMLDivElement>(null);
  // Esc ou bascule de vue terminent le mode — jamais de mode piégé.
  React.useEffect(() => {
    if (!reorgMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setReorgMode(false); setPadDrag(null); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [reorgMode]);
  React.useEffect(() => {
    if (centerView !== 'pads' && reorgMode) { setReorgMode(false); setPadDrag(null); }
  }, [centerView, reorgMode]);
  // Drag pointer — listeners fenêtre (même mécanique éprouvée que le
  // marquee score : les synthétiques et les vrais gestes y parviennent).
  React.useEffect(() => {
    if (!padDrag) return;
    const onMove = (e: PointerEvent) => {
      const grid = padGridRef.current;
      if (!grid) return;
      const gridRect = grid.getBoundingClientRect();
      const raw = Array.from(grid.querySelectorAll('[data-pad-cell]')).map((el) => el.getBoundingClientRect());
      const cells = raw.map((r) => ({ left: r.left, top: r.top, width: r.width, height: r.height }));
      const idx = insertionIndexForPoint(cells, e.clientX, e.clientY);
      // Barre d'insertion verticale — bord gauche de la cellule cible,
      // ou bord droit de la dernière pour la fin. Aucune cellule ne
      // bouge : la mesure reste stable pendant tout le geste.
      let bar: { x: number; y: number; h: number } | null = null;
      if (raw.length > 0) {
        const anchor = idx < raw.length ? raw[idx] : raw[raw.length - 1];
        const x = (idx < raw.length ? anchor.left : anchor.right) - gridRect.left + grid.scrollLeft;
        bar = { x, y: anchor.top - gridRect.top + grid.scrollTop, h: anchor.height };
      }
      setPadDrag((d) => (d && (d.targetIndex !== idx || d.bar?.x !== bar?.x) ? { ...d, targetIndex: idx, bar } : d));
    };
    const onUp = () => {
      // padDrag lu directement (closure fraîche — l'effet se recrée à
      // chaque changement) : pas de side-effect dans un updater, qui
      // serait double-invoqué en StrictMode.
      const from = moveSlots.findIndex((sl) => sl.id === padDrag.slotId);
      // L'index mesuré inclut le pad draggué — après extraction les
      // positions ≥ from se compressent d'un cran.
      const adjusted = padDrag.targetIndex > from ? padDrag.targetIndex - 1 : padDrag.targetIndex;
      if (from >= 0 && adjusted !== from) moveSlotToIndex(padDrag.slotId, adjusted);
      setPadDrag(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [padDrag, moveSlots, moveSlotToIndex]);
  // Drag-reorder setlist — listeners fenêtre (même mécanique que les cues
  // UX-016 : les synthétiques et les vrais gestes y parviennent). Seuil 6px :
  // en dessous le geste reste un tap = sélection des params.
  React.useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!setlistDrag && setlistDragPending.current) {
        const dx = e.clientX - setlistDragPending.current.x;
        const dy = e.clientY - setlistDragPending.current.y;
        if (Math.hypot(dx, dy) > 6) {
          const rows = setlistRowsRef.current ? Array.from(setlistRowsRef.current.querySelectorAll('[data-setlist-row]')) : [];
          const idx0 = rows.findIndex((el) => el.getAttribute('data-setlist-row') === setlistDragPending.current!.slotId);
          if (idx0 >= 0) setSetlistDrag({ slotId: setlistDragPending.current.slotId, targetIndex: idx0, bar: null });
          setlistDragPending.current = null;
        }
        return;
      }
      if (!setlistDrag || !setlistRowsRef.current) return;
      const listRect = setlistRowsRef.current.getBoundingClientRect();
      const raw = Array.from(setlistRowsRef.current.querySelectorAll('[data-setlist-row]')).map((el) => el.getBoundingClientRect());
      // Liste verticale — insertion avant la première rangée dont le
      // centre est sous le curseur (cues UX-016).
      let idx = raw.length;
      for (let i = 0; i < raw.length; i++) {
        if (e.clientY < raw[i].top + raw[i].height / 2) { idx = i; break; }
      }
      let bar: { y: number; w: number } | null = null;
      if (raw.length > 0) {
        const anchor = idx < raw.length ? raw[idx] : raw[raw.length - 1];
        const y = (idx < raw.length ? anchor.top : anchor.bottom) - listRect.top + setlistRowsRef.current.scrollTop;
        bar = { y, w: listRect.width };
      }
      setSetlistDrag((d) => (d && (d.targetIndex !== idx || d.bar?.y !== bar?.y) ? { ...d, targetIndex: idx, bar } : d));
    };
    const onUp = () => {
      if (setlistDrag) {
        const from = setlistOrder.indexOf(setlistDrag.slotId);
        // L'index mesuré inclut la rangée dragguée — après extraction les
        // positions ≥ from se compressent d'un cran (même leçon que pads/cues).
        const adjusted = setlistDrag.targetIndex > from ? setlistDrag.targetIndex - 1 : setlistDrag.targetIndex;
        if (from >= 0 && adjusted !== from) moveSetlistItemTo(setlistDrag.slotId, adjusted);
        // Le clic qui suit le pointerup ne doit pas sélectionner —
        // le geste était un drag, pas un tap.
        suppressRowClick.current = true;
        setSetlistDrag(null);
      }
      setlistDragPending.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [setlistDrag, setlistOrder, moveSetlistItemTo]);
  // Fenêtre détachée (?view=run) — l'édition pure est masquée : le
  // storage est read-only là-bas, créer divergerait sans persister.
  const detached = isDetachedWindow();
  React.useEffect(() => { startShowStatusPolling(); }, []);

  const playingCount = moveSlots.filter((s) => s.movementId).length;
  // Orphelins : mouvements backend vivants non rattachés à un slot —
  // invisibles dans playingCount, pourtant ils émettent. Même prédicat
  // que syncSlotMovements (id mv-* hors bindings slot).
  const trackedMoveIds = new Set(moveSlots.map((s) => s.movementId).filter(Boolean));
  const orphanCount = movements.filter((m) => m.id.startsWith('mv-') && !trackedMoveIds.has(m.id)).length;

  const nextSetlistSlotId =
    currentSetlistIndex >= 0 && currentSetlistIndex + 1 < setlistOrder.length
      ? setlistOrder[currentSetlistIndex + 1]
      : setlistOrder.length > 0 && currentSetlistIndex < 0
        ? setlistOrder[0]
        : null;
  const nextSetlistSlot = nextSetlistSlotId
    ? moveSlots.find((s) => s.id === nextSetlistSlotId)
    : null;

  // Slot armé (tap dans la liste) — la cible du transport PLAY/STOP.
  const armedSlot = editingSlotId
    ? moveSlots.find((s) => s.id === editingSlotId) ?? null
    : null;
  const armedPlaying = !!armedSlot?.movementId || (armedSlot ? pendingPlays.includes(armedSlot.id) : false);

  // Conduite : cue courante + suivante (affichage console dans la top bar).
  const curCue = currentCueIndex >= 0 ? cues[currentCueIndex] : null;
  const sequentialNextCue = currentCueIndex + 1 < cues.length ? cues[currentCueIndex + 1] : null;
  const armedCue = armedCueId ? cues.find((c) => c.id === armedCueId) : undefined;
  const nextCue = armedCue ?? sequentialNextCue;
  const nextCueIndex = nextCue ? cues.findIndex((c) => c.id === nextCue.id) : -1;
  // Timecode : HH:MM:SS:FF au fps configuré, "lost" si silence >1s.
  const tcActive = lastTimecode != null && Date.now() - lastTimecodeAt < 1000;
  const tc = lastTimecode == null ? 'TC —' : tcStr(lastTimecode, tcFps);

  const handleGO = async () => {
    // Couche action (doGo) — capture rehearsal, log, gardes. Avant, le
    // clic souris appelait goToNextMove nu : le clavier écrivait dans la
    // prise, la souris non.
    const res = await doGo('jeu');
    if (res) {
      setGoFeedback(res);
      setTimeout(() => setGoFeedback(null), 3000);
    }
  };

  // Deux collections distinctes : la setlist est une VUE ordonnée (le flux
  // du show), les layers sont des slots ad-hoc joués en parallèle.
  const setlistSlots = setlistOrder
    .map((id) => moveSlots.find((s) => s.id === id))
    .filter(Boolean) as typeof moveSlots;
  const layerSlots = moveSlots.filter((s) => !setlistOrder.includes(s.id));

  // Pad jeu — SlotTile + badges source-de-contrôle (P/H/S). L'attention
  // est un geste OBJET (menu objet radar/3D/tracks) — pas pad : les
  // couvertures se recoupent et « seul ce slot bouge » serait faux.
  // objectStates est keyed par obj_index : trackId → indexOf(manualOscIds).
  const srcOf = (trackId: number) => objectStates[manualOscIds.indexOf(trackId)];
  const soloId =
    soloSavedIds.length > 0 ? (moveSlots.find((s) => s.movementId)?.id ?? null) : null;
  const renderPad = (slot: (typeof moveSlots)[number], big = false) => {
    const isPlaying = !!slot.movementId || pendingPlays.includes(slot.id);
    const oscNum = slot.oscIndex || moveSlots.indexOf(slot) + 1;
    const parkedTracks = slot.trackIds.filter((t) => srcOf(t) === 'park');
    const heldTracks = slot.trackIds.filter((t) => srcOf(t) === 'hold');
    // « You are holding this object » — la reprise manuelle et le tracking
    // doivent se lire sur le pad (étude B : indicateur de position manuelle).
    const manualTracks = slot.trackIds.filter((t) => srcOf(t) === 'manual');
    const psnTracks = slot.trackIds.filter((t) => srcOf(t) === 'psn');
    return (
      <SlotTile
        key={slot.id}
        slot={slot}
        oscNum={oscNum}
        density="pad"
        big={big}
        isPlaying={isPlaying}
        scoreDriven={scoreDriven.has(slot.id)}
        isSolo={soloId === slot.id}
        canSolo={playingCount > 1}
        parkedTracks={parkedTracks}
        heldTracks={heldTracks}
        manualTracks={manualTracks}
        psnTracks={psnTracks}
        fadeState={slotFades[slot.id]}
        isSelected={editingSlotId === slot.id}
        onSelect={() => selectSlotForEditing(editingSlotId === slot.id ? null : slot.id)}
        onPlay={() => doSlotById(slot.id, 'pad')}
        onStop={() => doSlotStopById(slot.id, 'pad')}
        onSolo={() => (soloId === slot.id ? doUnsolo() : doSolo(oscNum))}
        onContextMenu={(e) => {
          e.preventDefault();
          setPadMenu({ x: e.clientX, y: e.clientY, slotId: slot.id });
        }}
      />
    );
  };

  // Row partagée setlist/layers — même interactions (tap = params, ▶/■ = layer)
  const renderSlotRow = (slot: (typeof moveSlots)[number], showSetlistAdd = false) => {
    const isPlaying = !!slot.movementId || pendingPlays.includes(slot.id);
    const isSelected = editingSlotId === slot.id;
    const setlistIdx = setlistOrder.indexOf(slot.id);
    const oscNum = slot.oscIndex || moveSlots.indexOf(slot) + 1;
    return (
      <SlotTile
        key={slot.id}
        slot={slot}
        oscNum={oscNum}
        density="row"
        isPlaying={isPlaying}
        isSelected={isSelected}
        isCurrentSetlist={setlistIdx === currentSetlistIndex}
        isNextSetlist={setlistIdx === currentSetlistIndex + 1 || (currentSetlistIndex < 0 && setlistIdx === 0)}
        canSolo={playingCount > 1}
        showSetlistAdd={showSetlistAdd}
        onPlay={() => doSlotById(slot.id, 'pad')}
        onStop={() => doSlotStopById(slot.id, 'pad')}
        onSolo={() => doSolo(oscNum)}
        onSelect={() => selectSlotForEditing(isSelected ? null : slot.id)}
        onAddToSetlist={() => addToSetlist(slot.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          setPadMenu({ x: e.clientX, y: e.clientY, slotId: slot.id });
        }}
      />
    );
  };

  return (
    <div className="live-mode flex-1 flex flex-col overflow-hidden bg-stagespace-bg">
      {/* ═══ Top bar — contexte setlist + transport ═══
          Les métriques moteur (FPS/OSC/CPU) vivent dans la StatusBar
          partagée en bas — ici on ne garde que le contexte du show. */}
      <div className="h-16 flex items-center gap-4 px-4 border-b border-stagespace-border bg-stagespace-panel flex-shrink-0">
        {/* Chrome de surface — identité + détachement de CETTE vue
            (même pattern que le header Conduite). Séparé des contrôles
            show : ce n'est pas une action de jeu. */}
        {!detached && (
          <>
            <div className="flex items-center gap-2 flex-shrink-0">
              <span className="text-gray-500 text-[10px] uppercase tracking-widest">Jeu</span>
              <button
                onClick={() => detachWindow('run', 'STAGESPACE — Run', 1200, 760)}
                className="px-2 py-1 rounded bg-gray-800 hover:bg-gray-700 text-gray-400 hover:text-white text-xs font-bold transition-colors active:scale-95"
                title="Detach this surface (pads + radar) into a dedicated window"
              >
                ⧉
              </button>
            </div>
            <div className="w-px h-8 bg-stagespace-border flex-shrink-0" />
          </>
        )}
        <div className="flex items-center gap-2.5">
          <div
            className={`w-4 h-4 rounded-full ${
              playingCount > 0 ? 'bg-stagespace-live animate-pulse' : 'bg-stagespace-dim'
            }`}
          />
          <span className="text-white text-lg font-black tabular-nums tracking-wide">
            {playingCount > 0 ? `${playingCount} LIVE` : 'IDLE'}
          </span>
          {orphanCount > 0 && (
            <button
              onClick={() => {
                const n = useGraphStore.getState().reattachOrphanMovements();
                if (n > 0) toast.success(`${n} orphan move(s) re-attached — pads control them again`);
              }}
              className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${STATUS_TONES.warning} hover:brightness-125 cursor-pointer transition-colors`}
              title={`${orphanCount} orphan movement(s) running — click to re-attach them as shell slots (stop control regained). STOP ALL also clears.`}
            >
              +{orphanCount} ⚠ re-attach
            </button>
          )}
        </div>

        <div className="w-px h-8 bg-stagespace-border" />

        {/* Contexte show — cue courante/suivante + feedback GO. La
            position setlist n/m vit dans le bouton SETLIST GO : un seul
            endroit pour l'avancement, pas deux 'SETLIST' dans la barre. */}
        {/* overflow-hidden — garantie dure : sans elle, un enfant en
            flex-shrink-0 déborde du conteneur rétréci et se peint SOUS
            les boutons PLAY/SETLIST (peints après dans le DOM). Et les
            enfants variables ne portent pas flex-shrink-0 : la troncature
            doit pouvoir s'engager au lieu de déborder. */}
        <div className="flex items-center gap-3 min-w-0 flex-1 overflow-hidden">
          {isRecalling && (
            <span className="text-stagespace-tracking text-xs font-bold animate-pulse flex-shrink-0">
              RECALLING…
            </span>
          )}
          {cues.length > 0 && (
            <span
              className="text-xs flex items-baseline gap-1 min-w-0"
              title="Current cue / next cue (armed)"
            >
              <span className="text-gray-500 uppercase flex-shrink-0">Cue</span>
              <span className="text-stagespace-conduite font-semibold truncate">{cueLabel(curCue, currentCueIndex)}</span>
              <span className="text-gray-500 flex-shrink-0">→</span>
              <span className="text-gray-400 truncate">{nextCue ? cueLabel(nextCue, nextCueIndex) : '—'}</span>
            </span>
          )}
          <ScoreProgress />
          {/* ⏺ REC — toggle persistant de la prise score, là où le busking
              se joue. Punch-out découplé : le transport survit (on n'arrête
              pas la musique pour arrêter de capter). */}
          <RecIndicator />
          {goFeedback && (
            <span
              className={`text-sm font-bold animate-pulse truncate ${
                goFeedback.ok ? 'text-stagespace-live' : 'text-stagespace-danger'
              }`}
            >
              {goFeedback.message}
            </span>
          )}
        </div>

        {/* PLAY/STOP — transport du slot armé (tap dans la liste).
            Symétrique au GO : GO avance la setlist, PLAY démarre ou
            stoppe le move sélectionné — sans gros bouton, jouer un layer
            demandait de viser un ▶ de 36px dans une rangée. (Space) */}
        <button
          onClick={() => {
            if (!armedSlot) return;
            if (armedPlaying) doSlotStopById(armedSlot.id, 'transport');
            else doSlotById(armedSlot.id, 'transport');
          }}
          disabled={!armedSlot}
          className={`px-6 py-2.5 rounded-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed active:scale-95 text-left min-w-[140px] ${
            armedPlaying
              ? 'bg-stagespace-danger hover:opacity-90 text-white'
              : 'bg-stagespace-live hover:opacity-90 text-gray-950'
          }`}
          title={armedSlot
            ? `${armedPlaying ? 'Stop' : 'Play'} "${armedSlot.name}" — layered, other moves keep playing (Space)`
            : 'Tap a move in the list to arm it, then play/stop it here (Space)'}
        >
          <div className="text-lg font-black leading-tight">
            {armedPlaying ? 'STOP ■' : 'PLAY ▶'}
          </div>
          <div className={`text-xs font-medium truncate leading-tight ${armedPlaying ? 'text-white/80' : 'text-gray-950/70'}`}>
            {armedSlot ? armedSlot.name : 'tap a move'}
          </div>
        </button>

        {/* SETLIST GO — crossfade vers le prochain move de la setlist.
            Teal partout (Jeu + Conduite) : l'opérateur apprend une seule
            fois « teal = avance la setlist », jamais confondu avec le
            vert CUE GO (recall = tue la scène). */}
        <button
          onClick={handleGO}
          disabled={!nextSetlistSlotId}
          className="px-6 py-2.5 bg-stagespace-target hover:opacity-90 text-gray-950 rounded-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed active:scale-95 text-left min-w-[160px]"
          title="SETLIST GO — crossfade to the next move, layers keep playing (Enter). Cue recall (kills the scene) = Shift+Enter or Conduite"
        >
          <div className="text-lg font-black leading-tight">SETLIST ▶</div>
          <div className="text-xs font-medium text-gray-950/70 truncate leading-tight">
            {currentSetlistIndex + 1}/{setlistOrder.length} · {nextSetlistSlot ? nextSetlistSlot.name : 'end of setlist'}
          </div>
        </button>
        {tcChaseEnabled && (
          <span
            className={`font-mono text-xs px-1.5 py-0.5 rounded border flex-shrink-0 ${
              tcActive ? 'border-stagespace-live/40 text-stagespace-live' : 'border-gray-600 text-gray-500'
            }`}
            title={tcActive ? 'Timecode rolling (chase on)' : 'TC lost — no message for >1s'}
          >
            {tcActive ? tc : 'TC lost'}
          </span>
        )}
        {/* ─── Cluster sécurité — master à droite ─── */}
        <div className="w-px h-8 bg-stagespace-border flex-shrink-0" />
        {consoleAge !== null && (
          <StatusChip
            variant={consoleAge < 5 ? 'live' : 'dim'}
            className="flex-shrink-0"
            title={consoleAge < 5 ? 'Console connected — last OSC show-control command' : `Console idle — last command ${consoleAge.toFixed(0)}s ago`}
          >
            CONSOLE {consoleAge < 5 ? '●' : '○'}
          </StatusChip>
        )}
        <OscArmToggle size="lg" />
        <PanicButton size="lg" />
      </div>

      {/* ═══ Strip gestes — les gestes du jeu (spatial, attention
          release) + les actions de secours ex-busking (unsolo/stop all). ═══ */}
      <div className="flex gap-3 px-4 py-2 border-b border-stagespace-border flex-shrink-0 items-stretch">
        <div className="flex-1">
          <GestureStrip />
        </div>
        {getSoloRestoreIds().length > 0 && (
          <button
            onClick={() => doUnsolo()}
            className="px-4 rounded-lg bg-stagespace-warning/70 hover:bg-stagespace-warning text-gray-950 text-xs font-bold active:scale-95"
            title={`UNSOLO — replays the ${getSoloRestoreIds().length} slots stopped by the solo`}
          >
            UNSOLO
          </button>
        )}
        {playingCount > 0 && (
          <button
            onClick={() => doStop()}
            className="px-4 rounded-lg bg-stagespace-danger/70 hover:bg-stagespace-danger text-white text-xs font-bold active:scale-95"
            title="Stop all moves with fade — less brutal than PANIC (renderer stays armed)"
          >
            STOP ALL
          </button>
        )}
      </div>

      {/* ═══ Corps : setlist | canvas ═══ */}
      <div className="flex-1 flex overflow-hidden">
        {/* Colonne gauche : tabs SETLIST | CUES — chacune toute la hauteur */}
        <div className="w-80 flex-shrink-0 border-r border-stagespace-border flex flex-col bg-stagespace-panel min-h-0">
          {/* Strip unifié — même TabPanel que l'atelier : un seul langage
              de chrome dans l'app (UX-021 — uppercase bold, compteurs,
              ARIA tablist + navigation clavier partout). */}
          <TabPanel
            defaultTab="cues"
            tabs={[
              {
                id: 'setlist',
                label: `Setlist ${setlistSlots.length || ''}`,
                content: (
          <div className="h-full overflow-y-auto min-h-0">
            <div className="px-3 py-2 text-gray-400 text-xs uppercase tracking-wider border-b border-stagespace-border flex items-center justify-between">
              <span>Setlist — GO advances · drag rows to reorder</span>
              {/* "+ Move" masqué en fenêtre détachée — créer un slot y
                  serait non persisté (read-only storage) et divergerait
                  de la fenêtre principale. L'édition vit à l'atelier. */}
              {!detached && (
                <button
                  onClick={() => {
                    addMoveSlot();
                    const ms = useGraphStore.getState().moveSlots; const last = ms[ms.length - 1];
                    if (last) addToSetlist(last.id);
                  }}
                  className="px-1.5 py-0.5 rounded text-[10px] text-stagespace-tracking hover:bg-stagespace-tracking/30 hover:text-white transition-colors normal-case"
                  title="New move added to the setlist"
                >
                  + Move
                </button>
              )}
            </div>
            <div ref={setlistRowsRef} className="relative">
              {setlistSlots.map((slot) => (
                <div
                  key={slot.id}
                  data-setlist-row={slot.id}
                  onPointerDown={(e) => {
                    // Pas de drag depuis un bouton (transport/solo/…) —
                    // le geste part du corps de la rangée (nom/tracks).
                    if ((e.target as HTMLElement).closest('button')) return;
                    if (e.button === 0) setlistDragPending.current = { slotId: slot.id, x: e.clientX, y: e.clientY };
                  }}
                  onClickCapture={(e) => {
                    // Capture — le drop d'un drag produit un clic résiduel
                    // qui ne doit pas atteindre le onSelect de la rangée.
                    if (suppressRowClick.current) {
                      suppressRowClick.current = false;
                      e.stopPropagation();
                      e.preventDefault();
                    }
                  }}
                  className={setlistDrag?.slotId === slot.id ? 'opacity-40' : ''}
                >
                  {renderSlotRow(slot)}
                </div>
              ))}
              {setlistDrag?.bar && (
                <div
                  className="absolute left-0 h-0.5 rounded bg-stagespace-target pointer-events-none z-20"
                  style={{ top: setlistDrag.bar.y - 1, width: setlistDrag.bar.w }}
                />
              )}
            </div>
            {setlistSlots.length === 0 && moveSlots.length > 0 && (
              <div className="px-3 py-4">
                <EmptyState size="sm" title="Empty setlist" hint="+ Move creates one, or use → on a layer." />
              </div>
            )}
            {layerSlots.length > 0 && (
              <>
                <div className="px-3 py-2 text-gray-400 text-xs uppercase tracking-wider border-b border-stagespace-border">
                  Layers — <Play size={9} className="inline -mt-0.5" /> plays in parallel
                </div>
                {layerSlots.map((slot) => renderSlotRow(slot, true))}
              </>
            )}
            {moveSlots.length === 0 && (
              <div className="px-3 py-4">
                <EmptyState
                  title="No moves yet"
                  hint="A circular trajectory on all tracks — press Space or ▶ to launch it, Enter/GO to advance the setlist."
                  actionLabel="+ Create your first move"
                  onAction={() => {
                    addMoveSlot();
                    const ms = useGraphStore.getState().moveSlots; const last = ms[ms.length - 1];
                    if (last) addToSetlist(last.id);
                  }}
                />
              </div>
            )}
          </div>
                ),
              },
              {
                id: 'cues',
                label: `Cues ${cues.length || ''}`,
                content: (
                  <div className="h-full flex flex-col">
                    {/* readonly masque les gestes dangereux (delete/recall-
                        par-erreur) ; canStore garde « ★ Store » : capturer
                        une cue ne mute pas la scène — sauf en fenêtre
                        détachée où le storage est read-only. */}
                    <CuelistPanel readonly canStore={!detached} />
                  </div>
                ),
              },
              {
                id: 'poses',
                label: `Poses ${posesCount || ''}`,
                content: (
                  // contenu du show au même titre que setlist/cues — le
                  // même composant sert l'atelier (tab) et cette colonne.
                  <div className="h-full flex flex-col">
                    <PosesPanel />
                  </div>
                ),
              },
            ]}
          />
        </div>

        {/* Centre — l'instrument : pads permanents (ex-busking, la
            surface EST le jeu) ou canvas 3D via toggle, + radar. */}
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="flex items-center gap-2 px-3 py-1 border-b border-stagespace-border flex-shrink-0">
            <button
              onClick={() => setCenterView('pads')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${centerView === 'pads' ? 'bg-stagespace-accent text-gray-950' : 'text-gray-500 hover:text-gray-300'}`}
            >
              Pads
            </button>
            <button
              onClick={() => setCenterView('poses')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${centerView === 'poses' ? 'bg-stagespace-target text-gray-950' : 'text-gray-500 hover:text-gray-300'}`}
            >
              Poses
            </button>
            <button
              onClick={() => setCenterView('3d')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${centerView === '3d' ? 'bg-stagespace-accent text-gray-950' : 'text-gray-500 hover:text-gray-300'}`}
            >
              3D
            </button>
            {centerView === 'pads' && (
              <>
                <div className="w-px h-4 bg-stagespace-border mx-1" />
                <button
                  onClick={() => { setReorgMode(!reorgMode); setPadDrag(null); }}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${reorgMode ? 'bg-stagespace-target text-gray-950' : 'text-gray-500 hover:text-gray-300'}`}
                  title={reorgMode
                    ? 'Done — back to playing (Esc)'
                    : 'Rearrange the pad wall — spatial muscle memory, independent of the setlist order'}
                >
                  {reorgMode ? '✓ done' : '⇄ arrange'}
                </button>
                {reorgMode && (
                  <span className="text-[9px] text-stagespace-target/80 uppercase tracking-wide">
                    drag pads to reorder — firing suspended — Esc to finish
                  </span>
                )}
              </>
            )}
          </div>
          {/* Scene3D reste MONTÉ en permanence (hidden quand pads) —
              le ternaire détruisait le contexte WebGL à chaque bascule
              (perte caméra, positions, marqueurs .hol, re-init). Même
              pattern que focusActive dans App.tsx. */}
          <div className={`flex-1 min-h-0 ${centerView === '3d' ? '' : 'hidden'}`}>
            <Scene3D width="100%" height="100%" />
          </div>
          {centerView === 'poses' && <PosePadWall />}
          {centerView === 'pads' && (
            <div ref={padGridRef} className={`relative flex-1 overflow-y-auto p-3 grid gap-3 auto-rows-min content-start ${
              moveSlots.length > 12 ? 'grid-cols-4' : moveSlots.length > 6 ? 'grid-cols-3' : 'grid-cols-2'
            }`}>
              {moveSlots.map((slot, i) => (
                <div key={slot.id} data-pad-cell className={`relative ${padDrag?.slotId === slot.id ? 'opacity-30' : ''}`}>
                  {renderPad(slot)}
                  {reorgMode && (
                    <div
                      className="absolute inset-0 z-10 cursor-grab active:cursor-grabbing rounded border border-dashed border-stagespace-target/40 hover:border-stagespace-target"
                      title="drag to rearrange"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        setPadDrag({ slotId: slot.id, targetIndex: i, bar: null });
                      }}
                    />
                  )}
                </div>
              ))}
              {padDrag?.bar && (
                <div
                  className="absolute w-1 rounded bg-stagespace-target pointer-events-none z-20"
                  style={{ left: padDrag.bar.x - 2, top: padDrag.bar.y, height: padDrag.bar.h }}
                />
              )}
              {moveSlots.length === 0 && (
                <div className="col-span-4 py-16">
                  <EmptyState title="No slots" hint="Create moves to fill the pads." />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Radar — positions réellement émises + grab & throw. */}
        <div className="w-64 flex-shrink-0 border-l border-stagespace-border bg-gray-900/50 p-2 flex flex-col">
          <div className="text-[10px] text-gray-500 uppercase tracking-widest mb-1 flex items-center justify-between">
            <span className="flex-shrink-0">radar</span>
            {/* Sélecteur de vue — dans le header, jamais par-dessus la
                zone cliquable du radar. */}
            <span className="flex items-center gap-1">
              {(['top', 'front', 'side'] as RadarView[]).map((v) => (
                <button
                  key={v}
                  onClick={() => setRadarView(v)}
                  className={`px-1.5 py-0.5 text-[9px] rounded normal-case tracking-normal transition-colors ${
                    radarView === v
                      ? 'bg-stagespace-accent text-gray-950'
                      : 'bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-white'
                  }`}
                >
                  {v}
                </button>
              ))}
              <span className="normal-case text-gray-600 ml-1">drag = throw</span>
            </span>
          </div>
          <Radar2D view={radarView} />
        </div>
      </div>

      {/* ═══ Bottom : chips live + drawer params ═══ */}
      <LiveDrawer />

      {/* MEN-07 — menu contextuel pad/slot (C17). Verbes sûrs
          uniquement : la destruction structurelle reste à l'Atelier
          (doctrine surface live de l'en-tête). */}
      {padMenu && (() => {
        const slot = moveSlots.find((sl) => sl.id === padMenu.slotId);
        if (!slot) return null;
        const isPlaying = !!slot.movementId || pendingPlays.includes(slot.id);
        const inSetlist = setlistOrder.includes(slot.id);
        const oscNum = slot.oscIndex || moveSlots.indexOf(slot) + 1;
        return (
          <PadContextMenu
            x={padMenu.x}
            y={padMenu.y}
            slotName={slot.name}
            oscNum={oscNum}
            isPlaying={isPlaying}
            inSetlist={inSetlist}
            onClose={() => setPadMenu(null)}
            onPlay={() => doSlotById(slot.id, 'pad')}
            onStop={() => doSlotStopById(slot.id, 'pad')}
            onInspect={() => selectSlotForEditing(slot.id)}
            onToggleSetlist={() =>
              inSetlist ? removeFromSetlist(slot.id) : addToSetlist(slot.id)
            }
            onDuplicate={() => duplicateMoveSlot(slot.id)}
          />
        );
      })()}

      {/* Dock console — ligne de commande + pavé/programmer rétractable (COMMAND D1) */}
      <CommandDock />

    </div>
  );
};

export default PerformView;

