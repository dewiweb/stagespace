import React, { useEffect, useState } from 'react';
import { NumField } from '../ui/NumField';
import { X, Copy, ChevronDown, ChevronRight } from 'lucide-react';
import ContextMenu from '../ui/ContextMenu';
import { useCuelistStore, type CueData } from '../../store/useCuelistStore';
import { useGraphStore } from '../../store/useGraphStore';
import { CueContents } from '../cues/CueContents';
import { doCuePrev, doCueNext, doCueRecallById } from '../../utils/liveActions';
import { useGlobalGraphStore } from '../../store/useGlobalGraphStore';
import { useSignalGraphStore } from '../../store/useSignalGraphStore';
import { ConfirmModal } from '../ui/ConfirmModal';
import EmptyState from '../ui/EmptyState';
import { OscArmToggle } from '../ui/OscArmToggle';
import { Badge } from '../ui/Badge';
import { toast } from '../../utils/toast-helpers';
import { SelectField } from '../ui/SelectField';
import { mergeCaptureIntoCue, scopeSummary, FULL_SCOPE } from '../../utils/cueUpdate';
import { safeInvoke } from '../../utils/tauri';
import type { Cue } from '../../types/generated/Cue';
import type { CueScope } from '../../types/generated/CueScope';

export const CuelistPanel: React.FC<{ readonly?: boolean; canStore?: boolean }> = ({ readonly = false, canStore = true }) => {
  const cues = useCuelistStore((s) => s.cues);
  const currentCueIndex = useCuelistStore((s) => s.currentCueIndex);
  const isRecalling = useCuelistStore((s) => s.isRecalling);
  const storeCue = useCuelistStore((s) => s.storeCue);
  const pending = useCuelistStore((s) => s.pending);
  const deleteCue = useCuelistStore((s) => s.deleteCue);
  const updateCue = useCuelistStore((s) => s.updateCue);
  const duplicateCue = useCuelistStore((s) => s.duplicateCue);
  const moveCue = useCuelistStore((s) => s.moveCue);
  // Rappels/next/prev passent par liveActions (guard recallBusy unifié).

  const [newCueName, setNewCueName] = useState('');
  const [newCueFade, setNewCueFade] = useState(0.5);
  // CO5 — la boîte à outils capture (D4) : le choix de l'opération est le
  // tri, pas une revue bureaucratique. capture = complète (comportement
  // historique) ; scope = filtrée par catégories ; store = le programmer
  // (tenues + positions + moves en jeu, lecture B) ; update/-full =
  // maintenance de la cue courante — le contenu scopé est remplacé par
  // l'état courant, l'identité de la cue préservée.
  type CaptureOp = 'capture' | 'scope' | 'store' | 'update' | 'update-full';
  const [captureOp, setCaptureOp] = useState<CaptureOp>('capture');
  const [scopeFlags, setScopeFlags] = useState<CueScope>({ ...FULL_SCOPE });
  const isUpdate = captureOp === 'update' || captureOp === 'update-full';
  const isScoped = captureOp === 'scope' || captureOp === 'update';
  const activeScope: CueScope = captureOp === 'update-full' || captureOp === 'capture'
    ? FULL_SCOPE
    : scopeFlags;
  // Confirmation avant delete — un cue supprimé n'est pas récupérable et
  // le bouton ✕ est adjacent au recall (un misclick live coûte le cue).
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);
  // Menu clic-droit sur une cue — Duplicate/Delete.
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; cue: CueData } | null>(null);
  // Inspection CO1 — rows expandables indépendamment : ouvrir une cue et
  // voir ce qui a été enregistré. Plusieurs cues peuvent rester ouvertes
  // (la comparaison est un cas d'usage — quelle différence entre 3 et 4 ?).
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
  const toggleExpanded = (id: string) =>
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const manualOscIds = useGraphStore((s) => s.manualOscIds);
  // Arm-before-recall : un simple clic sur un cue l'arme (outline), le
  // double-clic déclenche le recall. Un recall tue TOUS les moves actifs —
  // un misclick en live viderait la scène. Store partagé (pas de state
  // local) : le fil OSC /stagespace/cue/arm|go, le menu CUE GO et la
  // conduite visent la même cue armée.
  const armedCueId = useCuelistStore((s) => s.armedCueId);
  const setArmedCueId = useCuelistStore((s) => s.armCue);

  // Récupérer l'état actuel pour le store
  const nodes = useGraphStore((s) => s.nodes);
  const edges = useGraphStore((s) => s.edges);
  const editingSlotId = useGraphStore((s) => s.editingSlotId);
  const moveSlots = useGraphStore((s) => s.moveSlots);
  const movements = useGraphStore((s) => s.movements);
  const macros = useGraphStore((s) => s.macros);
  const manualPositions = useGraphStore((s) => s.manualPositions);
  const globalNodes = useGlobalGraphStore((s) => s.nodes);
  const globalEdges = useGlobalGraphStore((s) => s.edges);
  // Copie canonique du graphe GLOBAL — pas le buffer d'édition : en
  // contexte per-move celui-ci contient la modulation du slot, et le cue
  // capturerait des cibles `param:` incompilables en scope global au
  // recall (même famille que B6 — show file).
  const signalNodes = useSignalGraphStore((s) => s.global.nodes);
  const signalEdges = useSignalGraphStore((s) => s.global.edges);

  const handleStoreCue = async (autoName?: string) => {
    const name = newCueName.trim() || autoName;
    if (!name) return;
    const slot = moveSlots.find((s) => s.id === editingSlotId);
    const graphJson = { nodes, edges };

    // Récupérer le graph global + le graph de modulation (domaine signal)
    const globalGraphJson = { nodes: globalNodes, edges: globalEdges };
    // Un graphe signal sans SignalOut ne compile pas (sortie obligatoire)
    // — le stocker rendrait le cue irrévocable. Sans sortie = pas de
    // modulation à mémoriser → null.
    const hasSignalOut = signalNodes.some(
      (n) => (n.data as { type?: string }).type === 'SignalOut'
    );
    const signalGraphJson = hasSignalOut ? { nodes: signalNodes, edges: signalEdges } : null;

    // IDs des moves actifs
    const activeMoveIds = movements.map((m) => m.id);

    // Manual positions au format HashMap
    const manualPosMap: Record<number, [number, number, number]> = {};
    Object.entries(manualPositions).forEach(([k, v]) => {
      manualPosMap[Number(k)] = v;
    });

    const cueData = {
      name,
      description: '',
      graph: graphJson,
      macros: {
        speed: macros.speed,
        scale: macros.scale,
        shift_x: macros.shiftX,
        shift_y: macros.shiftY,
        shift_z: macros.shiftZ,
        yaw: macros.yaw,
        pitch: macros.pitch,
        roll: macros.roll,
      },
      spatial_macros: {
        radius_scale: macros.radius_scale ?? 1.0,
        height_offset: macros.height_offset ?? 0.0,
      },
      track_indices: slot?.trackIds ?? [],
      fade_duration: newCueFade,
      cue_number: null,
      global_graph: globalGraphJson,
      signal_graph: signalGraphJson,
      active_move_ids: activeMoveIds,
      per_track_depths: [],
      manual_positions: manualPosMap,
      mode: 'Full' as const,
      // CO5 — les flags cochés SONT le scope de la requête : le backend
      // filtre la capture dessus (capture_scoped) et la cue les enregistre
      // — une cue capturée « zones seul » ne sait rappeler que les zones,
      // contenu et portée cohérents. Capture complète/store : FULL_SCOPE
      // (activeScope vaut FULL_SCOPE hors opérations scopées).
      scope: activeScope,
      pre_wait: 0,
      follow: null,
      timecode: null,
      // CO5 — le mode de capture est porté par la requête : le backend
      // filtre au plus près du runtime (le strip held efface l'info).
      capture_scoped: captureOp === 'scope',
      held_only: captureOp === 'store',
      release: true,
    };

    try {
      await storeCue(cueData as never);
      setNewCueName('');
    } catch (e) {
      console.error('[storeCue] Failed:', e);
      toast.error(`Cue not saved: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // CO5 — update : capturer l'état SANS relâcher le programmer (maintenir
  // une cue n'est pas ranger), merger les catégories scopées dans la cue
  // cible. La cible par défaut = la cue armée, sinon la cue courante —
  // le flux console : tu es dans la cue, tu l'ajustes, tu updates.
  const handleUpdateCue = async () => {
    const target = cues.find((c) => c.id === armedCueId) ?? cues[currentCueIndex];
    if (!target) {
      toast.error('No cue to update — arm or select one first');
      return;
    }
    const scope = activeScope;
    const slot = moveSlots.find((sl) => sl.id === editingSlotId);
    const manualPosMap: Record<number, [number, number, number]> = {};
    Object.entries(manualPositions).forEach(([k, v]) => {
      manualPosMap[Number(k)] = v;
    });
    try {
      // store_cue est en réalité capture_state — il retourne le snapshot
      // sans le persister (la cuelist vit ici) : on récolte les catégories,
      // on jette l'enveloppe.
      const captured = await safeInvoke<Cue>('store_cue', {
        request: {
          name: target.name,
          description: '',
          graph: { nodes, edges },
          macros: null,
          spatial_macros: null,
          track_indices: slot?.trackIds ?? [],
          fade_duration: target.fade_duration,
          cue_number: null,
          global_graph: null,
          signal_graph: null,
          active_move_ids: movements.map((m) => m.id),
          per_track_depths: [],
          manual_positions: manualPosMap,
          mode: 'Full',
          scope: FULL_SCOPE,
          pre_wait: 0,
          follow: null,
          timecode: null,
          capture_scoped: false,
          held_only: false,
          release: false,
        },
      });
      const merged = mergeCaptureIntoCue(target as unknown as Cue, captured, scope);
      updateCue(merged as unknown as CueData);
      toast.success(`'${target.name}' updated — ${scopeSummary(scope)}`);
    } catch (e) {
      console.error('[updateCue] Failed:', e);
      toast.error(`Update failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="px-3 py-2 border-b border-stagespace-border flex items-center gap-2">
        <span className="text-gray-300 text-xs font-semibold">Cues</span>
        <span className="text-gray-400 text-xs">{cues.length}</span>
        {!readonly && <TcStatus />}
        <div className="flex-1" />
        {/* GO buttons */}
        <button
          onClick={() => doCuePrev('cuelist')}
          disabled={currentCueIndex <= 0 || isRecalling}
          className="px-1.5 py-0.5 text-xs bg-gray-800 hover:bg-gray-700 text-gray-300 rounded disabled:opacity-30"
          title="Previous cue"
        >
          ◀
        </button>
        <span className="text-gray-500 text-xs tabular-nums">
          {currentCueIndex + 1}/{cues.length}
        </span>
        <button
          onClick={() => doCueNext('cuelist')}
          disabled={currentCueIndex + 1 >= cues.length || isRecalling}
          className="px-1.5 py-0.5 text-xs bg-stagespace-conduite/70 hover:bg-stagespace-conduite text-gray-950 rounded disabled:opacity-30"
          title="Next cue — RECALL replaces the whole scene (kill + respawn). Setlist GO = Enter."
        >
          RECALL ▶
        </button>
      </div>

      {/* Store new cue — geste sûr en jeu : un snapshot ne mute pas la
          scène (record cue = convention console live). canStore=false
          dans la fenêtre détachée — son storage est read-only, un store
          y paraîtrait marcher sans persister. */}
      {canStore && (
      <div className="px-3 py-2 border-b border-stagespace-border space-y-1">
      {/* CO5 — opération d'abord : le mode choisi est le tri (D4). */}
      <div className="flex items-center gap-1">
        <div className="w-24 flex-shrink-0">
          <SelectField
            value={captureOp}
            options={[
              { value: 'capture' as const, label: 'capture' },
              { value: 'scope' as const, label: 'cap scope' },
              { value: 'store' as const, label: '★ store' },
              { value: 'update' as const, label: 'update' },
              { value: 'update-full' as const, label: 'upd full' },
            ]}
            onChange={(v) => setCaptureOp(v)}
            aria-label="Capture operation — capture=complète, cap scope=filtrée, store=le programmer, update=maintenance de la cue courante"
          />
        </div>
        <input
          type="text"
          value={newCueName}
          onChange={(e) => setNewCueName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleStoreCue()}
          placeholder="Cue name..."
          disabled={isUpdate}
          className="flex-1 min-w-0 px-2 py-1 text-xs bg-gray-900 border border-gray-700 rounded text-white placeholder-gray-600 focus:outline-none focus:border-stagespace-accent disabled:opacity-30"
        />
        <div className="w-20 flex-shrink-0" title="Crossfade duration on recall (s)">
          <NumField
            min={0}
            step={0.1}
            unit="s"
            value={newCueFade}
            onChange={(v) => v !== null && setNewCueFade(Math.max(0, v))}
            tone="conduite"
            aria-label="Crossfade duration on recall (s)"
          />
        </div>
        {isUpdate ? (
          <button
            onClick={handleUpdateCue}
            disabled={cues.length === 0}
            className="flex-shrink-0 px-2 py-1 text-xs bg-stagespace-conduite hover:opacity-90 text-gray-950 rounded disabled:opacity-30 font-medium"
            title="Update — les catégories scopées de la cue armée/courante sont remplacées par l'état courant (le programmer n'est PAS relâché)"
          >
            ⟳ Update
          </button>
        ) : (
          <>
            <button
              onClick={() => handleStoreCue()}
              disabled={!newCueName.trim()}
              className="flex-shrink-0 px-2 py-1 text-xs bg-stagespace-tracking hover:opacity-90 text-gray-950 rounded disabled:opacity-30 font-medium"
              title={captureOp === 'store' ? 'Store — capture le programmer seul (tenues + positions + moves en jeu) et le relâche' : captureOp === 'scope' ? 'Capture filtrée par les catégories cochées' : "Capture complète de l’état"}
            >
              {captureOp === 'store' ? '★ Store' : '● Cap'}
            </button>
            <button
              onClick={() => handleStoreCue(`Cue ${cues.length + 1}`)}
              className="flex-shrink-0 px-2 py-1 text-xs bg-stagespace-tracking/25 hover:bg-stagespace-tracking/40 text-stagespace-tracking rounded font-medium active:scale-95"
              title={`Capture instantanée — stocke l'état en « Cue ${cues.length + 1} » (renommable après)`}
            >
              ⚡
            </button>
          </>
        )}
      </div>
      {isScoped && (
        <div className="flex flex-wrap gap-x-2 gap-y-0.5 pb-0.5">
          {(Object.keys(FULL_SCOPE) as (keyof CueScope)[]).map((k) => (
            <label key={k} className="flex items-center gap-0.5 cursor-pointer" title={`Catégorie ${k}`}>
              <input
                type="checkbox"
                checked={scopeFlags[k]}
                onChange={() => setScopeFlags((prev) => ({ ...prev, [k]: !prev[k] }))}
                className="w-2.5 h-2.5 accent-stagespace-conduite"
              />
              <span className="text-gray-500 text-[9px] uppercase tracking-wider">{k.replace('_', ' ')}</span>
            </label>
          ))}
        </div>
      )}
      </div>
      )}

      <div className="flex-1 overflow-y-auto">
        {cues.length === 0 ? (
          <div className="px-3 py-3">
            <EmptyState
              size="sm"
              title="No cues"
              hint="A cue snapshots all running moves — store one, recall it live (Shift+Enter)."
            />
          </div>
        ) : (
          <div className="divide-y divide-stagespace-border">
            {cues.map((cue, idx) => (
              <React.Fragment key={cue.id}>
              <div
                key={cue.id + '-row'}
                className={`px-3 py-2 flex items-center gap-2 cursor-pointer transition-colors ${
                  idx === currentCueIndex
                    ? 'bg-stagespace-conduite/15 border-l-2 border-stagespace-conduite'
                    : cue.id === armedCueId
                      ? 'bg-stagespace-conduite/10 ring-1 ring-inset ring-stagespace-conduite/60'
                      : 'hover:bg-gray-800/50'
                }`}
                onClick={() => setArmedCueId(cue.id === armedCueId ? null : cue.id)}
                onDoubleClick={() => {
                  setArmedCueId(null);
                  doCueRecallById(cue.id, undefined, 'cuelist');
                }}
                onContextMenu={(e) => {
                  if (readonly) return;
                  e.preventDefault();
                  setCtxMenu({ x: e.clientX, y: e.clientY, cue });
                }}
                title={idx === currentCueIndex ? 'Current cue' : 'Click = arm · double-click = RECALL (replaces the whole scene)'}
              >
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleExpanded(cue.id);
                  }}
                  onDoubleClick={(e) => e.stopPropagation()}
                  className="text-gray-500 hover:text-white flex-shrink-0 -ml-1"
                  title="Inspect — what this cue recorded (moves, zones, modulations, positions)"
                  aria-label="Inspect cue contents"
                >
                  {expandedIds.has(cue.id) ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                </button>
                <span className="text-gray-500 text-xs tabular-nums w-6 flex flex-col items-center">
                  {idx + 1}
                  {cue.id === armedCueId && !readonly && (
                    <span className="flex gap-0.5" onClick={(e) => e.stopPropagation()}>
                      <button onClick={() => moveCue(cue.id, -1)} className="text-gray-500 hover:text-white" title="Move up">↑</button>
                      <button onClick={() => moveCue(cue.id, 1)} className="text-gray-500 hover:text-white" title="Move down">↓</button>
                    </span>
                  )}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="text-white text-xs font-medium truncate flex items-center gap-1">
                    {/* Nom + n° en readout — l'édition des paramètres
                        vit dans l'inspector (doctrine examen/édition à
                        droite) ; la row est navigation/exécution pure. */}
                    {cue.name}
                    {cue.cue_number && (
                      <span className="text-stagespace-conduite text-[10px] font-mono">{cue.cue_number}</span>
                    )}
                    {cue.id === armedCueId && (() => {
                      // Même contrat que le backend : scope gate chaque
                      // catégorie + matching par movement.id (le backend
                      // compare active_ids à cue.moves[].id — pas de name).
                      const scope = cue.scope ?? {};
                      const movesOn = scope.moves !== false;
                      const posOn = scope.positions !== false;
                      const activeIds = new Set(movements.map((m) => m.id));
                      const start = movesOn ? (cue.moves ?? []).filter((m) => !activeIds.has(m.id)).length : 0;
                      const stop = movesOn && cue.mode !== 'Tracking'
                        ? movements.filter((m) => !(cue.moves ?? []).some((cm) => cm.id === m.id)).length
                        : 0;
                      const pos = posOn ? Object.keys(cue.manual_positions ?? {}).length : 0;
                      const parts = [
                        start > 0 && `+${start}m`,
                        stop > 0 && `−${stop}m`,
                        pos > 0 && `${pos}pos`,
                      ].filter(Boolean).join(' ');
                      return parts ? <span className="text-[9px] text-stagespace-derived font-mono" title="audition : ce que la cue va toucher (scope-respecté)">{parts}</span> : null;
                    })()}
                    {cue.mode === 'Tracking' && (
                      <Badge className="bg-stagespace-tracking/25 text-stagespace-tracking">TRK</Badge>
                    )}
                    {(cue.pre_wait ?? 0) > 0 && (
                      <Badge>w{cue.pre_wait}s</Badge>
                    )}
                    {cue.follow != null && (
                      <Badge
                        danger={idx + 1 === cues.length}
                        title={
                          idx + 1 === cues.length
                            ? 'Follow has no next cue — it will never fire'
                            : 'auto-follow (s)'
                        }
                      >
                        f{cue.follow}s{idx + 1 === cues.length ? '!' : ''}
                      </Badge>
                    )}
                    {cue.timecode != null && (
                      <Badge>TC</Badge>
                    )}
                    {pending?.cueId === cue.id && (
                      <PendingCountdown deadline={pending.deadline} kind={pending.kind} />
                    )}
                  </div>
                  <div className="text-gray-400 text-xs truncate flex items-center gap-1.5">
                    {(cue.moves?.length ?? 0) > 0 ? (
                      // Snapshot contents — names rather than a bare count:
                      // a cue is a scene, "Move1+Move3" says WHICH pads it
                      // froze (truncate + title pour les longues listes).
                      <span title={cue.moves!.map((m) => m.name).join(' + ')}>
                        {cue.moves!.length}▸ {cue.moves!.map((m) => m.name).join('+')}
                      </span>
                    ) : (cue.active_move_ids?.length ?? 0) > 0 && (
                      <span>{cue.active_move_ids?.length} move(s)</span>
                    )}
                    <span>· {cue.fade_duration}s</span>

                  </div>
                </div>
                {!readonly && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      duplicateCue(cue.id);
                    }}
                    className="text-gray-400 hover:text-white text-xs px-1"
                    title="Duplicate — clone this cue's snapshot (cue_number reset)"
                  >
                    <Copy size={11} />
                  </button>
                )}
                {!readonly && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setPendingDelete({ id: cue.id, name: cue.name });
                    }}
                    className="text-gray-400 hover:text-stagespace-danger text-xs px-1"
                    title="Delete"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
              {/* Inspection CO1 — le contenu enregistré, structuré par
                  catégorie. Surface de lecture pure : extraction (CO2) et
                  recall partiel (CO3) y trouveront leurs contrôles. */}
              {expandedIds.has(cue.id) && (
                <div className="mx-2 mb-1.5">
                  <CueContents cue={cue} manualOscIds={manualOscIds} />
                </div>
              )}
              </React.Fragment>
            ))}
          </div>
        )}
      </div>

      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          header={ctxMenu.cue.name}
          onClose={() => setCtxMenu(null)}
          items={[
            { label: 'Duplicate', onClick: () => duplicateCue(ctxMenu.cue.id) },
            {
              label: 'Delete…',
              danger: true,
              onClick: () => setPendingDelete({ id: ctxMenu.cue.id, name: ctxMenu.cue.name }),
            },
          ]}
        />
      )}

      {pendingDelete && (
        <ConfirmModal
          title="Delete the cue"
          message={
            <>
              Delete <span className="text-white font-semibold">« {pendingDelete.name} »</span> ?
              <br />
              <span className="text-gray-500">Permanent — the cue cannot be recovered.</span>
            </>
          }
          onConfirm={() => {
            deleteCue(pendingDelete.id);
            setPendingDelete(null);
          }}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
};

export default CuelistPanel;


/// Compte à rebours du timer pendu (pre-wait/follow) sur une cue.
function PendingCountdown({ deadline, kind }: { deadline: number; kind: 'pre_wait' | 'follow' }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 200);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, (deadline - Date.now()) / 1000);
  return (
    <Badge className="bg-stagespace-conduite/70 text-white" title={kind}>
      {kind === 'pre_wait' ? 'in' : 'follow'} {left.toFixed(1)}s
    </Badge>
  );
}

/// Dry-run — le contrôle partagé OscArmToggle (même sémantique que
/// StatusBar/Perform : armed = rouge « sortie chaude », dry-run = neutre).

/// Statut timecode : TC courant (HH:MM:SS:FF) ou "TC lost" si silence >1s.
function TcStatus() {
  const tc = useCuelistStore((s) => s.lastTimecode);
  const at = useCuelistStore((s) => s.lastTimecodeAt);
  const chaseOn = useCuelistStore((s) => s.tcChaseEnabled);
  const setChase = useCuelistStore((s) => s.setTcChaseEnabled);
  const fps = useGraphStore((s) => s.timecodeFps);
  const setFps = useGraphStore((s) => s.setTimecodeFps);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);
  // Applique la valeur persistée au receiver au montage — la conversion
  // HH:MM:SS:FF côté backend doit correspondre à l'affichage ici.
  useEffect(() => {
    setFps(fps);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- apply persisted value once
  }, []);
  const fmt = (s: number) => {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = Math.floor(s % 60);
    const f = Math.floor((s % 1) * fps);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}:${String(f).padStart(2, '0')}`;
  };
  const lost = tc == null || Date.now() - at > 1000;
  return (
    <span className="ml-auto flex items-center gap-1.5 text-[10px]">
      <OscArmToggle />
      <button
        onClick={() => setChase(!chaseOn)}
        className={`px-1.5 py-0.5 rounded border ${chaseOn ? 'border-stagespace-live/40 text-stagespace-live' : 'border-gray-600 text-gray-500'}`}
        title="TC chase"
      >
        TC chase
      </button>
      <span className="font-mono text-gray-400">{lost ? 'TC lost' : fmt(tc!)}</span>
      <select
        value={fps}
        onChange={(e) => setFps(Number(e.target.value))}
        className="bg-transparent border border-gray-600 rounded text-gray-400 px-0.5"
        title="Timecode frame rate"
      >
        {[24, 25, 30].map((f) => <option key={f} value={f}>{f}fps</option>)}
      </select>
    </span>
  );
}

/// Checkboxes de scope pour une cue Tracking.
