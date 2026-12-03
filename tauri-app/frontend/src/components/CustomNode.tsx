import React, { useState, useRef, useCallback } from 'react';
import { X, Check } from 'lucide-react';
import { Handle, Position, NodeProps, type Node } from '@xyflow/react';
import { useGraphStore, NodeType } from '../store/useGraphStore';
import { useGlobalGraphStore } from '../store/useGlobalGraphStore';
import { useSignalGraphStore } from '../store/useSignalGraphStore';
import { PARAM_SCHEMA, pluginNodeSchema, pluginParamsOnSwitch, type ParamDef, type NodeParamValue, type GraphNode } from './nodeParamSchema';
import { isSourceNode, isTerminalNode, isBinaryComposite, getInputPorts, getOutputPorts, PORT_COLORS } from '../utils/connectionRules';
import { parseTrackIds } from '../utils/trackIds';
import { signalTargetOptions, modulatedParamTargets, signalTargetLabel } from '../utils/signalTargets';
import { LinkedTracksField, NODE_INPUT_CLS } from './editor/LinkedTracksField';
import { ParamInput } from './ParamInput';
import ContextMenu from './ui/ContextMenu';
import { useModulationNavStore } from '../store/useModulationNavStore';
import { PORT_TEXT_COLORS } from '../utils/connectionRules';

const AUDIO_NODE_TYPES = new Set(['BPM', 'AudioAmplitude', 'AudioSpectrum', 'AudioAmplitudeFalloff']);

interface CustomNodeData extends Record<string, unknown> {
  label: string;
  type: NodeType;
  params: Record<string, NodeParamValue>;
}

type AppNode = Node<CustomNodeData>;

const CustomNode: React.FC<NodeProps<AppNode>> = ({ data, id, selected }) => {
  const [expanded, setExpanded] = useState(false);
  const [trackIdsText, setTrackIdsText] = useState<string | null>(null);
  const [paramMenu, setParamMenu] = useState<{ x: number; y: number; key: string; label: string } | null>(null);
  const updateNodeData = useGraphStore((s) => s.updateNodeData);
  // Nodes du graph global : les params s'écrivent dans le store global
  // (le pushGlobalGraph debounced du NodeEditor propage au backend)
  const isGlobalNode = useGlobalGraphStore((s) => s.nodes.some((n) => n.id === id));
  const updateGlobalNodeData = useGlobalGraphStore((s) => s.updateNodeData);
  // Idem pour le graph signal (modulation) — sans ça les edits de params
  // tombaient dans le store move (id inconnu → drop silencieux).
  const isSignalNode = useSignalGraphStore((s) => s.nodes.some((n) => n.id === id));
  const updateSignalNodeData = useSignalGraphStore((s) => s.updateNodeData);
  // Plugin : le schema vient du manifeste (résolu via params.plugin_id) et
  // le label affiché est le nom déclaré — sinon les tables statiques.
  const isPluginNode = data.type === 'Plugin';
  const pluginId = isPluginNode ? (data.params?.plugin_id as string | undefined) : undefined;
  const plugins = useGraphStore((s) => s.plugins);
  const pluginsLoaded = useGraphStore((s) => s.pluginsLoaded);
  const pluginManifest = isPluginNode
    ? (plugins.find((m) => m.id === pluginId) ?? null)
    : null;
  // Plugin désinstallé (ou .hfg d'une autre machine) — badge persistant,
  // plus visible qu'un toast éphémère à chaque édition. Un plugin_id vide
  // est juste "non configuré", pas cassé.
  const pluginMissing = isPluginNode && pluginsLoaded && !!pluginId && !pluginManifest;
  const schema = isPluginNode
    ? pluginNodeSchema(data.params, pluginManifest ? [pluginManifest] : [])
    : (PARAM_SCHEMA[data.type] ?? []);
  // Label affiché : le nom d'instance (renommable, persisté dans le
  // graphe) — le manifeste plugin ne sert que de fallback.
  const displayLabel = data.label || pluginManifest?.name || String(data.type);
  const [editingLabel, setEditingLabel] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pluginKind = pluginManifest?.kind;
  const hasInput = !isSourceNode(data.type);
  const hasOutput = !isTerminalNode(data.type);
  const isBinary = isBinaryComposite(data.type)
    || (isPluginNode && pluginKind === 'composite');
  const inputPorts = getInputPorts(data.type, pluginKind);

  // Nodes du graphe du move en cours d'édition — cibles `param:` des
  // SignalOut en contexte modulation per-move.
  const moveNodes = useGraphStore((s) => s.nodes);
  const editingSlotId = useGraphStore((s) => s.editingSlotId);
  const slotSignalNodes = useGraphStore(
    (s) => s.moveSlots.find((sl) => sl.id === s.editingSlotId)?.signalGraph?.nodes,
  );
  // Params de CE node ciblés par la modulation per-move → indicateur dot.
  const isMoveNode = !isGlobalNode && !isSignalNode;
  const modulatedTargets = isMoveNode && editingSlotId && slotSignalNodes
    ? modulatedParamTargets({ id, data } as unknown as GraphNode, slotSignalNodes)
    : new Map<string, string[]>();
  const modulated = new Set(modulatedTargets.keys());

  // Diagnostics backend injectés par NodeEditor (data.issueMessages) —
  // tooltip sur le header listant erreurs/warnings du node.
  const issueMessages = (data as { issueMessages?: string[] }).issueMessages ?? [];

  // Audio live indicator — pour les nodes audio, afficher les valeurs live
  // Optimisation: seuls les nodes audio se re-subscribe à audioState (60fps)
  // Les autres nodes retournent null → pas de re-render
  const isAudioNode = AUDIO_NODE_TYPES.has(data.type);
  const audioState = useGraphStore((s) =>
    isAudioNode ? s.audioState : null
  );
  const audioBpm = audioState?.bpm?.bpm ?? null;
  const audioRms = audioState?.amplitude?.rms ?? null;
  const audioBass = audioState?.amplitude?.bass ?? null;
  const audioMid = audioState?.amplitude?.mid ?? null;
  const audioHigh = audioState?.amplitude?.high ?? null;

  const handleChange = useCallback((key: string, value: NodeParamValue) => {
    let params = { ...data.params, [key]: value };
    // Switch de plugin : backfill des defaults du nouveau manifeste pour
    // les clés absentes (les clés propres à l'ancien plugin restent,
    // ignorées par le host).
    if (isPluginNode && key === 'plugin_id' && typeof value === 'string') {
      params = pluginParamsOnSwitch(
        plugins.find((m) => m.id === value),
        params,
      );
    }
    if (isGlobalNode) {
      updateGlobalNodeData(id, { params });
      return; // pushGlobalGraph (debounced) gère la propagation backend
    }
    if (isSignalNode) {
      updateSignalNodeData(id, { params });
      return; // pushSignalGraph (debounced) gère la propagation backend
    }
    updateNodeData(id, { params });
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      useGraphStore.getState().updateGraphLive();
    }, 150);
  }, [id, data.params, updateNodeData, isGlobalNode, updateGlobalNodeData, isSignalNode, updateSignalNodeData, isPluginNode, plugins]);

  const blurOnEnter = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
  };

  /// Renommage d'instance (double-clic header) — écrit `data.label` dans
  /// le store du graphe propriétaire ; le backend ne lit que type+params,
  /// le label est purement documentaire (et persisté dans le .hfg).
  const commitLabel = useCallback((raw: string) => {
    const setData = isGlobalNode
      ? updateGlobalNodeData
      : isSignalNode ? updateSignalNodeData : updateNodeData;
    setData(id, { label: raw.trim() || pluginManifest?.name || String(data.type) });
    setEditingLabel(false);
  }, [id, isGlobalNode, updateGlobalNodeData, isSignalNode, updateSignalNodeData, updateNodeData, pluginManifest, data.type]);

  const renderInput = (def: ParamDef) => {
    const value = data.params?.[def.key];

    // Cible SignalOut : select macros + params modulables du graphe du
    // move édité — cas node-spécifique, pas un type ParamDef générique.
    if ((def.type === 'text' || def.type === 'string') && data.type === 'SignalOut' && def.key === 'target') {
      const options = signalTargetOptions(moveNodes as unknown as GraphNode[]);
      const current = typeof value === 'string' ? value : '';
      return (
        <select
          value={current}
          onChange={(e) => {
            handleChange(def.key, e.target.value);
            e.currentTarget.blur();
          }}
          onKeyDown={blurOnEnter}
          className={NODE_INPUT_CLS}
        >
          <option value="">(inert)</option>
          {current !== '' && !options.some((o) => o.value === current) && (
            // Cible valide hors options générées (type-wide à une instance,
            // node édité depuis) — label friendly, pas la valeur brute (A2.9).
            <option value={current}>{signalTargetLabel(current, moveNodes as unknown as GraphNode[])}</option>
          )}
          {options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      );
    }

    // Rendu générique unique — variante 'compact' (inputs nus du node).
    return (
      <ParamInput
        def={def}
        value={value}
        variant="compact"
        onChange={(v) => handleChange(def.key, v)}
      />
    );
  };

  // track_ids peut être une string (default du spec `""` avant commit)
  // ou un array (après commit) — le cast naïf + `?? []` crashait le
  // canvas à l'ajout d'un node Objects frais ("".join n'existe pas).
  const rawTrackIds = data.params?.track_ids;
  const trackIdsValue = trackIdsText !== null
    ? trackIdsText
    : Array.isArray(rawTrackIds) ? rawTrackIds.join(', ') : String(rawTrackIds ?? '');
  const applyTrackIds = (ids: number[]) => {
    handleChange('track_ids', ids);
    handleChange('n_objects', ids.length);
    useGraphStore.getState().setManualOscIds(ids);
  };
  const commitTrackIds = () => {
    // Syntaxe ranges partagée avec le CLI (A6.1) : "1-4, 7, 9-12".
    applyTrackIds(parseTrackIds(trackIdsText ?? ''));
    setTrackIdsText(null);
  };
  const pickTrackIds = (ids: number[]) => {
    applyTrackIds(ids);
    setTrackIdsText(null);
  };


  const outputPorts = getOutputPorts(data.type);

  // Rendu des handles — convention unique : TOUS les inputs en haut,
  // TOUS les outputs en bas (Max/MSP). Plusieurs ports sont répartis
  // horizontalement dans l'ordre de déclaration du spec.
  const renderInputHandles = () => {
    if (!hasInput) return null;
    const n = inputPorts.length;
    return inputPorts.map((p, i) => (
      <Handle
        key={p.name}
        type="target"
        position={Position.Top}
        id={p.name}
        style={{ left: `${((i + 1) / (n + 1)) * 100}%` }}
        className={`!w-3 !h-3 ${PORT_COLORS[p.port_type]}`}
        title={`${p.label} (${p.port_type})`}
      />
    ));
  };

  return (
    <div
      className={`bg-gray-800 border-2 rounded-lg shadow-lg min-w-[200px] transition-shadow hover:shadow-xl ${
        selected
          ? 'border-stagespace-accent shadow-[0_0_14px_rgba(59,130,246,0.35)]'
          : 'border-gray-700'
      }`}
      title={issueMessages.length > 0 ? issueMessages.join('\n') : undefined}
    >
      {renderInputHandles()}

      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-gray-700">
        <div className="flex items-center gap-1.5 min-w-0">
          {isAudioNode && audioRms !== null && (
            <span className="flex items-center gap-1 flex-shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-stagespace-live animate-pulse" />
              <span className="text-stagespace-live text-xs font-bold tracking-wider">LIVE</span>
            </span>
          )}
          {editingLabel ? (
            <input
              autoFocus
              defaultValue={displayLabel}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onBlur={(e) => commitLabel(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') commitLabel(e.currentTarget.value);
                if (e.key === 'Escape') setEditingLabel(false);
              }}
              className="nodrag nowheel bg-gray-900 text-white text-sm font-semibold rounded px-1 w-32 border border-stagespace-accent/60 focus:outline-none"
              aria-label="Rename node"
            />
          ) : (
            <span
              className="text-white text-sm font-semibold truncate cursor-text"
              title="Double-click to rename"
              onDoubleClick={(e) => {
                // stopPropagation : le dblclick node sert au switch
                // MoveRef — le label, lui, renomme.
                e.stopPropagation();
                setEditingLabel(true);
              }}
            >
              {displayLabel}
            </span>
          )}
          {pluginMissing && (
            <span
              className="flex-shrink-0 px-1 py-px rounded bg-stagespace-danger/20 text-stagespace-danger text-[11px] font-bold tracking-wide"
              title={`Plugin '${pluginId ?? ''}' not loaded — .ssx missing from the plugins folder`}
            >
              MISSING
            </span>
          )}
        </div>
        {schema.length > 0 && (
          <button
            onClick={() => setExpanded(!expanded)}
            className="nodrag text-gray-400 hover:text-white text-xs ml-2 px-1"
            aria-label={expanded ? 'Collapse' : 'Expand'}
          >
            {expanded ? '▾' : '▸'}
          </button>
        )}
      </div>

      {/* Audio live values — affiché sous le header pour les nodes audio actifs */}
      {isAudioNode && audioRms !== null && (
        <div className="px-3 py-1.5 bg-gray-900/60 border-b border-gray-700/50 space-y-1">
          {data.type === 'BPM' && audioBpm !== null && (
            <div className="flex items-center justify-between text-xs">
              <span className="text-gray-500">BPM live</span>
              <span className="text-stagespace-live font-mono font-bold">{audioBpm.toFixed(0)}</span>
            </div>
          )}
          {data.type === 'AudioAmplitude' && (
            <>
              <MiniBar label="RMS" value={audioRms ?? 0} color="bg-stagespace-accent" />
              <MiniBar label="Bass" value={audioBass ?? 0} color="bg-stagespace-accent" />
              <MiniBar label="Mid" value={audioMid ?? 0} color="bg-stagespace-accent" />
              <MiniBar label="High" value={audioHigh ?? 0} color="bg-stagespace-accent" />
            </>
          )}
          {data.type === 'AudioSpectrum' && audioState?.spectrum && (
            <div className="flex items-end gap-0.5 h-6">
              {audioState.spectrum.spectrum.slice(0, 16).map((v, i) => (
                <div
                  key={i}
                  className="flex-1 bg-gradient-to-t from-stagespace-accent to-stagespace-info rounded-sm transition-all duration-75"
                  style={{ height: `${Math.max(2, Math.min(100, v * 100))}%` }}
                />
              ))}
            </div>
          )}
          {data.type === 'AudioAmplitudeFalloff' && (
            <MiniBar label="RMS" value={audioRms ?? 0} color="bg-stagespace-accent" />
          )}
        </div>
      )}

      {/* Binary composite labels for A/B inputs */}
      {isBinary && hasInput && (
        <div className="flex justify-between px-1 py-0.5 text-xs text-gray-500 font-mono">
          <span className="text-gray-400">A</span>
          <span className="text-gray-400">B</span>
        </div>
      )}

      {/* Labels des ports multi-entrées — sous les handles du haut,
          dans le même ordre de déclaration. */}
      {inputPorts.length > 1 && (
        <div className="flex justify-around px-1 py-0.5 text-xs text-gray-500 font-mono">
          {inputPorts.map((p) => (
            <span key={p.name}>{p.name}</span>
          ))}
        </div>
      )}

      {/* Params */}
      {expanded && schema.length > 0 && (
        <div className="p-3 space-y-2">
          {schema.map((def) => {
            // Param intrinsèquement modulable (propriété du catalogue) —
            // distinct de la modulation effectivement disponible (un move
            // en cours d'édition, évalué au rendu du menu). Le menu reste
            // visible quand le prérequis manque — item grisé avec
            // explication, doctrine « dire pourquoi c'est grisé » — au lieu
            // de tomber silencieusement sur le menu node.
            const modulableParam = isMoveNode && def.modulable === true;
            return (
            <div
              key={def.key}
              className="flex flex-col gap-1"
              onContextMenu={(e) => {
                if (!modulableParam) return;
                e.preventDefault();
                e.stopPropagation();
                setParamMenu({ x: e.clientX, y: e.clientY, key: def.key, label: def.label });
              }}
            >
              <div className="flex items-center gap-1">
                <label className="text-gray-400 text-xs font-medium">
                  {def.label}
                </label>
                {modulated.has(def.key) && (
                  <button
                    type="button"
                    className="nodrag inline-block w-1.5 h-1.5 rounded-full bg-stagespace-modulation align-middle cursor-pointer hover:scale-150 transition-transform"
                    title={`Modulated by this move's signal graph — click to reveal (${(modulatedTargets.get(def.key) ?? []).join(', ')})`}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const target = (modulatedTargets.get(def.key) ?? [])[0];
                      if (editingSlotId && target) {
                        useModulationNavStore.getState().requestModulation('reveal', editingSlotId, target);
                      }
                    }}
                  />
                )}
              </div>
              {renderInput(def)}
            </div>
            );
          })}
          {data.type === 'Objects' && (
            <div className="mt-1 pt-2 border-t border-gray-700">
              <LinkedTracksField
                value={trackIdsValue}
                onChangeText={setTrackIdsText}
                onCommit={commitTrackIds}
                onPick={pickTrackIds}
                ids={(data.params?.track_ids as number[]) ?? []}
                maxShown={16}
              />
            </div>
          )}
          {data.type === 'DrawSpline' && (
            <SplineLibraryControls nodeId={id} currentPoints={typeof data.params?.points === 'string' ? data.params.points : ''} />
          )}
        </div>
      )}

      {/* DrawSpline quand collapsed : bibliothèque toujours visible */}
      {data.type === 'DrawSpline' && !expanded && (
        <div className="px-3 py-1.5 border-t border-gray-700">
          <SplineLibraryControls nodeId={id} currentPoints={typeof data.params?.points === 'string' ? data.params.points : ''} />
        </div>
      )}

      {/* Objects quand collapsed : éditeur de tracks toujours visible */}
      {data.type === 'Objects' && !expanded && (
        <div className="px-3 py-1.5 border-t border-gray-700">
          <LinkedTracksField
            value={trackIdsValue}
            onChangeText={setTrackIdsText}
            onCommit={commitTrackIds}
            onPick={pickTrackIds}
            ids={(data.params?.track_ids as number[]) ?? []}
            maxShown={12}
          />
        </div>
      )}

      {/* Output node : afficher le track_range et les tracks correspondants en permanence */}
      {data.type === 'Output' && (
        <div className="px-3 py-1.5 border-t border-gray-700">
          {data.params?.track_range ? (
            <>
              <label className="text-gray-400 text-xs font-mono">Track Range: {data.params.track_range}</label>
              <div className="flex flex-wrap gap-0.5 mt-1">
                {(() => {
                  const range = data.params.track_range as string;
                  let start = 0, end = 0;
                  if (range.includes('-')) {
                    const parts = range.split('-', 2);
                    start = parseInt(parts[0].trim()) || 0;
                    end = parts[1].trim() === '' ? 11 : (parseInt(parts[1].trim()) || 0);
                  } else {
                    start = parseInt(range.trim()) || 0;
                    end = start;
                  }
                  const ids: number[] = [];
                  for (let i = start; i <= end && i < start + 24; i++) ids.push(i);
                  return ids.map((id) => (
                    <span key={id} className="text-xs font-mono px-1 py-0.5 bg-stagespace-accent/10 text-stagespace-accent rounded">
                      {id}
                    </span>
                  ));
                })()}
              </div>
            </>
          ) : (
            <span className="text-gray-500 text-xs font-mono">Single output (all tracks)</span>
          )}
        </div>
      )}

      {/* Handles de sortie — en bas, ordre déclaré (DrawSpline a deux
          sorties : out Positions + spline Spline) */}
      {hasOutput &&
        outputPorts.map((p, i) => (
          <Handle
            key={p.name}
            type="source"
            position={Position.Bottom}
            id={p.name}
            style={{ left: `${((i + 1) / (outputPorts.length + 1)) * 100}%` }}
            className={`!w-3 !h-3 ${PORT_COLORS[p.port_type]}`}
            title={`${p.label} (${p.port_type})`}
          />
        ))}

      {paramMenu && (
        <ContextMenu
          x={paramMenu.x}
          y={paramMenu.y}
          header={`${displayLabel} · ${paramMenu.label}`}
          onClose={() => setParamMenu(null)}
          items={[
            {
              label: `Modulate ${paramMenu.label}`,
              disabled: !editingSlotId,
              title: editingSlotId
                ? undefined
                : 'Select a move in the Moves table first — modulation targets a move param',
              onClick: () => {
                if (!editingSlotId) return;
                const target = (modulatedTargets.get(paramMenu.key) ?? [])[0] ?? `param:${id}:${paramMenu.key}`;
                useModulationNavStore.getState().requestModulation('modulate', editingSlotId, target);
              },
            },
          ]}
        />
      )}
    </div>
  );
};

const MiniBar: React.FC<{ label: string; value: number; color: string }> = ({ label, value, color }) => (
  <div className="flex items-center gap-1.5">
    <span className="text-gray-500 text-xs w-7">{label}</span>
    <div className="flex-1 h-1.5 bg-gray-950 rounded-full overflow-hidden">
      <div
        className={`h-full ${color} transition-all duration-75 rounded-full`}
        style={{ width: `${Math.min(100, value * 100)}%` }}
      />
    </div>
    <span className="text-gray-400 text-xs font-mono w-6 text-right">{(value * 100).toFixed(0)}</span>
  </div>
);

// ── SplineLibraryControls ──────────────────────────────────────────────────
// Bouton sauvegarder + dropdown charger pour les nodes DrawSpline.
const SplineLibraryControls: React.FC<{ nodeId: string; currentPoints: string }> = ({
  nodeId,
  currentPoints,
}) => {
  const savedSplines = useGraphStore((s) => s.savedSplines);
  const saveSpline = useGraphStore((s) => s.saveSpline);
  const deleteSpline = useGraphStore((s) => s.deleteSpline);
  const updateNodeData = useGraphStore((s) => s.updateNodeData);
  const [showSave, setShowSave] = useState(false);
  const [splineName, setSplineName] = useState('');

  const handleSave = () => {
    const name = splineName.trim() || `Spline ${new Date().toLocaleTimeString()}`;
    saveSpline(name, currentPoints);
    setSplineName('');
    setShowSave(false);
  };

  const handleLoad = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const splineId = e.target.value;
    if (!splineId) return;
    const spline = savedSplines.find((s) => s.id === splineId);
    if (spline) {
      updateNodeData(nodeId, { params: { points: spline.points } });
    }
    e.target.value = '';
  };

  const handleDelete = (splineId: string) => {
    deleteSpline(splineId);
  };

  return (
    <div className="mt-2 pt-2 border-t border-gray-700 space-y-1.5">
      <label className={`${PORT_TEXT_COLORS.Spline} text-xs font-mono`}>Spline Library</label>

      {/* Charger depuis la bibliothèque */}
      {savedSplines.length > 0 && (
        <select
          onChange={handleLoad}
          defaultValue=""
          className="nodrag w-full px-2 py-1 bg-gray-900 text-gray-300 text-xs font-mono rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none"
        >
          <option value="" disabled>Load a spline...</option>
          {savedSplines.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
      )}

      {/* Liste des splines sauvegardées avec bouton delete */}
      {savedSplines.length > 0 && (
        <div className="space-y-0.5 max-h-24 overflow-y-auto">
          {savedSplines.map((s) => (
            <div key={s.id} className="flex items-center justify-between text-xs">
              <span className="text-gray-400 font-mono truncate flex-1">{s.name}</span>
              <button
                onClick={() => handleDelete(s.id)}
                className="nodrag text-stagespace-danger/70 hover:text-stagespace-danger px-1"
                title="Delete"
              ><X size={10} /></button>
            </div>
          ))}
        </div>
      )}

      {/* Sauvegarder la spline actuelle */}
      {showSave ? (
        <div className="flex gap-1">
          <input
            type="text"
            value={splineName}
            onChange={(e) => setSplineName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') handleSave(); if (e.key === 'Escape') setShowSave(false); }}
            placeholder="Nom de la spline..."
            autoFocus
            className="nodrag flex-1 px-2 py-1 bg-gray-900 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none"
          />
          <button
            onClick={handleSave}
            className="nodrag text-stagespace-accent hover:text-stagespace-info text-xs px-2"
            title="Confirmer"
          ><Check size={10} /></button>
          <button
            onClick={() => setShowSave(false)}
            className="nodrag text-gray-500 hover:text-gray-400 text-xs px-2"
            title="Cancel"
          ><X size={10} /></button>
        </div>
      ) : (
        <button
          onClick={() => setShowSave(true)}
          className="nodrag w-full text-xs text-stagespace-accent hover:text-stagespace-info border border-stagespace-accent/40 hover:border-stagespace-accent rounded py-1"
        >
          + Save this spline
        </button>
      )}
    </div>
  );
};

export default CustomNode;
