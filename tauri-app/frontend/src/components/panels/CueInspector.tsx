import React from 'react';
import { X } from 'lucide-react';
import { useCuelistStore } from '../../store/useCuelistStore';
import { useGraphStore } from '../../store/useGraphStore';
import { CueContents, type CueSelection } from '../cues/CueContents';
import { CueAuditionRadar, computeCueGhosts } from '../cues/CueAuditionRadar';
import type { PartialRecallSelection } from '../../store/useCuelistStore';
import type { CueScope } from '../../types/generated/CueScope';
import { NumField } from '../ui/NumField';
import { mergeCueComponents, moveSnapshotToSlot } from '../../utils/cueExtraction';
import { toast } from '../../utils/toast-helpers';
import { TextField } from '../ui/TextField';
import { SelectField } from '../ui/SelectField';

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
  const extractCueToLive = useCuelistStore((s) => s.extractCueToLive);
  const allCues = useCuelistStore((s) => s.cues);
  const updateCue = useCuelistStore((s) => s.updateCue);
  const isRecalling = useCuelistStore((s) => s.isRecalling);
  const emittedPositions = useGraphStore((s) => s.emittedPositions);

  // Sélection des composants (CO3) — état d'examen transitoire, local à
  // la workbench : armer une autre cue la réinitialise, désarmer la jette.
  // Pas de persistance — une sélection n'est pas de la donnée de show.
  const [selectedKeys, setSelectedKeys] = React.useState<ReadonlySet<string>>(new Set());
  // Destination d'extraction (CO2) — 'live' | 'library' | 'cue:<id>'.
  // État transitoire de la workbench, comme la sélection.
  const [extractTarget, setExtractTarget] = React.useState<string>('live');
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

  /// Extraction (CO2) — même sélection, autre verbe : copier au lieu
  /// d'appliquer. Trois destinations aux sémantiques distinctes :
  ///  - live     : placement chirurgical tenu, instantané — pas d'exécution
  ///  - library  : les moves figés redeviennent des moves autonomes éditables
  ///  - cue:<id> : chirurgie de données — merge des composants dans une
  ///               autre cue (frontend pur, la cuelist vit ici)
  const runExtraction = () => {
    if (!cue || selectedKeys.size === 0) return;
    if (extractTarget === 'live') {
      void extractCueToLive(cueId, buildPayload());
      return;
    }
    if (extractTarget === 'library') {
      const moveIds = [...selectedKeys].filter((k) => k.startsWith('move:')).map((k) => k.slice(5));
      if (moveIds.length === 0) {
        toast.warning('No move selected — only moves extract to the library');
        return;
      }
      void (async () => {
        const { useGraphStore } = await import('../../store/useGraphStore');
        const existing = useGraphStore.getState().moveSlots.map((s) => s.name);
        const slots = moveIds
          .map((id) => cue.moves.find((m) => m.id === id))
          .filter((m): m is NonNullable<typeof m> => m != null)
          .map((snap) => moveSnapshotToSlot(snap, existing));
        if (slots.length > 0) {
          useGraphStore.getState().insertMoveSlots(slots as never);
          toast.success(`${slots.length} move${slots.length > 1 ? 's' : ''} extracted to library`);
        }
      })();
      return;
    }
    if (extractTarget.startsWith('cue:')) {
      const targetId = extractTarget.slice(4);
      const target = allCues.find((c) => c.id === targetId);
      if (!target) return;
      updateCue(mergeCueComponents(cue, target, selectedKeys));
      toast.success(`extracted to cue ${target.cue_number ?? ''} — ${target.name}`.trim());
    }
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
      {/* Radar d'audition — où la cue pose les objets SANS émettre.
          Migré depuis la row de la cuelist (même migration doctrine que
          les paramètres) : l'examen visuel habite avec l'examen
          structurel. La conduite conserve son propre radar (U3) —
          aucune perte sur la surface sans inspector. Souscription
          réactive aux positions émises — le radar bouge en live. */}
      {(() => {
        const ghosts = computeCueGhosts(cue);
        if (ghosts.length === 0) return null;
        return (
          <div className="px-3 pt-2 flex-shrink-0">
            <CueAuditionRadar
              ghosts={ghosts}
              emitted={Object.values(emittedPositions)}
            />
          </div>
        );
      })()}

      {/* Propriétés de la cue — l'édition vit ICI, pas dans la liste :
          la doctrine « examen et édition dans l'inspector » étendue aux
          paramètres. La row de la cuelist redevient navigation/exécution
          pure (armer, recall, réordonner) — ses badges sont des readouts
          compacts de ce qui s'édite ici.

          Layout : UNE LIGNE PAR CONTRÔLE (décision owner) — label à
          gauche, champ pleine largeur, calqué sur les panneaux de
          propriétés de Blender. Les champs sont les primitives
          design-system ui/NumField / TextField / SelectField : scrub
          horizontal, édition au clic, ◂▸ au survol, fill proportionnel
          pour les bornés. Commit au blur/Enter — pas de re-render par
          frappe en live. */}
      <div className="px-3 py-2 border-b border-gray-700/50 flex-shrink-0 space-y-1">
        {([
          ['name', 'name'],
          ['number', 'n°'],
          ['fade', 'fade'],
          ['mode', 'mode'],
          ['wait', 'wait'],
          ['follow', 'follow'],
          ['tc', 'tc'],
        ] as const).map(([key, lab]) => (
          <div key={key} className="flex items-center gap-2">
            <span className="text-gray-500 text-[9px] uppercase tracking-wider w-11 flex-shrink-0">{lab}</span>
            <div className="flex-1 min-w-0">
              {key === 'name' && (
                <TextField
                  value={cue.name}
                  onCommit={(v) => v && updateCue({ ...cue, name: v })}
                  aria-label="Cue name"
                />
              )}
              {key === 'number' && (
                <TextField
                  value={cue.cue_number ?? null}
                  onCommit={(v) => updateCue({ ...cue, cue_number: v })}
                  placeholder="—"
                  nullable
                  mono
                  align="center"
                  aria-label="cue_number — le label que /stagespace/cue/recall matche"
                />
              )}
              {key === 'fade' && (
                <NumField
                  value={cue.fade_duration}
                  onChange={(v) => v !== null && updateCue({ ...cue, fade_duration: v })}
                  min={0}
                  max={30}
                  step={0.1}
                  unit="s"
                  tone="conduite"
                  aria-label="Crossfade duration on recall (s)"
                />
              )}
              {key === 'mode' && (
                <SelectField
                  value={cue.mode ?? 'Full'}
                  options={[
                    { value: 'Full' as const, label: 'Full' },
                    { value: 'Tracking' as const, label: 'Tracking' },
                  ]}
                  onChange={(v) => updateCue({ ...cue, mode: v })}
                  aria-label="Cue mode"
                />
              )}
              {key === 'wait' && (
                <NumField
                  value={cue.pre_wait ?? 0}
                  onChange={(v) => v !== null && updateCue({ ...cue, pre_wait: v })}
                  min={0}
                  max={60}
                  step={0.1}
                  unit="s"
                  aria-label="pre-wait (s) — délai avant exécution"
                />
              )}
              {key === 'follow' && (
                <NumField
                  value={cue.follow ?? null}
                  onChange={(v) => updateCue({ ...cue, follow: v })}
                  min={0}
                  max={60}
                  step={0.1}
                  unit="s"
                  nullable
                  aria-label="follow (s) — auto-GO de la cue suivante, vide = off"
                />
              )}
              {key === 'tc' && (
                <NumField
                  value={cue.timecode ?? null}
                  onChange={(v) => updateCue({ ...cue, timecode: v })}
                  min={0}
                  step={1}
                  unit="s"
                  nullable
                  aria-label="timecode (s) — la cue tire quand le TC entrant la franchit, vide = off"
                />
              )}
            </div>
          </div>
        ))}
        {cue.mode === 'Tracking' && (
          <div className="flex items-start gap-2">
            <span className="text-gray-500 text-[9px] uppercase tracking-wider w-11 flex-shrink-0 pt-0.5" title="Tracking scope — catégories que le recall applique">scope</span>
            <div className="flex-1 flex flex-wrap gap-x-2 gap-y-0.5">
              {(['moves','channels','positions','zones','global_graph','signal_graph','macros','osc_mappings'] as const).map((k) => {
                // CueScope généré = les 8 clés obligatoires — les cues
                // plus anciennes peuvent n'en porter aucune, le défaut
                // est true partout (le recall touche tout en Tracking).
                const scope = {
                  moves: true, channels: true, positions: true, zones: true,
                  global_graph: true, signal_graph: true, macros: true, osc_mappings: true,
                  // Cast Partial — le type généré prétend les 8 clés
                  // obligatoires, mais une cue persistée d'avant le scope
                  // peut violer le contrat en runtime (localStorage).
                  ...((cue.scope as Partial<CueScope> | undefined) ?? {}),
                };
                return (
                  <label key={k} className="text-[10px] text-gray-400 flex items-center gap-0.5" title={k}>
                    <input
                      type="checkbox"
                      checked={scope[k]}
                      onChange={(e) => updateCue({ ...cue, scope: { ...scope, [k]: e.target.checked } })}
                      className="w-2.5 h-2.5 accent-stagespace-conduite"
                    />
                    {k.replace('global_graph', 'glob').replace('signal_graph', 'sig').replace('osc_mappings', 'osc')}
                  </label>
                );
              })}
            </div>
          </div>
        )}
      </div>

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
      {/* Rangée extraction (CO2) — la sélection de la workbench vers une
          destination. Même geste, autre verbe : recall applique (exécution
          fondue), extract copie (données). */}
      {selectedKeys.size > 0 && (
        <div className="px-3 py-2 border-t border-gray-700/30 flex-shrink-0 flex items-center gap-2">
          <span className="text-gray-500 text-[10px] font-mono flex-shrink-0">extract</span>
          <div className="flex-1 min-w-0">
            <SelectField
              value={extractTarget}
              onChange={setExtractTarget}
              aria-label="extract destination"
              options={[
                { value: 'live', label: '→ live (held, instant)' },
                { value: 'library', label: '→ moves library' },
                ...allCues
                  .filter((c) => c.id !== cueId)
                  .map((c) => ({
                    value: `cue:${c.id}`,
                    label: `→ cue ${c.cue_number ?? '—'} ${c.name}`.trim(),
                  })),
              ]}
            />
          </div>
          <button
            onClick={runExtraction}
            className="px-2.5 py-1 rounded text-[10px] font-semibold bg-stagespace-accent/15 text-stagespace-accent border border-stagespace-accent/40 hover:bg-stagespace-accent/25 flex-shrink-0"
            title="Copy the selected components to the destination — live placement is instant and held; moves never execute (extraction is data, not performance); graphs are not placed live (use recall for reconfiguration)"
          >
            extract
          </button>
        </div>
      )}
    </div>
  );
}
