import React from 'react';
import { useGraphStore } from '../../store/useGraphStore';
import { toast } from '../../utils/toast-helpers';
import { Section } from '../ui/Section';
import { NumField } from '../ui/NumField';
import { SelectField } from '../ui/SelectField';
import { InspectorHeader } from '../ui/InspectorHeader';
import { doModulationEdit } from '../../utils/liveActionsSpatial';
import {
  SPATIAL_CHANNELS,
  modulationToParamsFull,
  type ChannelModulation,
  type KinematicSourceName,
  type SpatialChannelName,
} from '../../store/slices/spatialFxSlice';

/// UNE LIGNE PAR CONTRÔLE — le même layout que le ZoneInspector (décision
/// owner, panneaux de propriétés Blender) : label uppercase à gauche,
/// champ pleine largeur, primitives design-system scrubbables. Le scrub
/// émet en continu — le write-through debouncé à 100ms absorbe.
function Row({ label, title, children }: { label: string; title?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2" title={title}>
      <span className="text-gray-500 text-[9px] uppercase tracking-wider w-14 flex-shrink-0 truncate">
        {label}
      </span>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}

const SOURCE_OPTIONS: { value: KinematicSourceName; label: string }[] = [
  { value: 'Speed', label: 'speed — trajectory speed (m/s)' },
  { value: 'Acceleration', label: 'accel — speed variation' },
  { value: 'Jerk', label: 'jerk — acceleration variation' },
  { value: 'AngularSpeed', label: 'angvel — around the listener (°/s)' },
];

/// Surface d'édition LIVE d'une modulation — le pendant modulation du
/// ZoneInspector, même discipline : pas de submit, patch optimiste
/// immédiat + push runtime debouncé à 100ms (`update_channel_modulation`
/// — le chemin IPC n'existait pas avant cet inspector). Les champs
/// relisent le store à chaque write : deux champs touchés dans le même
/// batch ne se marchent pas dessus.
export default function ModulationInspector({ modulationId }: { modulationId: string }) {
  const mod = useGraphStore((s) => s.modulations.find((m) => m.id === modulationId) ?? null);
  const updateModulation = useGraphStore((s) => s.updateModulation);
  const patchModulationLocal = useGraphStore((s) => s.patchModulationLocal);
  const setEditingModulationId = useGraphStore((s) => s.setEditingModulationId);
  const manualOscIds = useGraphStore((s) => s.manualOscIds);

  // Modulation supprimée par ailleurs → sortir du mode inspection plutôt
  // qu'éditer un fantôme.
  React.useEffect(() => {
    if (mod === null) setEditingModulationId(null);
  }, [mod, setEditingModulationId]);

  const debounce = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = React.useRef<ChannelModulation | null>(null);
  React.useEffect(() => {
    return () => {
      if (debounce.current) clearTimeout(debounce.current);
    };
  }, []);

  if (!mod) return null;

  const write = (updater: (m: ChannelModulation) => ChannelModulation) => {
    const freshest = useGraphStore.getState().modulations.find((m) => m.id === modulationId) ?? mod;
    const updated = updater(freshest);
    // Capture write-through — les champs automatisables (scale/offset/
    // min/max) deviennent des keyframes mod:<clé>:<champ> sur SPATIALFX
    // pendant une prise ; no-op hors prise. L'édition live d'une règle
    // EST un geste de performance — le substrat de lecture le savait
    // déjà, la capture rejoignait.
    doModulationEdit(freshest, updated);
    patchModulationLocal(mod.id, updated);
    pending.current = updated;
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {
      const m = pending.current;
      if (!m) return;
      pending.current = null;
      updateModulation(m.id, modulationToParamsFull(m)).catch((e) =>
        toast.error(`Kinematic rule update failed: ${e}`));
    }, 100);
  };

  // Namespace boundary (AGENTS.md) : `object` est un obj_index backend,
  // l'opérateur parle en track_id — conversion par la mapping courante,
  // jamais d'arithmétique ±1. null = tous les objets.
  const objectTrack = mod.object === null ? null : (manualOscIds[mod.object] ?? null);
  const writeTrack = (trackId: number | null) => {
    if (trackId === null) {
      write((m) => ({ ...m, object: null }));
      return;
    }
    const obj = manualOscIds.indexOf(trackId);
    if (obj < 0) return; // track inconnue — refus silencieux, le champ reprendra la valeur du store
    write((m) => ({ ...m, object: obj }));
  };

  return (
    <div className="h-full flex flex-col overflow-hidden bg-stagespace-panel">
      <InspectorHeader
        type="kinematic"
        tone="text-stagespace-modulation"
        name={mod.name}
        onRename={(n) => write((m) => ({ ...m, name: n }))}
        badges={
          mod.held ? (
            <span
              className="px-1.5 py-0.5 rounded text-[10px] font-semibold border text-stagespace-warning border-stagespace-warning/50 bg-stagespace-warning/10"
              title="Held — this modulation belongs to the programmer and dominates recalls"
            >
              held
            </span>
          ) : undefined
        }
        onClose={() => setEditingModulationId(null)}
        closeTitle="Close kinematic inspector — end editing (the context below resurfaces)"
      />
      {!mod.name.trim() && (
        <div className="px-3 py-1 text-stagespace-warning/80 text-xs border-b border-gray-700/50" title="Score curves address modulations by name">
          no name — no score
        </div>
      )}
      <div
        className="px-3 py-1 text-stagespace-osc/70 text-[10px] font-mono border-b border-gray-700/50 select-all"
        title="OSC IN — destination address for driving this rule's scale/offset/min/max (OSC mappings panel). The stable id always works; the proper name does too once set."
      >
        osc → modparam:{mod.name.trim() || mod.id}:scale
      </div>

      <div className="flex-1 overflow-y-auto">
        <Section title="Rule">
          <div className="space-y-1">
            <Row label="source" title="Kinematic measure driving the channel">
              <SelectField
                value={mod.source}
                options={SOURCE_OPTIONS}
                aria-label="Kinematic source"
                onChange={(v) => write((m) => ({ ...m, source: v as KinematicSourceName }))}
              />
            </Row>
            <Row label="channel" title="Spatial channel written by the rule — value = clamp(source × scale + offset, min, max)">
              <SelectField
                value={mod.channel}
                options={SPATIAL_CHANNELS.map((c) => ({ value: c, label: c.toLowerCase() }))}
                aria-label="Kinematic channel"
                onChange={(v) => write((m) => ({ ...m, channel: v as SpatialChannelName }))}
              />
            </Row>
            <Row label="scale" title="Gain applied to the measure before the offset">
              <NumField
                value={mod.scale}
                aria-label="Kinematic scale"
                step={0.05}
                onChange={(v) => { if (v !== null) write((m) => ({ ...m, scale: v })); }}
              />
            </Row>
            <Row label="offset" title="Added after the scale">
              <NumField
                value={mod.offset}
                aria-label="Kinematic offset"
                step={0.05}
                onChange={(v) => { if (v !== null) write((m) => ({ ...m, offset: v })); }}
              />
            </Row>
            <Row label="min" title="Lower bound of the result — empty = unbounded (−∞)">
              <NumField
                value={mod.min}
                aria-label="Kinematic min"
                step={0.05}
                onChange={(v) => write((m) => ({ ...m, min: v }))}
              />
            </Row>
            <Row label="max" title="Upper bound of the result — empty = unbounded (+∞)">
              <NumField
                value={mod.max}
                aria-label="Kinematic max"
                step={0.05}
                onChange={(v) => write((m) => ({ ...m, max: v }))}
              />
            </Row>
            <Row label="track" title="Object the measure is taken on — empty = all objects">
              <NumField
                value={objectTrack}
                aria-label="Kinematic track"
                step={1}
                min={1}
                onChange={(v) => writeTrack(v === null ? null : Math.round(v))}
              />
            </Row>
          </div>
        </Section>

        {mod.source === 'AngularSpeed' && (
          <Section title="Listener">
            <Row label="position" title="Angular speed is measured around this point">
              <div className="flex gap-1">
                {([0, 1, 2] as const).map((k) => (
                  <div key={k} className="flex-1 flex items-center gap-0.5 min-w-0">
                    <span className="text-gray-600 text-[9px] font-mono flex-shrink-0">{'xyz'[k]}</span>
                    <NumField
                      value={mod.listener[k]}
                      aria-label={`Listener ${'xyz'[k]}`}
                      step={0.1}
                      onChange={(v) => {
                        if (v === null) return;
                        write((m) => {
                          const listener = [...m.listener] as [number, number, number];
                          listener[k] = v;
                          return { ...m, listener };
                        });
                      }}
                    />
                  </div>
                ))}
              </div>
            </Row>
          </Section>
        )}
      </div>
    </div>
  );
}
