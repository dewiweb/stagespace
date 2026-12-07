import React from 'react';
import { SHAPE_PRESETS, type ShapePreset } from '../../utils/shapePresets';
import { PresetSparkline } from './PresetSparkline';
import { PresetMeters } from './PresetMeters';
import { useModalGuard } from '../../utils/modalGuard';

/// Bibliothèque de trajectoires (A-TRAJ) — le métier au-delà de la
/// galerie : recherche sur nom/description/tags, filtre par catégorie,
/// aperçu échantillonné offline par carte. Remplace le `<select>` à plat
/// du picker de template — 56 presets ne se choisissent pas en aveugle.

const CATEGORIES: { id: ShapePreset['category']; label: string }[] = [
  { id: 'orbits', label: 'Orbits' },
  { id: 'gestures', label: 'Gestures' },
  { id: 'shaped', label: 'Shaped' },
  { id: 'transitions', label: 'Transitions' },
  { id: 'physics', label: 'Physics' },
  { id: 'layers', label: 'Layers' },
  { id: 'spline', label: 'Spline' },
  { id: 'reactive', label: 'Reactive' },
  { id: 'smalley', label: 'Smalley' },
];

export function filterPresets(presets: ShapePreset[], query: string, category: string | null): ShapePreset[] {
  const q = query.trim().toLowerCase();
  return presets.filter((p) => {
    if (category && p.category !== category) return false;
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.description.toLowerCase().includes(q) ||
      p.tags.some((t) => t.includes(q))
    );
  });
}

export const PresetBrowser: React.FC<{
  currentId?: string;
  onPick: (presetId: string) => void;
  onClose: () => void;
}> = ({ currentId, onPick, onClose }) => {
  const [query, setQuery] = React.useState('');
  const [category, setCategory] = React.useState<string | null>(null);

  // Auto-enregistré dans la stack modalGuard — Esc ferme la bibliothèque
  // via closeTopModal, jamais le panic. L'overlay ne dépend plus d'un
  // guard chez chaque consommateur (MovesTable, Inspector…) : ouvert
  // depuis n'importe où, il est sûr (même classe que roadtrip F1).
  useModalGuard(onClose);

  const filtered = filterPresets(SHAPE_PRESETS, query, category);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center"
      onClick={onClose}
      role="dialog"
      aria-label="Trajectory library"
    >
      <div
        className="w-[680px] max-h-[80vh] bg-stagespace-panel border border-stagespace-border rounded-xl shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header — recherche + filtre catégories */}
        <div className="px-4 pt-3 pb-2 border-b border-stagespace-border flex-shrink-0">
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search — name, quality, usage (rotating, calm, chasing…)"
            className="w-full px-3 py-2 bg-gray-900 text-white text-sm rounded-lg border border-gray-700 focus:border-stagespace-accent focus:outline-none mb-2"
          />
          <div className="flex flex-wrap gap-1">
            {CATEGORIES.map((c) => {
              const active = category === c.id;
              const count = SHAPE_PRESETS.filter((p) => p.category === c.id).length;
              if (count === 0) return null;
              return (
                <button
                  key={c.id}
                  onClick={() => setCategory(active ? null : c.id)}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide transition-colors ${
                    active ? 'bg-stagespace-accent text-gray-950' : 'bg-gray-800 text-gray-400 hover:text-gray-200'
                  }`}
                >
                  {c.label} {count}
                </button>
              );
            })}
          </div>
        </div>

        {/* Grille de cartes */}
        <div className="flex-1 overflow-y-auto p-3 grid grid-cols-2 gap-2 content-start">
          {filtered.map((p) => (
            <button
              key={p.id}
              onClick={() => onPick(p.id)}
              className={`flex items-start gap-2.5 p-2 rounded-lg border text-left transition-colors hover:border-stagespace-accent/70 hover:bg-stagespace-accent/5 ${
                p.id === currentId ? 'border-stagespace-accent bg-stagespace-accent/10' : 'border-gray-700/60 bg-gray-900/40'
              }`}
            >
              <PresetSparkline preset={p} size={44} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm">{p.icon}</span>
                  <span className="text-xs font-semibold text-gray-100 truncate">{p.name}</span>
                </div>
                <div className="text-[10px] text-gray-500 leading-tight mt-0.5 line-clamp-2">{p.description}</div>
                <div className="flex flex-wrap gap-1 mt-1">
                  {p.tags.map((t) => (
                    <span key={t} className="text-[9px] px-1 rounded bg-gray-800 text-gray-400">{t}</span>
                  ))}
                </div>
                <PresetMeters preset={p} />
              </div>
            </button>
          ))}
          {filtered.length === 0 && (
            <div className="col-span-2 text-center text-gray-500 text-xs py-8">
              No trajectory matches — try another quality or category.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default PresetBrowser;
