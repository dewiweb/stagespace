import React from 'react';
import { X } from 'lucide-react';
import { useCuelistStore } from '../../store/useCuelistStore';
import { useGraphStore } from '../../store/useGraphStore';
import { CueContents, type CueSelection } from '../cues/CueContents';
import type { PartialRecallSelection } from '../../store/useCuelistStore';

/// Inspector de cue — la surface d'examen principale (chantier CONSOLE
/// CO1), pendant du ZoneInspector : keyed sur la cue ARMÉE. Armer est le
/// geste d'examen console — il révèle déjà les fantômes d'audition dans
/// la scène ; l'inspector complète avec le contenu enregistré. La même
/// information vit en expand-in-place dans la cuelist (quick-peek, et
/// seule surface en conduite où il n'y a pas d'inspector) — les deux
/// rendent le même composant, aucune duplication.
///
/// Priorité dans la hiérarchie de l'inspector : l'édition active (zone,
/// slot) gagne toujours — on ne dérobe pas l'espace de travail pour de
/// l'examen. Le contexte cue refait surface quand l'édition se ferme,
/// exactement comme le contexte move survit sous l'édition zone.
export default function CueInspector({ cueId }: { cueId: string }) {
  const cue = useCuelistStore((s) => s.cues.find((c) => c.id === cueId) ?? null);
  const armCue = useCuelistStore((s) => s.armCue);
  const manualOscIds = useGraphStore((s) => s.manualOscIds);
  const recallCuePartial = useCuelistStore((s) => s.recallCuePartial);
  const isRecalling = useCuelistStore((s) => s.isRecalling);

  // Sélection des composants (CO3) — état d'examen transitoire, local à
  // la workbench : armer une autre cue la réinitialise, désarmer la jette.
  // Pas de persistance — une sélection n'est pas de la donnée de show.
  const [selectedKeys, setSelectedKeys] = React.useState<ReadonlySet<string>>(new Set());
  React.useEffect(() => {
    setSelectedKeys(new Set());
  }, [cueId]);
  const selection: CueSelection = React.useMemo(() => ({
    selected: selectedKeys,
    toggle: (key: string) => {
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    },
  }), [selectedKeys]);

  /// Clés de sélection → payload du contrat Rust. Positions/canaux sont
  /// adressés en obj_index — le même espace que le snapshot, aucune
  /// conversion n'est nécessaire ici (la conversion opérateur n'existe
  /// que dans l'affichage des labels).
  const buildPayload = (): PartialRecallSelection => {
    const p: PartialRecallSelection = {
      move_ids: [], zone_ids: [], modulation_ids: [],
      position_objects: [], channel_objects: [],
      macros: false, global_graph: false, signal_graph: false,
    };
    for (const key of selectedKeys) {
      if (key.startsWith('move:')) p.move_ids.push(key.slice(5));
      else if (key.startsWith('zone:')) p.zone_ids.push(key.slice(5));
      else if (key.startsWith('mod:')) p.modulation_ids.push(key.slice(4));
      else if (key.startsWith('pos:')) p.position_objects.push(Number(key.slice(4)));
      else if (key.startsWith('chan:')) p.channel_objects.push(Number(key.slice(5)));
      else if (key === 'macros') p.macros = true;
      else if (key === 'global_graph') p.global_graph = true;
      else if (key === 'signal_graph') p.signal_graph = true;
    }
    return p;
  };

  // Cue supprimée par ailleurs → désarmer plutôt qu'inspecter un fantôme.
  React.useEffect(() => {
    if (cue === null) armCue(null);
  }, [cue, armCue]);

  if (!cue) return null;

  // Comportement de recall — pas du « contenu » mais l'opérateur qui
  // examine une cue veut le tableau complet : comment elle s'exécutera.
  const behavior = [
    `fade ${cue.fade_duration}s`,
    cue.mode === 'Tracking' ? 'tracking' : 'full',
    (cue.pre_wait ?? 0) > 0 && `wait ${cue.pre_wait}s`,
    cue.follow != null && `follow ${cue.follow}s`,
    cue.timecode != null && `tc ${cue.timecode}s`,
  ].filter(Boolean).join(' · ');

  return (
    <div className="h-full flex flex-col overflow-hidden bg-stagespace-panel">
      {/* Header — même structure que ZoneInspector : identité + action de
          sortie. Le × désarme — l'examen se termine, le contexte global
          refait surface. */}
      <div className="px-3 py-2 border-b border-gray-700/50 flex-shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-stagespace-conduite">Cue</span>
          {cue.cue_number && (
            <span className="text-stagespace-conduite text-xs font-mono">{cue.cue_number}</span>
          )}
          <span className="text-white text-sm font-semibold truncate flex-1 min-w-0">{cue.name}</span>
          <span
            className="px-1.5 py-0.5 rounded text-[10px] font-semibold border text-stagespace-conduite border-stagespace-conduite/50 bg-stagespace-conduite/10"
            title="Armed — GO will fire this cue. The audition ghosts are visible in the scene."
          >
            armed
          </span>
          <button
            onClick={() => armCue(null)}
            className="text-gray-500 hover:text-white"
            title="Disarm — end inspection (the global context resurfaces)"
            aria-label="Disarm cue"
          >
            <X size={13} />
          </button>
        </div>
        <div className="mt-1 text-gray-500 text-[10px] font-mono">{behavior}</div>
      </div>

      {/* Contenu enregistré — le même composant que l'expansion inline,
          mais ici avec l'espace pour respirer : c'est la workbench où
          CO2 (extraction) et CO3 (recall partiel) monteront leurs
          contrôles par composant. */}
      <div className="flex-1 overflow-y-auto px-3 py-2">
        <CueContents cue={cue} manualOscIds={manualOscIds} selection={selection} />
      </div>

      {/* Barre d'action recall partiel (CO3) — visible seulement quand
          une sélection existe. « Recall la sélection » : geste chirurgical
          qui ne tue jamais rien, fondu par le crossfade output-layer avec
          la fade de la cue. La sélection survit au recall — l'opérateur
          itère souvent composant par composant pendant une répétition. */}
      {selectedKeys.size > 0 && (
        <div className="px-3 py-2 border-t border-gray-700/50 flex-shrink-0 flex items-center gap-2">
          <span className="text-gray-400 text-[10px] font-mono flex-1">
            {selectedKeys.size} component{selectedKeys.size > 1 ? 's' : ''} selected
          </span>
          <button
            onClick={() => setSelectedKeys(new Set())}
            className="px-2 py-1 rounded text-[10px] text-gray-400 hover:text-white border border-gray-700/50 hover:border-gray-500"
            title="Clear the selection"
          >
            clear
          </button>
          <button
            onClick={() => void recallCuePartial(cueId, buildPayload())}
            disabled={isRecalling}
            className="px-2.5 py-1 rounded text-[10px] font-semibold bg-stagespace-conduite/20 text-stagespace-conduite border border-stagespace-conduite/50 hover:bg-stagespace-conduite/30 disabled:opacity-40 disabled:cursor-not-allowed"
            title="Recall only the selected components — never kills anything, never touches the rest (dynamic Tracking)"
          >
            {isRecalling ? 'recalling…' : 'recall selection'}
          </button>
        </div>
      )}
    </div>
  );
}
