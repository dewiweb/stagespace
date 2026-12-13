import React, { useEffect } from 'react';
import { useSessionStore } from '../store/useSessionStore';
import { basename } from '../utils/showFileActions';

/// UX-018 — le document courant dans la barre de titre : convention
/// desktop universelle, l'utilisateur doit toujours savoir sur quel
/// fichier il travaille. Le session store connaît déjà la relation
/// document↔fichier (currentShowPath + dirty) — elle n'était affichée
/// nulle part.
///
/// Rendu : « • epilogue.hfg » — le bullet est le même marqueur dirty
/// que le « Save • » du menu File (mécanisme unique, même couleur
/// warning). « untitled » honnête sans fichier associé (new show ou
/// enveloppe sans chemin). Tooltip = chemin complet + état.
export const DocumentTitle: React.FC = () => {
  const currentShowPath = useSessionStore((s) => s.currentShowPath);
  const dirty = useSessionStore((s) => s.dirty);

  const name = currentShowPath ? basename(currentShowPath) : 'untitled';
  const state = dirty ? 'modified — unsaved changes' : 'saved';
  const tooltip = currentShowPath ? `${currentShowPath} — ${state}` : `No file associated — ${state}`;

  // L'onglet navigateur est le seul titre OS du remote UI (fenêtre
  // desktop frameless : la titlebar in-app suffit) — même information,
  // même marqueur dirty. Le titre statique d'index.html est le repli
  // au démontage.
  useEffect(() => {
    document.title = `${dirty ? '• ' : ''}${name} — STAGESPACE`;
    return () => { document.title = 'STAGESPACE — Play the space'; };
  }, [name, dirty]);

  return (
    <span
      title={tooltip}
      className="flex items-center gap-1 min-w-0 max-w-64 text-[11px] text-gray-400 select-none"
    >
      {dirty && <span className="text-stagespace-warning font-bold">•</span>}
      <span className="truncate">{name}</span>
    </span>
  );
};

export default DocumentTitle;
