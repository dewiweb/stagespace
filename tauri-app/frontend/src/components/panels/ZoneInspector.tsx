import React from 'react';
import { X } from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import { toast } from '../../utils/toast-helpers';
import { safeInvoke } from '../../utils/tauri';
import { Section } from '../ui/Section';
import { TrackGrid } from '../TrackGrid';
import Slider from '../ui/Slider';
import {
  SPATIAL_CHANNELS,
  zoneToParamsFull,
  type SpatialChannelName,
  type Zone,
} from '../../store/slices/spatialFxSlice';
import type { ZoneEffect } from '../../types/generated/ZoneEffect';

const inputCls =
  'w-full px-2 py-1 bg-gray-800 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none font-mono';
const selectCls =
  'w-full px-2 py-1.5 bg-gray-800 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none';

type EffectKind = NonNullable<ZoneEffect>['kind'];

const EFFECT_OPTIONS: { value: 'none' | EffectKind; label: string }[] = [
  { value: 'none', label: 'no position effect' },
  { value: 'repel', label: 'repel — push objects out' },
  { value: 'attract', label: 'attract — pull toward center' },
  { value: 'dampen', label: 'dampen — damp toward center' },
  { value: 'vortex', label: 'vortex — swirl around center' },
  { value: 'wind', label: 'wind — directional push + drag' },
  { value: 'rail', label: 'rail — channel motion along axis' },
  { value: 'turbulence', label: 'turbulence — seeded buffet' },
];

/// Petit champ numérique à commit explicite (Enter/blur, Esc annule) —
/// la saisie libre ne doit pas pousser des états partiels au runtime
/// à chaque frappe (contrairement aux sliders, continus et toujours valides).
function NumField({
  value,
  onCommit,
  label,
  width = 'w-14',
}: {
  value: number;
  onCommit: (v: number) => void;
  label?: string;
  width?: string;
}) {
  const [draft, setDraft] = React.useState<string | null>(null);
  const commit = () => {
    if (draft !== null) {
      const v = parseFloat(draft);
      if (Number.isFinite(v)) onCommit(v);
    }
    setDraft(null);
  };
  return (
    <input
      value={draft ?? String(Math.round(value * 100) / 100)}
      aria-label={label}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setDraft(null);
      }}
      className={`${inputCls} ${width} px-1 py-0.5 text-center`}
    />
  );
}

/// Triple x/y/z pour les positions/directions — commit par champ.
function Vec3Fields({
  value,
  onCommit,
  labels,
}: {
  value: [number, number, number];
  onCommit: (v: [number, number, number]) => void;
  labels: [string, string, string];
}) {
  return (
    <div className="flex gap-1">
      {([0, 1, 2] as const).map((k) => (
        <div key={k} className="flex-1 flex items-center gap-0.5">
          <span className="text-gray-500 text-xs font-mono">{labels[k]}</span>
          <NumField
            value={value[k]}
            label={labels[k]}
            width="w-full"
            onCommit={(v) => {
              const next = [...value] as [number, number, number];
              next[k] = v;
              onCommit(next);
            }}
          />
        </div>
      ))}
    </div>
  );
}

/// Build un effet du kind demandé en préservant les paramètres existants
/// quand ils sont partagés (strength/direction), défauts sinon — même
/// convention que l'ancien formulaire.
function buildEffect(kind: 'none' | EffectKind, prev: ZoneEffect | null): ZoneEffect | null {
  if (kind === 'none') return null;
  const strength = prev?.strength ?? 1;
  const prevDir =
    prev && (prev.kind === 'wind' || prev.kind === 'rail') ? prev.direction : null;
  switch (kind) {
    case 'wind':
      return { kind, direction: prevDir ?? [1, 0, 0], strength, drag: prev?.kind === 'wind' ? prev.drag : 0.3 };
    case 'rail':
      return { kind, direction: prevDir ?? [1, 0, 0], strength };
    case 'turbulence':
      return {
        kind,
        scale: prev?.kind === 'turbulence' ? prev.scale : 1,
        strength,
        speed: prev?.kind === 'turbulence' ? prev.speed : 1,
        seed: prev?.kind === 'turbulence' ? prev.seed : 42,
      };
    default:
      return { kind, strength };
  }
}

/// Surface d'édition LIVE d'une zone — le pendant zone de l'inspector de
/// move. Pas de bouton submit : chaque contrôle patch le store optimiste
/// (sliders réactifs) puis pousse au runtime debouncé à 100ms — discipline
/// identique au GlobalTransformSurface / macros. Les gestes viewer (drag
/// centre, molette radius) écrivent par le même chemin `updateZone` → les
/// sliders suivent la scène bidirectionnellement, gratuitement.

/// Conversion de shape centrée — sphere→box inscrit le cube au rayon,
/// box→sphere couvre la boîte (plus grand demi-extent) : l'emprise ne
/// rétrécit jamais au switch, le centre ne bouge pas.
function convertShape(shape: Zone['shape'], target: 'sphere' | 'box'): Zone['shape'] {
  if (shape.shape === target) return shape;
  if (target === 'box' && shape.shape === 'sphere') {
    const c = shape.center;
    const r = shape.radius;
    return {
      shape: 'box',
      min: [c[0] - r, c[1] - r, c[2] - r],
      max: [c[0] + r, c[1] + r, c[2] + r],
    };
  }
  if (target === 'sphere' && shape.shape === 'box') {
    const center: [number, number, number] = [
      (shape.min[0] + shape.max[0]) / 2,
      (shape.min[1] + shape.max[1]) / 2,
      (shape.min[2] + shape.max[2]) / 2,
    ];
    const radius = Math.max(
      (shape.max[0] - shape.min[0]) / 2,
      (shape.max[1] - shape.min[1]) / 2,
      (shape.max[2] - shape.min[2]) / 2,
    );
    return { shape: 'sphere', center, radius };
  }
  return shape;
}

export default function ZoneInspector({ zoneId }: { zoneId: string }) {
  const zone = useGraphStore((s) => s.zones.find((z) => z.id === zoneId) ?? null);
  const updateZone = useGraphStore((s) => s.updateZone);
  const patchZoneLocal = useGraphStore((s) => s.patchZoneLocal);
  const setEditingZoneId = useGraphStore((s) => s.setEditingZoneId);

  // Zone supprimée par ailleurs (clear all, autre client) → sortir du mode
  // inspection plutôt qu'éditer un fantôme.
  React.useEffect(() => {
    if (zone === null) setEditingZoneId(null);
  }, [zone, setEditingZoneId]);

  const debounce = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = React.useRef<Zone | null>(null);
  React.useEffect(() => {
    return () => {
      if (debounce.current) clearTimeout(debounce.current);
    };
  }, []);

  if (!zone) return null;

  /// write-through live : patch optimiste immédiat + push runtime debouncé.
  /// Les écritures chaînées lisent le store synchronisé — le dernier état
  /// gagne, les updates intermédiaires ne partent jamais au runtime.
  /// La zone est relue dans le store à chaque write (pas la closure de
  /// render) : deux sliders touchés dans le même batch React ne se
  /// marchent pas dessus — chaque write part de l'état optimiste le plus frais.
  const write = (updater: (z: Zone) => Zone) => {
    const freshest = useGraphStore.getState().zones.find((z) => z.id === zoneId) ?? zone;
    const updated = updater(freshest);
    patchZoneLocal(zone.id, updated);
    pending.current = updated;
    if (debounce.current) clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {
      const z = pending.current;
      if (!z) return;
      pending.current = null;
      updateZone(z.id, zoneToParamsFull(z)).catch((e) => toast.error(`Zone update failed: ${e}`));
    }, 100);
  };

  const writeEffect = (effect: ZoneEffect | null) => write((z) => ({ ...z, effect }));

  const effect = zone.effect ?? null;
  const kind: 'none' | EffectKind = effect?.kind ?? 'none';
  const shape = zone.shape;
  const center: [number, number, number] =
    shape.shape === 'sphere'
      ? shape.center
      : shape.min.map((v, k) => (v + shape.max[k]) / 2) as [number, number, number];

  return (
    <div className="h-full flex flex-col overflow-hidden bg-stagespace-panel">
      {/* Header — pendant du header move : identité éditable, état, sortie */}
      <div className="px-3 py-2 border-b border-gray-700/50 flex-shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-stagespace-modulation">Zone</span>
          <span className="flex-1" />
          <button
            onClick={() => write((z) => ({ ...z, enabled: !z.enabled }))}
            className={`px-1.5 py-0.5 rounded text-xs font-semibold border ${
              zone.enabled
                ? 'text-stagespace-live border-stagespace-live/50 bg-stagespace-live/10'
                : 'text-gray-400 border-gray-600 bg-gray-800/40'
            }`}
            title={zone.enabled ? 'Zone active — click to disable' : 'Zone disabled — click to enable'}
          >
            {zone.enabled ? 'on' : 'off'}
          </button>
          <button
            onClick={() => setEditingZoneId(null)}
            className="text-gray-500 hover:text-white"
            title="Close zone inspector — end editing (the move editing context resurfaces)"
            aria-label="Close zone inspector"
          >
            <X size={13} />
          </button>
        </div>
        <input
          type="text"
          key={zone.id}
          defaultValue={zone.name}
          placeholder="unnamed zone"
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (name !== zone.name) write((z) => ({ ...z, name }));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
          className="mt-1 w-full bg-transparent text-white text-sm font-semibold focus:outline-none focus:text-stagespace-accent placeholder:text-gray-600 placeholder:font-normal placeholder:italic"
          title="Zone name — score curves address zones by name"
        />
        {!zone.name.trim() && (
          <div className="text-stagespace-warning/80 text-xs mt-0.5" title="Score curves address zones by name">
            no name — no score
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {/* ── Geometry ── */}
        <Section title="Geometry">
          <select
            value={shape.shape}
            onChange={(e) =>
              write((z) => ({ ...z, shape: convertShape(z.shape, e.target.value as 'sphere' | 'box') }))
            }
            className={selectCls}
            title="Zone shape — conversion keeps the center and extent"
          >
            <option value="sphere">sphere</option>
            <option value="box">box</option>
          </select>
          {shape.shape === 'sphere' ? (
            <>
              <div className="space-y-1">
                <span className="text-gray-400 text-xs">Center</span>
                <Vec3Fields
                  value={center}
                  labels={['x', 'y', 'z']}
                  onCommit={(c) =>
                    write((z) =>
                      z.shape.shape === 'sphere'
                        ? { ...z, shape: { shape: 'sphere', center: c, radius: z.shape.radius } }
                        : z,
                    )
                  }
                />
              </div>
              <Slider
                label="Radius"
                value={shape.radius}
                min={0.1}
                max={15}
                step={0.1}
                unit="m"
                editable
                live
                onChange={(r) =>
                  write((z) =>
                    z.shape.shape === 'sphere'
                      ? { ...z, shape: { shape: 'sphere', center: z.shape.center, radius: r } }
                      : z,
                  )
                }
              />
            </>
          ) : (
            <>
              <div className="space-y-1">
                <span className="text-gray-400 text-xs">Min</span>
                <Vec3Fields
                  value={shape.shape === 'box' ? shape.min : [0, 0, 0]}
                  labels={['x', 'y', 'z']}
                  onCommit={(min) =>
                    write((z) =>
                      z.shape.shape === 'box' ? { ...z, shape: { shape: 'box', min, max: z.shape.max } } : z,
                    )
                  }
                />
              </div>
              <div className="space-y-1">
                <span className="text-gray-400 text-xs">Max</span>
                <Vec3Fields
                  value={shape.shape === 'box' ? shape.max : [0, 0, 0]}
                  labels={['x', 'y', 'z']}
                  onCommit={(max) =>
                    write((z) =>
                      z.shape.shape === 'box' ? { ...z, shape: { shape: 'box', min: z.shape.min, max } } : z,
                    )
                  }
                />
              </div>
            </>
          )}
          <Slider
            label="Falloff"
            value={zone.falloff}
            min={0}
            max={3}
            step={0.05}
            unit="m"
            editable
            live
            onChange={(f) => write((z) => ({ ...z, falloff: f }))}
          />
          <div className="text-gray-500 text-xs">center/radius follow the scene — drag and wheel-resize write here live</div>
        </Section>

        {/* ── Position effect ── */}
        <Section title="Position effect" badge={kind !== 'none' ? kind : undefined}>
          <select
            value={kind}
            onChange={(e) => writeEffect(buildEffect(e.target.value as 'none' | EffectKind, effect))}
            className={selectCls}
            title="Position effect — displaces objects through the zone (blended by falloff)"
          >
            {EFFECT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          {effect && (
            <Slider
              label="Strength"
              value={effect.strength}
              min={0}
              max={5}
              step={0.1}
              editable
              live
              tone="modulation"
              onChange={(s) => writeEffect({ ...effect, strength: s })}
            />
          )}
          {effect && (effect.kind === 'wind' || effect.kind === 'rail') && (
            <div className="space-y-1">
              <span className="text-gray-400 text-xs">{effect.kind === 'wind' ? 'Wind direction' : 'Rail axis'}</span>
              <Vec3Fields
                value={effect.direction}
                labels={['x', 'y', 'z']}
                onCommit={(direction) => writeEffect({ ...effect, direction })}
              />
            </div>
          )}
          {effect && effect.kind === 'wind' && (
            <Slider
              label="Drag"
              value={effect.drag}
              min={0}
              max={1}
              step={0.05}
              editable
              live
              tone="modulation"
              onChange={(drag) => writeEffect({ ...effect, drag })}
            />
          )}
          {effect && effect.kind === 'turbulence' && (
            <div className="flex gap-1 items-center">
              <span className="text-gray-400 text-xs">scale</span>
              <NumField value={effect.scale} label="scale" onCommit={(scale) => writeEffect({ ...effect, scale })} />
              <span className="text-gray-400 text-xs">speed</span>
              <NumField value={effect.speed} label="speed" onCommit={(speed) => writeEffect({ ...effect, speed })} />
              <span className="text-gray-400 text-xs">seed</span>
              <NumField value={effect.seed} label="seed" onCommit={(seed) => writeEffect({ ...effect, seed })} />
            </div>
          )}
        </Section>

        {/* ── Channels ── */}
        <Section title="Channels" count={Object.values(zone.channels).filter((v) => v !== null && v !== undefined).length}>
          <ChannelRows zone={zone} write={write} />
        </Section>

        {/* ── Targeting ── */}
        <Section title="Targeting">
          <ZoneTrackGrid zone={zone} write={write} />
          <div className="text-gray-500 text-xs">all lit = unrestricted — unlighting everything snaps back to all (a zone can't target nothing)</div>
          {zone.held && (
            <div className="flex items-center gap-2 text-xs">
              <span className="px-1.5 py-0.5 rounded bg-stagespace-warning/15 text-stagespace-warning border border-stagespace-warning">
                held — dominates recalls
              </span>
              <button
                className="px-1.5 py-0.5 rounded bg-gray-700 hover:bg-gray-600 text-gray-300"
                title="Release — the partition takes over at the next recall (console Clear)"
                onClick={() => safeInvoke('release_zone', { id: zone.id }).catch((e) => toast.error(`Release failed: ${e}`))}
              >
                release
              </button>
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}

/// Rows de canaux — édition inline à commit, ajout direct. Chaque mutation
/// est un write-through complet (les canaux sont discrets, pas de drag).
function ChannelRows({ zone, write }: { zone: Zone; write: (u: (z: Zone) => Zone) => void }) {
  const [newChannel, setNewChannel] = React.useState<SpatialChannelName>('Gain');
  const [newValue, setNewValue] = React.useState('1');
  const entries = (Object.entries(zone.channels) as [string, number | null][]).filter(
    ([, v]) => v !== null && v !== undefined,
  );

  const setChannel = (ch: string, v: number) =>
    write((z) => ({ ...z, channels: { ...z.channels, [ch]: v } }));
  const removeChannel = (ch: string) =>
    write((z) => {
      const next = { ...z.channels };
      delete (next as Record<string, unknown>)[ch];
      return { ...z, channels: next };
    });

  return (
    <div className="space-y-1.5">
      {entries.length === 0 && (
        <div className="text-gray-500 text-xs">no channels — the zone only displaces positions</div>
      )}
      {entries.map(([ch, v]) => (
        <div key={ch} className="flex items-center gap-1.5">
          <span className="text-gray-300 text-xs font-mono w-16 truncate">{ch}</span>
          <NumField value={v as number} label={`${ch} value`} onCommit={(nv) => setChannel(ch, nv)} />
          <button
            onClick={() => removeChannel(ch)}
            className="text-stagespace-danger hover:opacity-80 ml-auto"
            aria-label={`Remove ${ch} channel`}
          >
            <X size={11} />
          </button>
        </div>
      ))}
      <div className="flex gap-1 items-center">
        <select
          value={newChannel}
          onChange={(e) => setNewChannel(e.target.value as SpatialChannelName)}
          className={`${selectCls} flex-1`}
        >
          {SPATIAL_CHANNELS.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <input
          value={newValue}
          onChange={(e) => setNewValue(e.target.value)}
          className={`${inputCls} w-14`}
          aria-label="channel value"
        />
        <button
          onClick={() => {
            const v = parseFloat(newValue);
            if (!isNaN(v)) setChannel(newChannel.toLowerCase(), v);
          }}
          className="px-1.5 py-0.5 bg-stagespace-accent/20 border border-stagespace-accent/50 rounded text-stagespace-accent text-xs"
          title="Add channel"
        >
          +
        </button>
      </div>
    </div>
  );
}

/// Ciblage des tracks — la TrackGrid de l'app en mode select-only (pas
/// de depth : une zone couvre une track ou pas). Conversion à la frontière
/// (AGENTS.md) : la grille parle track_id, zone.objects parle obj_index.
/// Sémantique backend : objects null/vide = toutes les tracks — la grille
/// rend alors toutes les cellules allumées ; vider entièrement la sélection
/// revient à « toutes » (une zone ne peut pas ne rien cibler — la couper
/// se fait par le toggle enabled, pas par le ciblage).
function ZoneTrackGrid({ zone, write }: { zone: Zone; write: (u: (z: Zone) => Zone) => void }) {
  const manualOscIds = useGraphStore((s) => s.manualOscIds);
  const holProject = useGraphStore((s) => s.holProject);

  // Même construction que les pickers MovesTable/PosesPanel — couleurs
  // et noms du .hol, fallback ids manuels.
  const tracks = React.useMemo(
    () =>
      holProject?.tracks.length
        ? holProject.tracks.map((t) => ({ id: t.id, name: t.name, color: t.color, position: t.position }))
        : manualOscIds.map((id) => ({ id, name: `#${id}` })),
    [holProject, manualOscIds],
  );
  const allIds = React.useMemo(() => tracks.map((t) => t.id), [tracks]);

  // Ensemble allumé en espace track_id — objects null/vide = tout allumé.
  // Les obj_index sans track courante dans le mapping sont invisibles ici
  // (ils persistent dans la donnée, juste non représentés).
  const litSet = React.useMemo(() => {
    if (!zone.objects || zone.objects.length === 0) return new Set(allIds);
    return new Set(
      zone.objects
        .map((obj) => manualOscIds[obj])
        .filter((id): id is number => id !== undefined),
    );
  }, [zone.objects, manualOscIds, allIds]);

  const writeSelection = (trackIds: number[]) => {
    const isAll = trackIds.length === 0 || trackIds.length >= allIds.length;
    const objects = isAll
      ? null
      : trackIds.map((tid) => manualOscIds.indexOf(tid)).filter((i) => i >= 0);
    write((z) => ({ ...z, objects }));
  };

  const toggle = (tid: number) => {
    const next = new Set(litSet);
    if (next.has(tid)) next.delete(tid);
    else next.add(tid);
    writeSelection([...next]);
  };

  if (tracks.length === 0) {
    return <div className="text-gray-500 text-xs">no tracks in the mapping — the zone covers everything</div>;
  }
  return (
    <TrackGrid
      compact
      tracks={tracks}
      selectedTrackIds={litSet}
      toggleTrackSelection={toggle}
      setTrackSelection={writeSelection}
      assignments={[]}
    />
  );
}

