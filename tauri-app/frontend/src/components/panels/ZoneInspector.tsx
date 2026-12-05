import React from 'react';
import { X } from 'lucide-react';
import { useGraphStore } from '../../store/useGraphStore';
import { toast } from '../../utils/toast-helpers';
import { Section } from '../ui/Section';
import { TrackGrid } from '../TrackGrid';
import { NumField } from '../ui/NumField';
import { SelectField } from '../ui/SelectField';
import { InspectorHeader } from '../ui/InspectorHeader';
import {
  SPATIAL_CHANNELS,
  zoneToParamsFull,
  type SpatialChannelName,
  type Zone,
} from '../../store/slices/spatialFxSlice';
import type { ZoneEffect } from '../../types/generated/ZoneEffect';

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
  { value: 'vortex_inertial', label: 'inertial vortex — true orbits, capture/release' },
];

/// UNE LIGNE PAR CONTRÔLE (décision owner, même pattern que le
/// CueInspector) — label à gauche, champ pleine largeur, calqué sur les
/// panneaux de propriétés de Blender. Les champs sont les primitives
/// design-system ui/NumField / TextField / SelectField : scrub
/// horizontal, édition au clic, ◂▸ au survol, fill proportionnel pour
/// les bornés. Le scrub émet en continu — le write-through debouncé à
/// 100ms absorbe exactement comme il absorbait les drags de slider.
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

/// Triple x/y/z sur une ligne — chaque axe est un NumField scrubbable
/// (drag horizontal = translation sur l'axe, geste naturel).
function Vec3Row({
  label,
  value,
  onChange,
  ariaPrefix,
}: {
  label: string;
  value: [number, number, number];
  onChange: (v: [number, number, number]) => void;
  ariaPrefix: string;
}) {
  return (
    <Row label={label}>
      <div className="flex gap-1">
        {([0, 1, 2] as const).map((k) => (
          <div key={k} className="flex-1 flex items-center gap-0.5 min-w-0">
            <span className="text-gray-600 text-[9px] font-mono flex-shrink-0">{'xyz'[k]}</span>
            <NumField
              value={value[k]}
              aria-label={`${ariaPrefix} ${'xyz'[k]}`}
              step={0.1}
              onChange={(v) => {
                if (v === null) return;
                const next = [...value] as [number, number, number];
                next[k] = v;
                onChange(next);
              }}
            />
          </div>
        ))}
      </div>
    </Row>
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
    case 'vortex_inertial':
      return {
        kind,
        strength,
        radius: prev?.kind === 'vortex_inertial' ? prev.radius : 1,
        swirl: prev?.kind === 'vortex_inertial' ? prev.swirl : 0,
        // Défaut de l'arrêté κ (dossier F3) : composition pleine — la
        // capture forte est un choix délibéré, pas un accident.
        coupling: prev?.kind === 'vortex_inertial' ? prev.coupling : 1,
      };
    default:
      return { kind, strength };
  }
}

/// Surface d'édition LIVE d'une zone — le pendant zone de l'inspector de
/// move. Pas de bouton submit : chaque contrôle patch le store optimiste
/// (scrub réactif) puis pousse au runtime debouncé à 100ms — discipline
/// identique au GlobalTransformSurface / macros. Les gestes viewer (drag
/// centre, molette radius) écrivent par le même chemin `updateZone` → les
/// champs suivent la scène bidirectionnellement, gratuitement.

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
  const releaseZone = useGraphStore((s) => s.releaseZone);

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
  /// render) : deux champs touchés dans le même batch React ne se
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

  return (
    <div className="h-full flex flex-col overflow-hidden bg-stagespace-panel">
      <InspectorHeader
        type="zone"
        tone="text-stagespace-modulation"
        name={zone.name}
        onRename={(n) => write((z) => ({ ...z, name: n }))}
        badges={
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
        }
        onClose={() => setEditingZoneId(null)}
        closeTitle="Close zone inspector — end editing (the context below resurfaces)"
      />
      {!zone.name.trim() && (
        <div className="px-3 py-1 text-stagespace-warning/80 text-xs border-b border-gray-700/50" title="Score curves address zones by name">
          no name — no score
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        {/* ── Geometry ── */}
        <Section title="Geometry">
          <div className="space-y-1">
            <Row label="shape" title="Zone shape — conversion keeps the center and extent">
              <SelectField
                value={shape.shape}
                options={[
                  { value: 'sphere' as const, label: 'sphere' },
                  { value: 'box' as const, label: 'box' },
                ]}
                onChange={(v) => write((z) => ({ ...z, shape: convertShape(z.shape, v) }))}
                aria-label="Zone shape"
              />
            </Row>
            {shape.shape === 'sphere' ? (
              <>
                <Vec3Row
                  label="center"
                  value={shape.center}
                  ariaPrefix="center"
                  onChange={(c) =>
                    write((z) =>
                      z.shape.shape === 'sphere'
                        ? { ...z, shape: { shape: 'sphere', center: c, radius: z.shape.radius } }
                        : z,
                    )
                  }
                />
                <Row label="radius">
                  <NumField
                    value={shape.radius}
                    min={0.1}
                    max={15}
                    step={0.1}
                    unit="m"
                    tone="live"
                    aria-label="Radius"
                    onChange={(r) =>
                      r !== null &&
                      write((z) =>
                        z.shape.shape === 'sphere'
                          ? { ...z, shape: { shape: 'sphere', center: z.shape.center, radius: r } }
                          : z,
                      )
                    }
                  />
                </Row>
              </>
            ) : (
              <>
                <Vec3Row
                  label="min"
                  value={shape.shape === 'box' ? shape.min : [0, 0, 0]}
                  ariaPrefix="min"
                  onChange={(min) =>
                    write((z) =>
                      z.shape.shape === 'box' ? { ...z, shape: { shape: 'box', min, max: z.shape.max } } : z,
                    )
                  }
                />
                <Vec3Row
                  label="max"
                  value={shape.shape === 'box' ? shape.max : [0, 0, 0]}
                  ariaPrefix="max"
                  onChange={(max) =>
                    write((z) =>
                      z.shape.shape === 'box' ? { ...z, shape: { shape: 'box', min: z.shape.min, max } } : z,
                    )
                  }
                />
              </>
            )}
            <Row label="falloff">
              <NumField
                value={zone.falloff}
                min={0}
                max={3}
                step={0.05}
                unit="m"
                tone="live"
                aria-label="Falloff"
                onChange={(f) => f !== null && write((z) => ({ ...z, falloff: f }))}
              />
            </Row>
            <div className="text-gray-500 text-xs">center/radius follow the scene — drag and wheel-resize write here live</div>
          </div>
        </Section>

        {/* ── Position effect ── */}
        <Section title="Position effect" badge={kind !== 'none' ? kind : undefined}>
          <div className="space-y-1">
            <Row label="effect" title="Position effect — displaces objects through the zone (blended by falloff)">
              <SelectField
                value={kind}
                options={EFFECT_OPTIONS}
                onChange={(v) => writeEffect(buildEffect(v, effect))}
                aria-label="Position effect kind"
              />
            </Row>
            {effect && (
              <Row label="strength">
                <NumField
                  value={effect.strength}
                  min={0}
                  // Plage par effet (X1) — rail est clampé [0,1] au backend
                  // (1 = canalisation totale, au-delà ne change rien) ; les
                  // autres effets restent significatifs bien au-delà de 5
                  // (vortex=10 éprouvé en live — l'angle de rotation est
                  // strength×influence radians). La saisie reste libre
                  // (soft-bound Blender), le max ne borne que le scrub.
                  max={effect.kind === 'rail' ? 1 : 10}
                  step={0.1}
                  tone="modulation"
                  aria-label="Strength"
                  onChange={(s) => s !== null && writeEffect({ ...effect, strength: s })}
                />
              </Row>
            )}
            {effect && (effect.kind === 'wind' || effect.kind === 'rail') && (
              <Vec3Row
                label={effect.kind === 'wind' ? 'wind dir' : 'rail axis'}
                value={effect.direction}
                ariaPrefix="direction"
                onChange={(direction) => writeEffect({ ...effect, direction })}
              />
            )}
            {effect && effect.kind === 'wind' && (
              <Row label="drag">
                <NumField
                  value={effect.drag}
                  min={0}
                  max={1}
                  step={0.05}
                  tone="modulation"
                  aria-label="Drag"
                  onChange={(drag) => drag !== null && writeEffect({ ...effect, drag })}
                />
              </Row>
            )}
            {effect && effect.kind === 'vortex_inertial' && (
              <>
                <Row label="radius" title="Capture orbit radius — objects stabilize on this circle around the zone center (scene units)">
                  <NumField
                    value={effect.radius}
                    min={0}
                    max={15}
                    step={0.1}
                    unit="m"
                    tone="modulation"
                    aria-label="orbit radius"
                    onChange={(radius) => radius !== null && writeEffect({ ...effect, radius })}
                  />
                </Row>
                <Row label="swirl" title="Radial drift — positive spirals inward, negative outward (0 = closed orbit)">
                  <NumField
                    value={effect.swirl}
                    min={-1}
                    max={1}
                    step={0.05}
                    tone="modulation"
                    aria-label="swirl"
                    onChange={(swirl) => swirl !== null && writeEffect({ ...effect, swirl })}
                  />
                </Row>
                <Row label="coupling" title="Move coupling κ — 1: the move carries through (release when it leaves the zone), 0: total capture (the move is forgotten inside the field)">
                  <NumField
                    value={effect.coupling}
                    min={0}
                    max={1}
                    step={0.05}
                    tone="modulation"
                    aria-label="coupling"
                    onChange={(coupling) => coupling !== null && writeEffect({ ...effect, coupling })}
                  />
                </Row>
              </>
            )}
            {effect && effect.kind === 'turbulence' && (
              <>
                <Row label="scale">
                  <NumField
                    value={effect.scale}
                    min={0.1}
                    step={0.1}
                    tone="modulation"
                    aria-label="turbulence scale"
                    onChange={(scale) => scale !== null && writeEffect({ ...effect, scale })}
                  />
                </Row>
                <Row label="speed">
                  <NumField
                    value={effect.speed}
                    min={0}
                    step={0.1}
                    tone="modulation"
                    aria-label="turbulence speed"
                    onChange={(speed) => speed !== null && writeEffect({ ...effect, speed })}
                  />
                </Row>
                <Row label="seed">
                  <NumField
                    value={effect.seed}
                    min={0}
                    step={1}
                    tone="modulation"
                    aria-label="turbulence seed"
                    onChange={(seed) => seed !== null && writeEffect({ ...effect, seed })}
                  />
                </Row>
              </>
            )}
          </div>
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
                onClick={() => releaseZone(zone.id).catch((e) => toast.error(`Release failed: ${e}`))}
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

/// Rows de canaux — une ligne par canal (nom à gauche, champ scrubbable
/// au centre, × à droite), ajout direct. Chaque mutation est un
/// write-through complet (les canaux sont discrets, pas de drag).
function ChannelRows({ zone, write }: { zone: Zone; write: (u: (z: Zone) => Zone) => void }) {
  const [newChannel, setNewChannel] = React.useState<SpatialChannelName>('Gain');
  const [newValue, setNewValue] = React.useState(1);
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
    <div className="space-y-1">
      {/* Le créateur en tête — les existants dessous, dans le sens de
          lecture de la section (décision owner). */}
      <div className="flex items-center gap-1.5 pb-0.5">
        <div className="w-14 flex-shrink-0">
          <SelectField
            value={newChannel}
            options={SPATIAL_CHANNELS.map((c) => ({ value: c, label: c }))}
            onChange={(v) => setNewChannel(v as SpatialChannelName)}
            aria-label="channel to add"
          />
        </div>
        <div className="flex-1 min-w-0">
          <NumField
            value={newValue}
            step={0.05}
            aria-label="channel value"
            onChange={(v) => v !== null && setNewValue(v)}
          />
        </div>
        <button
          onClick={() => setChannel(newChannel.toLowerCase(), newValue)}
          className="px-1.5 py-0.5 bg-stagespace-accent/20 border border-stagespace-accent/50 rounded text-stagespace-accent text-xs flex-shrink-0"
          title="Add channel"
        >
          +
        </button>
      </div>
      {entries.length === 0 && (
        <div className="text-gray-500 text-xs">no channels — the zone only displaces positions</div>
      )}
      {entries.map(([ch, v]) => (
        <div key={ch} className="flex items-center gap-1.5">
          <span className="text-gray-500 text-[9px] uppercase tracking-wider w-14 flex-shrink-0 truncate">{ch}</span>
          <div className="flex-1 min-w-0">
            <NumField
              value={v as number}
              step={0.05}
              aria-label={`${ch} value`}
              onChange={(nv) => nv !== null && setChannel(ch, nv)}
            />
          </div>
          <button
            onClick={() => removeChannel(ch)}
            className="text-stagespace-danger hover:opacity-80 flex-shrink-0"
            aria-label={`Remove ${ch} channel`}
          >
            <X size={11} />
          </button>
        </div>
      ))}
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
