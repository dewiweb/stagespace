import React, { useState } from 'react';
import { useScoreStore } from '../../store/useScoreStore';
import type { ScoreClipDoc } from '../../store/useScoreStore';
import ContextMenu, { type ContextMenuItem } from '../ui/ContextMenu';
import { effectiveTrackIds } from '../../utils/scoreResolve';
import { sharedClipCount } from '../../utils/scoreDetach';

/// Toolbar d'édition du score — les verbes qui agissent sur la
/// sélection (split/duplicate/delete/détacher/rendre unique/suivi).
/// Le même menu contextuel que le clic-droit pour « Détacher » : la
/// piste est choisie dans le dropdown (couverture effective du clip).
export const ScoreToolbar: React.FC<{
  selClip: ScoreClipDoc | null;
  cursorMs: number;
  onSplit: (id: string, ms: number) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onDetachLane: (clipId: string, trackId: number, asNewMove: boolean) => void;
  onMakeUnique: (clipId: string) => void;
  onFlattenCue: (clipId: string) => void;
  onToggleFollow: (clipId: string) => void;
}> = ({ selClip, cursorMs, onSplit, onDuplicate, onDelete, onDetachLane, onMakeUnique, onFlattenCue, onToggleFollow }) => {
  const [detachMenu, setDetachMenu] = useState<{ x: number; y: number } | null>(null);
  const rippleMode = useScoreStore((st) => st.rippleMode);
  const setRippleMode = useScoreStore((st) => st.setRippleMode);
  const eff = selClip ? effectiveTrackIds(selClip) : [];
  const isSlot = selClip?.ref.type === 'slot';
  const isCue = selClip?.ref.type === 'cue';
  const canSplit =
    !!selClip && isSlot && cursorMs > selClip.startMs &&
    (selClip.durationMs == null || cursorMs < selClip.startMs + selClip.durationMs);
  const canDetach = isSlot && eff.length > 1;
  const n = selClip ? sharedClipCount(selClip.ref) : 0;

  const btn = 'px-1.5 py-0.5 rounded text-[10px] font-bold border border-gray-700 text-gray-300 hover:bg-gray-800 disabled:opacity-30 disabled:hover:bg-transparent';
  const detachItems: ContextMenuItem[] = eff.flatMap((tid) => [
    {
      label: `Detach T${tid}`,
      title: 'This track becomes an independent clip — same move, free placement',
      onClick: () => onDetachLane(selClip!.id, tid, false),
    },
    {
      label: `Detach T${tid} → new move`,
      title: 'The track becomes a clip following a fresh move in the bank (divergent content)',
      onClick: () => onDetachLane(selClip!.id, tid, true),
    },
  ]);

  return (
    <div className="flex items-center gap-1 px-2 py-0.5 border-b border-gray-800 bg-gray-900/60">
      <span className="text-[9px] text-gray-600 uppercase mr-1">clip</span>
      <button
        onClick={() => setRippleMode(!rippleMode)}
        className={`px-1.5 py-0.5 text-[10px] rounded ${rippleMode ? 'bg-stagespace-accent text-gray-950' : 'bg-gray-800 text-gray-400 hover:text-gray-200'}`}
        title="ripple edit — moving a clip shifts all following clips by the same delta"
      >
        ripple
      </button>
      <button
        className={btn}
        disabled={!canSplit}
        title={canSplit ? 'Split clip at cursor (S)' : 'Cursor outside selected clip (or unsplittable marker)'}
        onClick={() => selClip && onSplit(selClip.id, cursorMs)}
      >✂ split</button>
      <button className={btn} disabled={!selClip} title="Independent copy, offset by its duration" onClick={() => selClip && onDuplicate(selClip.id)}>⧉ dup</button>
      <button className={btn} disabled={!selClip} title="Delete clip (Del)" onClick={() => selClip && onDelete(selClip.id)}>⌫</button>
      <span className="w-px h-3 bg-gray-800 mx-0.5" />
      <button
        className={btn}
        disabled={!canDetach}
        title={canDetach ? 'Detach a track from coverage' : 'Detachable on a multi-object clip'}
        onClick={(e) => setDetachMenu({ x: e.clientX, y: e.clientY })}
      >⇱ detach ▾</button>
      <button
        className={btn}
        disabled={!isSlot && !isCue}
        title={isSlot
          ? `Clone the move in the bank — this clip follows the copy (linked ×${n})`
          : isCue
            ? 'Duplicate the cue in the cuelist — this clip follows the copy'
            : 'No entity to duplicate on a marker'}
        onClick={() => selClip && onMakeUnique(selClip.id)}
      >⬡ unique{(isSlot || isCue) && n > 1 ? ` ×${n}` : ''}</button>
      {selClip?.ref.type === 'cue' && (
        <button
          className={btn}
          title="Explode the snapshot into an editable arrangement (moves → followed clips, macros → GLOBALFX keyframes) — the original cue stays intact"
          onClick={() => selClip && onFlattenCue(selClip.id)}
        >◆ flatten</button>
      )}
      {selClip && (selClip.ref.type === 'slot' || selClip.ref.type === 'cue') && (
        <button
          className={`${btn} ${selClip.trackIds === undefined ? 'text-stagespace-derived border-stagespace-derived/60' : 'text-stagespace-warning border-stagespace-warning/60'}`}
          title={selClip.trackIds === undefined
            ? 'LIVE-FOLLOWED coverage — derives from the live entity (click = freeze as override)'
            : 'FROZEN coverage — clip override (click = return to live follow)'}
          onClick={() => onToggleFollow(selClip.id)}
        >{selClip.trackIds === undefined ? '⇄ follow' : '⇄ frozen'}</button>
      )}
      {detachMenu && (
        <ContextMenu
          x={detachMenu.x}
          y={detachMenu.y}
          header="Detach track"
          items={detachItems}
          onClose={() => setDetachMenu(null)}
        />
      )}
    </div>
  );
};

export default ScoreToolbar;
