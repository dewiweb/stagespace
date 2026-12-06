/// Confidence view (B1.4) — état par objet : QUI pilote (source de
/// contrôle, chips palette existante), DEPUIS QUAND (durée écoulée),
/// AVEC QUELLE FRAÎCHEUR (âge de la trame tracker pour les objets PSN —
/// un tracker figé doit sauter aux yeux, pas seulement le flux global).
/// Lecture opérateur du modèle de contrôle — la surface qui répond à
/// "pourquoi cet objet est là, et puis-je y toucher ?".
import React from 'react';
import { useGraphStore } from '../../store/useGraphStore';
import { sourceHex } from '../../utils/sourceColors';
import { healthTone } from '../../utils/uiColors';

/// Durée compacte — `12s`, `3m04`, `1h12` — assez pour lire l'ancienneté
/// sans compter. Le détail exact n'a pas de sens opérationnel.
function fmtElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${String(s % 60).padStart(2, '0')}`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
}

export const ConfidencePanel: React.FC = () => {
  const confidence = useGraphStore((s) => s.confidence);
  const manualOscIds = useGraphStore((s) => s.manualOscIds);

  // Lignes triées par track id — la lecture suit la géométrie de la
  // régie, pas l'ordre interne des objets.
  const rows = Object.entries(confidence)
    .map(([objStr, entry]) => {
      const obj = Number(objStr);
      return { obj, track: manualOscIds[obj], ...entry };
    })
    .filter((r) => r.track != null)
    .sort((a, b) => a.track - b.track);

  if (rows.length === 0) {
    return (
      <span className="text-[11px] text-gray-600 italic">
        Aucun objet connu — patchez des tracks ou lancez un move.
      </span>
    );
  }

  return (
    <div className="flex flex-col gap-0.5 text-[11px] overflow-y-auto max-h-64">
      <div className="grid grid-cols-[3rem_6rem_5rem_6rem] gap-x-2 text-gray-500 text-[9px] uppercase tracking-wide pb-0.5 border-b border-gray-800">
        <span>track</span><span>contrôle</span><span>depuis</span><span>fraîcheur</span>
      </div>
      {rows.map((r) => {
        // Fraîcheur PSN — tonalité par âge : < 1s fluide (vert implicite,
        // pas de sur-signal), 1-2s attention, > 2s critique (le tracker
        // est probablement perdu — l'objet tient une position fantôme).
        const fresh = r.freshness_ms;
        const freshTone = fresh == null ? '' : fresh < 1000 ? 'text-gray-400' : healthTone(fresh < 2000 ? 'degraded' : 'critical');
        return (
          <div key={r.obj} className="grid grid-cols-[3rem_6rem_5rem_6rem] gap-x-2 items-center py-0.5 border-b border-gray-800/40">
            <span className="text-gray-300 font-mono">{r.track}</span>
            <span>
              <span
                className="inline-block px-1.5 py-0 rounded text-[9px] font-bold"
                style={{ backgroundColor: sourceHex(r.source) + '33', color: sourceHex(r.source) }}
              >
                {r.source}
              </span>
            </span>
            <span className="text-gray-400 font-mono">{fmtElapsed(r.since_ms)}</span>
            <span className={`font-mono ${freshTone}`}>
              {fresh != null ? fmtElapsed(fresh) : '—'}
            </span>
          </div>
        );
      })}
    </div>
  );
};
