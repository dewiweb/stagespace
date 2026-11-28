/// B7 — « stop & load ? » : la garde playback refuse le chargement d'un
/// show pendant le jeu (correct — slots/cues/config seraient corrompus),
/// mais le refus sec laissait l'opérateur deviner la manip. La modale
/// propose le chemin naturel de régie : stopper les moves puis charger.
import React, { useState } from 'react';
import { Square, FolderOpen } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { useMoveEditorStore } from '../../store/useMoveEditorStore';
import { useGraphStore } from '../../store/useGraphStore';
import { toast } from '../../utils/toast-helpers';
import { basename } from '../../utils/showFileActions';

export const StopLoadConfirmModal: React.FC = () => {
  const pending = useMoveEditorStore((s) => s.pendingStopLoad);
  const close = () => useMoveEditorStore.getState().setPendingStopLoad(null);
  const [busy, setBusy] = useState(false);
  if (!pending) return null;

  const stopAndLoad = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // Même chemin que le stop de transport — store → runtime, fades
      // comprises.
      useGraphStore.getState().stopAllMovements();
      await useGraphStore.getState().loadGraphFromFile(pending);
      toast.success('Show loaded');
      close();
    } catch (e) {
      console.error('Stop & load failed:', e);
      toast.error(`Stop & load failed: ${e}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Playback in progress" onClose={close} closeOnOverlay={false}>
      <div className="p-4 space-y-3">
        <p className="text-xs text-gray-300 leading-relaxed">
          Loading <span className="font-mono text-stagespace-accent">{basename(pending)}</span> replaces
          slots, cues and OSC config — impossible while moves are playing.
        </p>
        <p className="text-xs text-gray-500">Stop all moves and load the show?</p>
        <div className="flex gap-2">
          <button
            onClick={() => void stopAndLoad()}
            disabled={busy}
            className="flex-1 py-1.5 bg-stagespace-warning hover:opacity-90 disabled:opacity-40 text-gray-950 text-xs rounded font-medium flex items-center justify-center gap-1.5"
          >
            {busy ? <FolderOpen size={12} /> : <Square size={11} />} {busy ? 'Loading…' : 'Stop all & load'}
          </button>
          <button
            onClick={close}
            className="px-4 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-400 text-xs rounded"
          >Cancel</button>
        </div>
      </div>
    </Modal>
  );
};
