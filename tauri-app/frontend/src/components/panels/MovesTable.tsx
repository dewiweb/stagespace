import React from 'react';
import { formatTrackIds } from '../../utils/trackIds';
import { Play, Square, Pencil, Star, MoreHorizontal } from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import { doGo, doSlotById, doSlotStopById } from '../../utils/liveActions';
import { useMoveEditorStore } from '../../store/useMoveEditorStore';
import { SHAPE_PRESETS } from '../../utils/shapePresets';
import { PresetBrowser } from './PresetBrowser';
import { detectSlotPreset } from '../../utils/detectPreset';
import { useModalGuardOn } from '../../utils/modalGuard';
import Modal from '../ui/Modal';
import EmptyState from '../ui/EmptyState';
import ConfirmModal from '../ui/ConfirmModal';
import ContextMenu, { type ContextMenuItem } from '../ui/ContextMenu';
import { TrackGrid } from '../TrackGrid';

/// MovesTable — la table des moves (concept unifié)
/// Tout est un Move. Certains moves sont dans la setlist (l'ordre du spectacle).
///
/// Workflow:
///   1. "+ Move" → nouveau slot (template + tracks)
///   2. Configurer template + tracks + transform
///   3. ▶ Play → lance ce move (live, parallèle possible)
///   4. ★ Add to setlist → ajoute à l'ordre du spectacle
///   5. GO → stoppe les moves actifs + lance le prochain move de la setlist
export default function MovesTable() {
  // Sélecteurs granulaires — pas de full-store subscribe (movementPositions
  // écrit à 60fps re-renderait toute la table).
  const moveSlots = useGraphStore((s) => s.moveSlots);
  const addMoveSlot = useGraphStore((s) => s.addMoveSlot);
  const removeMoveSlot = useGraphStore((s) => s.removeMoveSlot);
  const duplicateMoveSlot = useGraphStore((s) => s.duplicateMoveSlot);
  const renameMoveSlot = useGraphStore((s) => s.renameMoveSlot);
  const setSlotTemplate = useGraphStore((s) => s.setSlotTemplate);
  const setSlotTracks = useGraphStore((s) => s.setSlotTracks);
  const toggleSlotPreview = useGraphStore((s) => s.toggleSlotPreview);
  const goAllSlots = useGraphStore((s) => s.goAllSlots);
  const stopAllSlots = useGraphStore((s) => s.stopAllSlots);
  const editSlotGraph = useGraphStore((s) => s.editSlotGraph);
  const saveEditorToSlot = useGraphStore((s) => s.saveEditorToSlot);
  const setlistOrder = useGraphStore((s) => s.setlistOrder);
  const currentSetlistIndex = useGraphStore((s) => s.currentSetlistIndex);
  const addToSetlist = useGraphStore((s) => s.addToSetlist);
  const removeFromSetlist = useGraphStore((s) => s.removeFromSetlist);
  const moveSetlistItem = useGraphStore((s) => s.moveSetlistItem);
  const moveSetlistItemTo = useGraphStore((s) => s.moveSetlistItemTo);
  const holProject = useGraphStore((s) => s.holProject);
  const manualOscIds = useGraphStore((s) => s.manualOscIds);
  const refreshMovements = useGraphStore((s) => s.refreshMovements);
  const editingSlotId = useGraphStore((s) => s.editingSlotId);
  const selectSlotForEditing = useGraphStore((s) => s.selectSlotForEditing);
  const pendingPlays = useGraphStore((s) => s.pendingPlays);

  const showExpert = useMoveEditorStore((s) => s.showExpert);
  const setShowExpert = useMoveEditorStore((s) => s.setShowExpert);

  // Sync initial au montage — le polling est remplacé par le listener
  // active-moves-update dans useGraphStore
  React.useEffect(() => {
    refreshMovements();
  }, [refreshMovements]);


  const playingCount = moveSlots.filter((s) => s.movementId).length;
  const stoppedCount = moveSlots.length - playingCount;

  // Tracks contestées : partagées par ≥2 slots playing. Le MergeRuntime
  // les arbitre selon la stratégie (Settings → Merge) — sans indicateur,
  // un slot perdant semble "ne produire aucun mouvement".
  const contestedBySlot = React.useMemo(() => {
    const trackOwners = new Map<number, string[]>();
    for (const s of moveSlots) {
      if (!s.movementId) continue;
      for (const t of s.trackIds) {
        const owners = trackOwners.get(t) ?? [];
        owners.push(s.id);
        trackOwners.set(t, owners);
      }
    }
    const result = new Map<string, number[]>();
    for (const [track, owners] of trackOwners) {
      if (owners.length > 1) {
        for (const slotId of owners) {
          const list = result.get(slotId) ?? [];
          list.push(track);
          result.set(slotId, list);
        }
      }
    }
    return result;
  }, [moveSlots]);

  // ─── Track Picker (modal inline) ───
  const [editingTracksFor, setEditingTracksFor] = React.useState<string | null>(null);
  const [tempTrackIds, setTempTrackIds] = React.useState<number[]>([]);

  // TrackInfos pour la TrackGrid du picker — même construction que
  // LiveDrawer (couleurs/noms du .hol, fallback IDs manuels).
  const pickerTrackInfos = React.useMemo(
    () =>
      holProject?.tracks.length
        ? holProject.tracks.map((t) => ({ id: t.id, name: t.name, color: t.color, position: t.position }))
        : manualOscIds.map((id) => ({ id, name: `#${id}` })),
    [holProject, manualOscIds],
  );

  const openTrackPicker = (slotId: string, currentTracks: number[]) => {
    setEditingTracksFor(slotId);
    setTempTrackIds([...currentTracks]);
  };
  const confirmTrackPicker = () => {
    if (editingTracksFor) {
      setSlotTracks(editingTracksFor, tempTrackIds);
    }
    setEditingTracksFor(null);
  };

  // ─── Template Picker (dropdown inline) ───
  const [editingTemplateFor, setEditingTemplateFor] = React.useState<string | null>(null);

  // ─── Rename (input inline) ───
  const [renamingId, setRenamingId] = React.useState<string | null>(null);
  const [tempName, setTempName] = React.useState('');

  // ─── UX-020 — menus de la ligne (overflow ⋯ + position setlist) ───
  // Les verbes secondaires (duplicate/delete/preview/hot-swap) ne sont
  // plus inline : ils vivent dans le menu ⋯, partagé avec le clic-droit
  // (pattern MEN — l'entité « parle » partout pareil). Le transform-modal
  // est supprimé : l'inspecteur édite les MÊMES données (write-through
  /// vers slot.macros) — la ligne n'a pas à dupliquer l'éditeur.
  const [overflowMenuFor, setOverflowMenuFor] = React.useState<{ x: number; y: number; slot: (typeof moveSlots)[number] } | null>(null);
  const [setlistMenuFor, setSetlistMenuFor] = React.useState<{ x: number; y: number; slot: (typeof moveSlots)[number] } | null>(null);

  // Bloque les raccourcis live (Esc=panic, Space, Enter, Backspace) tant
  // qu'un éditeur inline est ouvert. Les pickers tracks/transform utilisent
  // le composant Modal qui s'enregistre lui-même dans la stack — seuls
  // le rename et le template picker (inline) passent par ce guard.
  const anyModalOpen = editingTemplateFor !== null || renamingId !== null;
  useModalGuardOn(anyModalOpen, () => {
    // Ordre = priorité de fermeture si plusieurs états sont empilés
    if (renamingId !== null) setRenamingId(null);
    else if (editingTemplateFor !== null) setEditingTemplateFor(null);
  });

  // ─── GO feedback ───
  const [goFeedback, setGoFeedback] = React.useState<{ ok: boolean; message: string } | null>(null);
  // Confirmation avant delete — le slot contient graphe+tracks+transform, non
  // récupérable (l'undo ne couvre pas removeMoveSlot).
  const [pendingDeleteSlot, setPendingDeleteSlot] = React.useState<{ id: string; name: string } | null>(null);
  // Menu clic-droit sur une ligne — Duplicate/Delete (édition).
  const [slotCtxMenu, setSlotCtxMenu] = React.useState<{ x: number; y: number; slot: (typeof moveSlots)[number] } | null>(null);

  // Setlist info
  const nextSetlistSlotId = currentSetlistIndex >= 0 && currentSetlistIndex + 1 < setlistOrder.length
    ? setlistOrder[currentSetlistIndex + 1]
    : setlistOrder.length > 0 && currentSetlistIndex < 0
      ? setlistOrder[0]
      : null;
  const nextSetlistSlot = nextSetlistSlotId ? moveSlots.find((s) => s.id === nextSetlistSlotId) : null;

  const handleGO = async () => {
    // Couche action (doGo) — même chemin que PerformView et le clavier :
    // la capture rehearsal ne dépend plus du geste (souris ou touche).
    const res = await doGo('atelier');
    if (res) {
      setGoFeedback(res);
      setTimeout(() => setGoFeedback(null), 3000);
    }
  };

  /// UX-020 — verbes secondaires du slot, partagés entre le menu overflow ⋯
  /// et le clic-droit (même liste, même ordre — l'opérateur retrouve le verbe
  /// au même endroit quel que soit le geste).
  const slotMenuItems = (slot: (typeof moveSlots)[number]): ContextMenuItem[] => {
    const isPlaying = !!slot.movementId || pendingPlays.includes(slot.id);
    const isInSetlist = setlistOrder.includes(slot.id);
    return [
      {
        label: slot.isPreview ? 'Switch to Live (OSC out)' : 'Switch to Preview (no OSC out)',
        disabled: isPlaying,
        title: isPlaying ? 'Preview/Live locked while playing — stop the move first' : undefined,
        onClick: () => toggleSlotPreview(slot.id),
      },
      { label: 'Duplicate', onClick: () => duplicateMoveSlot(slot.id) },
      ...(isPlaying
        ? [{ label: 'Apply edited graph to the running move (hot-swap)', onClick: () => saveEditorToSlot(slot.id) }]
        : []),
      { separator: true as const },
      isInSetlist
        ? { label: 'Remove from setlist', onClick: () => removeFromSetlist(slot.id) }
        : { label: 'Add to setlist', onClick: () => addToSetlist(slot.id) },
      { separator: true as const },
      {
        label: 'Delete…',
        danger: true,
        onClick: () => setPendingDeleteSlot({ id: slot.id, name: slot.name }),
      },
    ];
  };

  /// Menu du badge de position setlist — la place dans l'ordre du spectacle
  /// s'édite ici (pas de DnD en Atelier : le drag-reorder vit dans la
  /// surface Jeu, là où l'ordre se répète).
  const setlistMenuItems = (slot: (typeof moveSlots)[number]): ContextMenuItem[] => {
    const idx = setlistOrder.indexOf(slot.id);
    const last = idx === setlistOrder.length - 1;
    return [
      { label: 'Move up', disabled: idx <= 0, onClick: () => moveSetlistItem(idx, 'up') },
      { label: 'Move down', disabled: last, onClick: () => moveSetlistItem(idx, 'down') },
      { separator: true as const },
      { label: 'Move to top', disabled: idx <= 0, onClick: () => moveSetlistItemTo(slot.id, 0) },
      { label: 'Move to end', disabled: last, onClick: () => moveSetlistItemTo(slot.id, setlistOrder.length - 1) },
      { separator: true as const },
      { label: 'Remove from setlist', onClick: () => removeFromSetlist(slot.id) },
    ];
  };

  return (
    <div className="h-full flex flex-col bg-stagespace-panel">
      {/* ═══ Header ═══ */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-stagespace-border flex-shrink-0">
        <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-stagespace-accent to-stagespace-info flex items-center justify-center flex-shrink-0">
          <span className="text-white text-xs font-bold">MV</span>
        </div>
        <h3 className="text-white font-semibold text-sm">Moves</h3>
        <div className="flex-1" />
        {moveSlots.length > 0 && (
          <span className="text-xs font-mono text-gray-500">
            {playingCount > 0 && <span className="text-stagespace-live">{playingCount} live</span>}
            {playingCount > 0 && stoppedCount > 0 && <span className="text-gray-400"> / </span>}
            {stoppedCount > 0 && <span className="text-gray-400">{stoppedCount} ready</span>}
          </span>
        )}
      </div>

      {/* ═══ Toolbar ═══ */}
      <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-stagespace-border flex-shrink-0">
        <button
          onClick={addMoveSlot}
          className="px-2 py-1 bg-stagespace-accent/15 hover:bg-stagespace-accent/25 text-stagespace-accent text-xs rounded font-medium transition-colors border border-stagespace-accent/40"
          title="Add a move to the setlist"
        >
          + Move
        </button>
        {moveSlots.length > 0 && (
          <>
            <button
              onClick={goAllSlots}
              disabled={stoppedCount === 0}
              className="px-2 py-1 bg-stagespace-live/15 hover:bg-stagespace-live/25 text-stagespace-live text-xs rounded font-medium transition-colors border border-stagespace-live/40 disabled:opacity-30 disabled:cursor-not-allowed"
              title="Launch all stopped moves"
            >
              ▶ GO All
            </button>
            <button
              onClick={stopAllSlots}
              disabled={playingCount === 0}
              className="px-2 py-1 bg-stagespace-danger/15 hover:bg-stagespace-danger/25 text-stagespace-danger text-xs rounded font-medium transition-colors border border-stagespace-danger/40 disabled:opacity-30 disabled:cursor-not-allowed"
              title="Stop all active moves"
            >
              ■ Stop All
            </button>
          </>
        )}
      </div>

      {/* ═══ Barre GO (setlist du spectacle) ═══ */}
      {setlistOrder.length > 0 && (
        <div className="px-3 py-2 border-b border-stagespace-border flex-shrink-0 bg-gray-900/40">
          <div className="flex items-center justify-between mb-1">
            <span className="text-gray-400 text-xs uppercase tracking-wider">Setlist</span>
            <span className="text-gray-400 text-xs font-mono">
              {currentSetlistIndex + 1 >= 0 ? `${currentSetlistIndex + 1}/${setlistOrder.length}` : `0/${setlistOrder.length}`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <div className="text-white text-xs font-semibold truncate">
                {nextSetlistSlot?.name ?? '— (end of setlist)'}
              </div>
              {nextSetlistSlot && (
                <div className="text-gray-500 text-xs">
                  {nextSetlistSlot.trackIds.length} tracks · fade {nextSetlistSlot.fadeDuration.toFixed(1)}s
                </div>
              )}
            </div>
            <button
              onClick={handleGO}
              disabled={!nextSetlistSlotId}
              className="px-4 py-2 bg-stagespace-target hover:opacity-90 text-gray-950 text-sm font-bold rounded transition-colors disabled:opacity-30 disabled:cursor-not-allowed active:scale-95"
              title="GO: advance to the next move in the setlist (crossfade) — Enter. RECALL cue = Shift+Enter."
            >
              GO ▶
            </button>
          </div>
          {goFeedback && (
            <div className={`text-xs mt-1 text-center animate-pulse ${goFeedback.ok ? 'text-stagespace-live' : 'text-stagespace-danger font-bold'}`}>
              {goFeedback.message}
            </div>
          )}
        </div>
      )}

      {/* ═══ Table ═══ — overflow-x : la table demande ~500px ; un
          panneau resserré scrolle horizontalement plutôt que d'étouffer
          les colonnes Actions/Set. */}
      <div className="flex-1 overflow-auto min-h-0">
        {moveSlots.length === 0 ? (
          <div className="px-4 py-4">
            <EmptyState
              title="No move configured"
              hint="A move = a template + tracks. Click + Move to create one — several can run in parallel."
              actionLabel="+ Create the first move"
              onAction={addMoveSlot}
            />
          </div>
        ) : (
          <div className="flex flex-col">
            {moveSlots.map((slot, idx) => {
              const isPlaying = !!slot.movementId || pendingPlays.includes(slot.id);
              // Le template affiché suit le graphe réel, pas `templateId`
              // (métadonnée figée — un graphe édité après coup diverge du
              // preset d'origine). Fallback templateId pour les vieux
              // slots sans graphJson.
              const detected = detectSlotPreset(slot.graphJson);
              const preset = slot.graphJson?.nodes?.length
                ? detected
                : SHAPE_PRESETS.find((p) => p.id === slot.templateId);
              const isEditing = editingSlotId === slot.id;
              const setlistIdx = setlistOrder.indexOf(slot.id);
              const isInSetlist = setlistIdx >= 0;
              const isCurrentSetlist = setlistIdx === currentSetlistIndex;

              return (
                <div
                  key={slot.id}
                  data-slot-row
                  onClick={() => selectSlotForEditing(slot.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setSlotCtxMenu({ x: e.clientX, y: e.clientY, slot });
                  }}
                  className={`border-b border-gray-800/40 transition-colors cursor-pointer ${
                    isEditing ? 'bg-stagespace-accent/10 ring-1 ring-inset ring-stagespace-accent/50' :
                    isPlaying ? 'bg-stagespace-live/10' : 'hover:bg-gray-800/20'
                  }`}
                >
                  {/* ═══ Ligne 1 — identité + verbes primaires ═══
                      Transport, édition graphe, overflow : les seuls verbes
                      inline. Tout le reste est menu ⋯ / clic-droit ou
                      délégué à l'inspecteur (UX-020). */}
                  <div className="flex items-center gap-1.5 px-2 pt-1.5">
                    {/* # — clic pour sélectionner/désélectionner */}
                    <span
                      onClick={(e) => { e.stopPropagation(); selectSlotForEditing(isEditing ? null : slot.id); }}
                      className={`text-xs font-mono w-5 h-5 rounded flex items-center justify-center flex-shrink-0 cursor-pointer ${
                        isPlaying
                          ? (slot.isPreview ? 'bg-slate-700 text-slate-300' : 'bg-stagespace-live/30 text-stagespace-live')
                          : 'bg-gray-800 text-gray-500'
                      }`}
                    >{idx + 1}</span>

                    {/* Nom (éditable au double-clic) — l'info principale de
                        la ligne : elle prend l'espace flexible. */}
                    {renamingId === slot.id ? (
                      <input
                        autoFocus
                        value={tempName}
                        onChange={(e) => setTempName(e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                        onBlur={() => {
                          if (tempName.trim()) renameMoveSlot(slot.id, tempName.trim());
                          setRenamingId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') { if (tempName.trim()) renameMoveSlot(slot.id, tempName.trim()); setRenamingId(null); }
                          if (e.key === 'Escape') setRenamingId(null);
                        }}
                        className="bg-gray-900 text-white text-xs px-1 py-0.5 rounded border border-stagespace-accent/60 flex-1 min-w-0"
                      />
                    ) : (
                      <span
                        onDoubleClick={() => { setRenamingId(slot.id); setTempName(slot.name); }}
                        className="text-white text-xs font-medium cursor-text truncate flex-1 min-w-0"
                        title="Double-click to rename"
                      >
                        {slot.name}
                      </span>
                    )}

                    {isPlaying && (
                      <span
                        className={`text-[10px] px-1 rounded flex-shrink-0 font-bold ${
                          slot.isPreview ? 'bg-slate-800 text-slate-300' : 'bg-stagespace-live/20 text-stagespace-live'
                        }`}
                      >
                        {slot.isPreview ? 'PREV' : 'LIVE'}
                      </span>
                    )}

                    {/* Contrôle setlist unifié — UN seul élément par ligne :
                        ★ hors setlist (ajout en fin), badge de position
                        cliquable dedans (menu : up/down/top/end/remove).
                        Remplace le cluster ▲ n ▼ × — le reordering fin se
                        fait au drag dans la surface Jeu. */}
                    {isInSetlist ? (
                      <button
                        onClick={(e) => { e.stopPropagation(); setSetlistMenuFor({ x: e.clientX, y: e.clientY, slot }); }}
                        className={`flex items-center gap-0.5 text-[10px] font-mono font-bold px-1 rounded flex-shrink-0 transition-colors min-h-6 -my-1 ${
                          isCurrentSetlist
                            ? 'bg-stagespace-live/25 text-stagespace-live'
                            : 'bg-stagespace-target/15 text-stagespace-target hover:bg-stagespace-target/30'
                        }`}
                        title={`Setlist position ${setlistIdx + 1}${isCurrentSetlist ? ' — current move' : ''} — click for position actions`}
                      >
                        <Star size={9} fill="currentColor" />
                        {setlistIdx + 1}
                      </button>
                    ) : (
                      <button
                        onClick={(e) => { e.stopPropagation(); addToSetlist(slot.id); }}
                        className="text-gray-400 hover:text-stagespace-target text-xs flex-shrink-0 transition-colors min-w-6 min-h-6 -my-1 flex items-center justify-center"
                        title="Add to the show setlist"
                      ><Star size={11} /></button>
                    )}

                    {/* Transport — le verbe primaire live */}
                    {isPlaying ? (
                      <>
                        <button
                          onClick={(e) => { e.stopPropagation(); doSlotStopById(slot.id, 'atelier'); }}
                          className="text-stagespace-danger/60 hover:text-stagespace-danger text-xs px-1 rounded hover:bg-stagespace-danger/15 flex-shrink-0 min-w-6 min-h-6 -my-1 flex items-center justify-center"
                          title="Stop with 1s fade"
                        ><Square size={10} /></button>
                        <button
                          onClick={(e) => { e.stopPropagation(); doSlotStopById(slot.id, 'atelier', { hard: true }); }}
                          className="text-stagespace-danger hover:opacity-80 text-xs px-1 rounded hover:bg-stagespace-danger/15 flex-shrink-0 min-w-6 min-h-6 -my-1 flex items-center justify-center"
                          title="Immediate stop"
                        ><Square size={10} fill="currentColor" /></button>
                      </>
                    ) : (
                      <button
                        onClick={(e) => { e.stopPropagation(); doSlotById(slot.id, 'atelier'); }}
                        className={`text-xs px-1.5 rounded hover:bg-stagespace-live/20 font-bold flex-shrink-0 min-w-6 min-h-6 -my-1 flex items-center justify-center ${
                          slot.isPreview ? 'text-slate-400 hover:text-slate-300' : 'text-stagespace-live hover:opacity-80'
                        }`}
                        title={slot.isPreview ? 'Launch in preview (no OSC out)' : 'Launch live (OSC out)'}
                      ><Play size={10} fill="currentColor" /></button>
                    )}

                    {/* Édition graphe — le verbe primaire authoring */}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        editSlotGraph(slot.id);
                        if (!showExpert) setShowExpert(true);
                      }}
                      className={`text-stagespace-accent hover:text-stagespace-info text-xs px-1 rounded hover:bg-stagespace-accent/15 flex-shrink-0 min-w-6 min-h-6 -my-1 flex items-center justify-center ${isEditing ? 'font-bold ring-1 ring-stagespace-accent/50' : ''}`}
                      title="Edit the graph in the node editor"
                    ><Pencil size={10} /></button>

                    {/* Overflow — verbes secondaires (même liste que le
                        clic-droit) */}
                    <button
                      onClick={(e) => { e.stopPropagation(); setOverflowMenuFor({ x: e.clientX, y: e.clientY, slot }); }}
                      className="text-gray-400 hover:text-gray-200 text-xs px-1 rounded hover:bg-gray-700/30 flex-shrink-0 min-w-6 min-h-6 -my-1 flex items-center justify-center"
                      title="More actions"
                    ><MoreHorizontal size={12} /></button>
                  </div>

                  {/* ═══ Ligne 2 — chips de configuration ═══
                      Affichage compact + ouverture du picker concerné ;
                      l'édition détaillée vit à l'inspecteur (mêmes données). */}
                  <div className="flex items-center gap-1.5 px-2 pb-1.5 pl-8 min-w-0">
                    <button
                      onClick={(e) => { e.stopPropagation(); selectSlotForEditing(slot.id); setEditingTemplateFor(slot.id); }}
                      className="text-stagespace-accent hover:text-stagespace-info text-[10px] font-mono px-1.5 py-0.5 rounded bg-stagespace-accent/10 hover:bg-stagespace-accent/20 transition-colors truncate max-w-[45%] min-h-6 -my-0.5 flex items-center"
                      title="Browse the trajectory library"
                    >
                      {preset?.name ?? (slot.graphJson?.nodes?.length ? 'Custom' : slot.templateId)}
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); selectSlotForEditing(slot.id); openTrackPicker(slot.id, slot.trackIds); }}
                      className="text-gray-300 hover:text-white text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-700/40 hover:bg-gray-700/70 transition-colors truncate min-h-6 -my-0.5 flex items-center"
                      title="Choose tracks"
                    >
                      {slot.trackIds.length}tr · {formatTrackIds(slot.trackIds)}
                    </button>
                    {(contestedBySlot.get(slot.id)?.length ?? 0) > 0 && (
                      <span
                        className="text-[10px] font-mono text-stagespace-warning px-1 rounded bg-stagespace-warning/10 truncate"
                        title={`Contested tracks ${contestedBySlot.get(slot.id)!.join(', ')} — shared with another playing move, resolved by merge strategy (Settings → Merge)`}
                      >
                        ⚠ {contestedBySlot.get(slot.id)!.join(',')}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ═══ Track Picker Modal ═══ — même TrackGrid que l'Inspector /
          le drawer Perform, mais la sélection est STAGÉE (tempTrackIds,
          appliquée via setSlotTracks à la confirmation). Sans
          updateAssignment → mode select-only (pas de mode depth : le
          picker règle l'appartenance, la depth se règle à l'Inspector). */}
      {editingTracksFor && (
        <Modal title="Move tracks" onClose={() => setEditingTracksFor(null)}>
          <div className="p-4">
            <TrackGrid
              compact
              tracks={pickerTrackInfos}
              selectedTrackIds={new Set(tempTrackIds)}
              toggleTrackSelection={(tid) =>
                setTempTrackIds((prev) =>
                  prev.includes(tid) ? prev.filter((t) => t !== tid) : [...prev, tid],
                )
              }
              setTrackSelection={setTempTrackIds}
              assignments={moveSlots.find((s) => s.id === editingTracksFor)?.assignments ?? []}
            />
            <div className="flex gap-2 mt-4">
              <button
                onClick={confirmTrackPicker}
                className="flex-1 py-1.5 bg-stagespace-accent hover:opacity-90 text-gray-950 text-xs rounded font-medium"
              >Confirm</button>
              <button
                onClick={() => setEditingTracksFor(null)}
                className="px-4 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-400 text-xs rounded"
              >Cancel</button>
            </div>
          </div>
        </Modal>
      )}

      {/* ═══ Menu clic-droit ligne — Duplicate/Delete ═══ */}
      {slotCtxMenu && (
        <ContextMenu
          x={slotCtxMenu.x}
          y={slotCtxMenu.y}
          header={slotCtxMenu.slot.name}
          onClose={() => setSlotCtxMenu(null)}
          items={slotMenuItems(slotCtxMenu.slot)}
        />
      )}

      {/* ═══ Menu overflow ⋯ — mêmes verbes que le clic-droit (visibles,
          donc découvrables — le clic-droit seul est invisible) ═══ */}
      {overflowMenuFor && (
        <ContextMenu
          x={overflowMenuFor.x}
          y={overflowMenuFor.y}
          header={overflowMenuFor.slot.name}
          onClose={() => setOverflowMenuFor(null)}
          items={slotMenuItems(overflowMenuFor.slot)}
        />
      )}

      {/* ═══ Menu position setlist — la place dans l'ordre du spectacle ═══ */}
      {setlistMenuFor && (
        <ContextMenu
          x={setlistMenuFor.x}
          y={setlistMenuFor.y}
          header={`${setlistMenuFor.slot.name} — setlist`}
          onClose={() => setSetlistMenuFor(null)}
          items={setlistMenuItems(setlistMenuFor.slot)}
        />
      )}

      {/* ═══ Delete confirmation ═══ */}
      {editingTemplateFor && (
        <PresetBrowser
          currentId={moveSlots.find((sl) => sl.id === editingTemplateFor)?.templateId}
          onPick={(presetId) => {
            selectSlotForEditing(editingTemplateFor);
            setSlotTemplate(editingTemplateFor, presetId);
            setEditingTemplateFor(null);
          }}
          onClose={() => setEditingTemplateFor(null)}
        />
      )}
      {pendingDeleteSlot && (
        <ConfirmModal
          title="Delete the move"
          message={
            <>
              Delete <span className="text-white font-semibold">"{pendingDeleteSlot.name}"</span> ?
              <br />
              <span className="text-gray-500">Slot graph, tracks and transform are lost — cannot be recovered.</span>
            </>
          }
          onConfirm={() => {
            removeMoveSlot(pendingDeleteSlot.id);
            setPendingDeleteSlot(null);
          }}
          onCancel={() => setPendingDeleteSlot(null)}
        />
      )}
    </div>
  );
}
