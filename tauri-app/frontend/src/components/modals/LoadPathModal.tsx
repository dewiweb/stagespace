/// B7 — fallback console web/remote : le dialog natif Tauri n'existe pas
/// dans un navigateur. Le backend lit le fichier LUI-MÊME sur la machine
/// qui fait tourner les engines (`load_graph_from_file`) — la saisie
/// d'un chemin serveur suffit, aucun upload n'est requis.
import React, { useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { useMoveEditorStore } from '../../store/useMoveEditorStore';
import { loadPathWithStopOffer } from '../../utils/showFileActions';

export const LoadPathModal: React.FC = () => {
  const close = () => useMoveEditorStore.getState().setActiveAppModal(null);
  const [path, setPath] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    const p = path.trim();
    if (!p || loading) return;
    setLoading(true);
    try {
      await loadPathWithStopOffer(p);
      // La modale reste ouverte seulement si le chargement a été refusé
      // sans relais (erreur toastée) — en cas de succès ou de relais
      // « stop & load », on sort du flux de saisie.
      close();
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal title="Load show — server path" onClose={close}>
      <div className="p-4 space-y-3">
        <p className="text-xs text-gray-400 leading-relaxed">
          No native file dialog in a browser — the show file is read on the
          machine running the engines. Enter a path on that server
          (e.g. <code className="text-gray-300">/tmp/show.hfg</code>).
        </p>
        <input
          type="text"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void submit(); }}
          placeholder="/path/to/show.hfg"
          autoFocus
          className="w-full px-2 py-1.5 bg-gray-900 text-white text-xs font-mono rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none"
        />
        <div className="flex gap-2">
          <button
            onClick={() => void submit()}
            disabled={!path.trim() || loading}
            className="flex-1 py-1.5 bg-stagespace-accent hover:opacity-90 disabled:opacity-40 text-gray-950 text-xs rounded font-medium flex items-center justify-center gap-1.5"
          >
            <FolderOpen size={12} /> {loading ? 'Loading…' : 'Load'}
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
