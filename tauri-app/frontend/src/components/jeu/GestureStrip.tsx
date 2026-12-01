/// Strip gestes live — les gestes du jeu, pas des réglages :
/// compression spatiale (slider live k) + release de la stase attention.
/// Partagé par la surface Jeu et la fenêtre ?view=run.
import React from 'react';
import { Slider } from '../ui/Slider';
import { doAttention, doGesture, doSpatial } from '../../utils/liveActions';
import { useSpatialKStore } from '../../utils/liveActionsSpatial';
import { useGraphStore } from '../../store/useGraphStore';
import { SOURCE_STRONG } from '../../utils/sourceColors';

// Gestes composés backend (per-object ballistic velocity, damped to
// rest) — même sémantique que `/stagespace/gesture <name> [strength]`,
// force par défaut du protocole OSC.
const GESTURES: Array<{ name: string; label: string; hint: string }> = [
  { name: 'explode', label: '◈ EXPLODE', hint: 'Radial burst — chaque objet part en ligne droite depuis le centre' },
  { name: 'converge', label: '◇ CONVERGE', hint: 'Tous les objets convergent vers le centre' },
  { name: 'orbit', label: '↻ ORBIT', hint: 'Impulsion tangentielle — les objets orbitent le centre' },
  { name: 'front', label: '→ FRONT', hint: 'Pousse tous les objets vers l’avant (y<0)' },
];

export const GestureStrip: React.FC = () => {
  // Bindé au store partagé — reflète aussi les changements OSC/menu
  // (avant : state local figé à 1, menteur après tout contrôle externe).
  const spatialK = useSpatialKStore((s) => s.k);
  const objectsLive = useGraphStore((s) => Object.keys(s.objectStates).length > 0);
  // Un objet en stase attention = source 'freeze' (frozen_attn côté
  // merge) — le bouton reflète l'état réel au lieu d'être toujours actif.
  const attnActive = useGraphStore((s) => Object.values(s.objectStates).includes('freeze'));

  return (
    <div className="flex gap-3 items-stretch">
      <div className="flex-1 bg-gray-900 rounded-lg px-4 py-2.5 flex items-center gap-3">
        <span className="text-[10px] text-gray-500 uppercase tracking-widest flex-shrink-0">spatial</span>
        {/* Champ scrubbable Blender — wide strip = grande course de
            scrub, le geste performance par excellence. La valeur vit
            dans le champ (×k lisible en permanence). */}
        <div className="flex-1" title="Compresseur spatial — k<1 resserre le champ, k>1 l'étend">
          <Slider
            layout="bare"
            min={0.3}
            max={2.5}
            step={0.05}
            value={spatialK}
            onChange={doSpatial}
            tone="modulation"
            unit="×"
            decimals={2}
          />
        </div>
      </div>
      <div className="flex gap-1.5">
        {GESTURES.map((g) => (
          <button
            key={g.name}
            onClick={() => doGesture(g.name, 3.0)}
            disabled={!objectsLive}
            className={`px-3 rounded-lg text-[11px] font-bold transition-colors ${
              objectsLive
                ? 'bg-stagespace-accent/20 hover:bg-stagespace-accent/30 text-white'
                : 'bg-gray-800 text-gray-600 cursor-not-allowed'
            }`}
            title={objectsLive ? `${g.hint} (force 3 m/s — amorti jusqu'au repos)` : 'Aucun objet émis — lance un move d’abord'}
          >
            {g.label}
          </button>
        ))}
      </div>
      <button
        onClick={() => doAttention(null)}
        className={`px-4 rounded-lg text-xs font-bold ${
          attnActive
            ? SOURCE_STRONG.freeze + ' animate-pulse'
            : 'bg-gray-800 text-gray-600'
        }`}
        title={
          attnActive
            ? 'Libère la stase attention (tous les objets redeviennent vivants)'
            : 'Pas de stase attention active'
        }
      >
        ATTN ✕
      </button>
    </div>
  );
};

export default GestureStrip;
