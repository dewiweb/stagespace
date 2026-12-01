import React from 'react';
import { X } from 'lucide-react';

/// InspectorHeader — l'en-tête unifié de tous les inspectors (décision
/// owner, reprise des bonnes idées de chacun) :
///   [TYPE] [nom — clic pour renommer] [meta] [badges…] [×]
///
/// - type : petit label uppercase coloré par famille (cue=conduite,
///   zone=modulation, pose=accent, move=live)
/// - nom : affiché en texte plein ; le CLIC passe en édition inline —
///   Enter/blur commit, Esc annule (geste Blender). Pas de champ « name »
///   dans le corps de l'inspector : le header EST le champ de nom.
/// - × à droite : fermer l'inspector — le contexte dessous refait
///   surface (superposition par récence, jamais destructive).
export function InspectorHeader({
  type,
  tone = 'text-gray-400',
  name,
  onRename,
  meta,
  badges,
  onClose,
  closeTitle,
}: {
  type: string;
  tone?: string;
  name: string;
  /// Absent = nom en lecture seule (pas de chemin de renommage).
  onRename?: (n: string) => void;
  /// Petit readout mono après le nom (n° de cue, « 3 tracks »…).
  meta?: React.ReactNode;
  /// Badges/actions à droite avant le × (armed, on/off, LIVE…).
  badges?: React.ReactNode;
  onClose: () => void;
  closeTitle: string;
}) {
  const [editing, setEditing] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const commit = () => {
    const v = inputRef.current?.value.trim() ?? '';
    setEditing(false);
    if (v && v !== name) onRename?.(v);
  };

  return (
    <div className="px-3 py-2 border-b border-gray-700/50 flex-shrink-0">
      <div className="flex items-center gap-2">
        <span className={`text-[10px] font-semibold uppercase tracking-wider flex-shrink-0 ${tone}`}>
          {type}
        </span>
        {editing && onRename ? (
          <input
            ref={inputRef}
            defaultValue={name}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') setEditing(false);
            }}
            aria-label={`Rename ${type}`}
            className="flex-1 min-w-0 px-1 py-0 bg-gray-800/80 text-white text-sm font-semibold rounded border border-stagespace-accent/60 focus:outline-none"
          />
        ) : (
          <span
            className={`flex-1 min-w-0 text-white text-sm font-semibold truncate ${
              onRename ? 'cursor-text hover:text-stagespace-accent/90' : ''
            }`}
            title={onRename ? `${name || 'unnamed'} — click to rename` : name}
            onClick={() => onRename && setEditing(true)}
          >
            {name || <span className="text-gray-600 italic font-normal">unnamed</span>}
          </span>
        )}
        {meta}
        {badges}
        <button
          onClick={onClose}
          className="text-gray-500 hover:text-white flex-shrink-0"
          title={closeTitle}
          aria-label={`Close ${type} inspector`}
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
}

export default InspectorHeader;
