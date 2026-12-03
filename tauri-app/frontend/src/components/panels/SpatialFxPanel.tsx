import React from 'react';
import { X } from 'lucide-react';
import { toast } from '../../utils/toast-helpers';
import { useGraphStore } from '../../store/useGraphStore';
import { safeInvoke as invoke } from '../../utils/tauri';
import EmptyState from '../ui/EmptyState';
import { ConfirmModal } from '../ui/ConfirmModal';
import {
  SPATIAL_CHANNELS,
  describeChannels,
  describeLiveChannels,
  describeZoneShape,
  objIndexLabel,
  objIndicesLabel,
  parseObjectsSpecUI,
  type SpatialChannelName,
} from '../../store/slices/spatialFxSlice';

const inputCls =
  'w-full px-2.5 py-1.5 bg-gray-800 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none';
const selectCls =
  'w-full px-2 py-1.5 bg-gray-800 text-white text-xs rounded border border-gray-700 focus:border-stagespace-accent focus:outline-none';
const removeBtnCls = 'text-stagespace-danger hover:opacity-80 text-xs ml-2 flex-shrink-0';

function Section({
  title,
  count,
  onClear,
  children,
}: {
  title: string;
  count: number;
  onClear?: () => void;
  children: React.ReactNode;
}) {
  const [confirming, setConfirming] = React.useState(false);
  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <h4 className="text-gray-500 text-xs font-semibold uppercase tracking-wider">
          {title} ({count})
        </h4>
        {onClear && count > 0 && (
          <button onClick={() => setConfirming(true)} className="text-gray-400 hover:text-stagespace-danger text-xs">
            clear all
          </button>
        )}
      </div>
      {children}
      {confirming && (
        <ConfirmModal
          title={`Clear ${title.toLowerCase()}`}
          message={<>Remove all <b>{count}</b> {title.toLowerCase()}? This can't be undone.</>}
          confirmLabel="Clear all"
          onConfirm={() => { setConfirming(false); onClear?.(); }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

export default function SpatialFxPanel() {
  // Sélecteurs granulaires — pas de full-store subscribe (60fps jank)
  const zones = useGraphStore((s) => s.zones);
  const modulations = useGraphStore((s) => s.modulations);
  const editingModulationId = useGraphStore((s) => s.editingModulationId);
  const editingChannelObj = useGraphStore((s) => s.editingChannelObj);
  const setEditingChannelObj = useGraphStore((s) => s.setEditingChannelObj);
  const setEditingModulationId = useGraphStore((s) => s.setEditingModulationId);
  const objectChannels = useGraphStore((s) => s.objectChannels);
  const refreshSpatialFx = useGraphStore((s) => s.refreshSpatialFx);
  const addZone = useGraphStore((s) => s.addZone);
  const removeZone = useGraphStore((s) => s.removeZone);
  const clearZones = useGraphStore((s) => s.clearZones);
  const addModulation = useGraphStore((s) => s.addModulation);
  const removeModulation = useGraphStore((s) => s.removeModulation);
  const clearModulations = useGraphStore((s) => s.clearModulations);
  const setKinematicSmoothing = useGraphStore((s) => s.setKinematicSmoothing);
  const setSpatialChannel = useGraphStore((s) => s.setSpatialChannel);
  const releaseZone = useGraphStore((s) => s.releaseZone);
  const releaseModulation = useGraphStore((s) => s.releaseModulation);
  const releaseAllHeld = useGraphStore((s) => s.releaseAllHeld);
  const heldChannels = useGraphStore((s) => s.heldChannels);
  const releaseChannel = useGraphStore((s) => s.releaseChannel);
  const clearSpatialChannel = useGraphStore((s) => s.clearSpatialChannel);
  const clearAllSpatialChannels = useGraphStore((s) => s.clearAllSpatialChannels);
  const editingZoneId = useGraphStore((s) => s.editingZoneId);
  const setEditingZoneId = useGraphStore((s) => s.setEditingZoneId);
  const setSelectedZoneId = useGraphStore((s) => s.setSelectedZoneId);
  const oscProfile = useGraphStore((s) => s.oscProfile);
  const manualOscIds = useGraphStore((s) => s.manualOscIds);
  const [confirmRemove, setConfirmRemove] = React.useState<{ label: string; action: () => void } | null>(null);

  // Canaux que le profil OSC courant sérialise réellement — un réglage
  // sur un canal hors liste produit du silence (ex : holophonix → gain
  // seul). `null` = inconnu (backend down) → pas d'annotation.
  const [profileChannels, setProfileChannels] = React.useState<SpatialChannelName[] | null>(null);
  React.useEffect(() => {
    invoke<SpatialChannelName[]>('get_profile_channels', { profile: oscProfile })
      .then(setProfileChannels)
      .catch(() => setProfileChannels(null));
  }, [oscProfile]);
  const sentLabel = (c: SpatialChannelName) =>
    profileChannels && !profileChannels.includes(c) ? ' (not sent)' : '';

  // Readback live : canaux effectifs calculés par le merge par objet
  // (statiques ⊕ modulés ⊕ zones) — rend l'effet des FX visible sans
  // écouter le rendu. Poll ~2Hz comme les perf stats.
  const [liveChannels, setLiveChannels] = React.useState<Record<number, Record<string, number>>>({});
  React.useEffect(() => {
    const tick = () => {
      invoke<Record<number, Record<string, number>>>('list_effective_channels')
        .then(setLiveChannels)
        .catch(() => {});
    };
    tick();
    const iv = setInterval(tick, 500);
    return () => clearInterval(iv);
  }, []);
  const liveEntries = Object.entries(liveChannels);



  // ── Modulation form state ──
  const [smoothing, setSmoothing] = React.useState('0.5');

  // ── Channel form state ──
  const [cObject, setCObject] = React.useState('');
  const [cChannel, setCChannel] = React.useState<SpatialChannelName>('Gain');
  const [cValue, setCValue] = React.useState('');

  React.useEffect(() => {
    refreshSpatialFx();
  }, [refreshSpatialFx]);

  /// Création en UN CLIC — pattern des moves : la zone naît avec des
  /// défauts sûrs (sphère r=2 à l'origine, gain=1), sélectionnée
  /// immédiatement ; TOUT le raffinage vit dans l'inspector (sliders
  /// live, drag de la scène). Fini le formulaire qui dupliquait chaque
  /// paramètre de l'inspector — une seule surface d'édition, une vérité.
  const handleAddZone = async () => {
    try {
      const createdId = await addZone({
        shape: 'sphere',
        a: [0, 0, 0],
        radius: 2,
        falloff: 0.5,
        channels: { Gain: 1 },
        name: '',
      });
      if (createdId) setSelectedZoneId(createdId);
    } catch (e) {
      console.error('Failed to add zone:', e);
      toast.error(`Add zone failed: ${e}`);
    }
  };

  const handleAddModulation = async () => {
    // Création en un clic — pattern des zones : la modulation naît aux
    // défauts (speed → spread ×0.1, tous objets), sélectionnée pour
    // édition ; tout le raffinage vit dans l'inspector. Règle cinématique,
    // rien à voir avec les modulateurs des graphes per-move/globaux.
    try {
      const createdId = await addModulation({
        source: 'speed',
        channel: 'spread',
        scale: 0.1,
        name: null,
      });
      if (createdId) setEditingModulationId(createdId);
    } catch (e) {
      console.error('Failed to add modulation:', e);
      toast.error(`Add modulation failed: ${e}`);
    }
  };

  const handleSetChannel = async () => {
    const val = parseFloat(cValue);
    // Même convention que les zones : track number opérateur → obj_index
    // backend à la frontière, rejet explicite des tracks inconnus.
    const parsed = parseObjectsSpecUI(cObject, manualOscIds);
    const obj = !parsed.invalid && parsed.unknownTracks.length === 0 && parsed.indices?.length === 1
      ? parsed.indices[0]
      : null;
    if (obj === null || isNaN(val)) {
      if (cObject.trim() !== '' && obj === null) {
        toast.error(
          parsed.unknownTracks.length > 0
            ? `Unknown track: ${parsed.unknownTracks.join(',')} — not in the current track mapping`
            : 'Invalid object — a single track number (#n = raw object)',
        );
      }
      return;
    }
    try {
      await setSpatialChannel(obj, cChannel.toLowerCase(), val);
    } catch (e) {
      console.error('Failed to set channel:', e);
      toast.error(`Set channel failed: ${e}`);
    }
  };

  const heldCount =
    zones.filter((z) => z.held).length +
    modulations.filter((m) => m.held).length +
    heldChannels.length;
  // Lookup « obj:channel » (lowercase — l'enum wire est Capitalized) —
  // badges des rows et chips du programmer.
  const heldChannelKeys = new Set(heldChannels.map(([o, c]) => `${o}:${c.toLowerCase()}`));

  const channelEntries = Object.entries(objectChannels);

  return (
    <div className="p-3 h-full flex flex-col gap-3 overflow-y-auto">
      <div className="flex items-center gap-2">
        <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-stagespace-accent to-stagespace-info flex items-center justify-center">
          <span className="text-white text-xs">FX</span>
        </div>
        <h3 className="text-white font-semibold text-sm">Spatial FX</h3>
      </div>

      {/* Profil → canaux émis : rend visible ce qui produirait du silence
          (ex : holophonix ne sérialise que gain — les réglages sur les
          autres canaux sont calculés mais jamais envoyés au renderer). */}
      {profileChannels && profileChannels.length < SPATIAL_CHANNELS.length && (
        <div className="mx-2 mt-1.5 px-2 py-1 bg-stagespace-warning/15 border border-stagespace-warning/40 rounded text-stagespace-warning/90 text-[10px] font-mono">
          profile {oscProfile} sends: {profileChannels.map((c) => c.toLowerCase()).join(' ')}
          — other channels produce silence
        </div>
      )}


      {/* ── Programmer — ce qui est *tenu* (console : on sait toujours ce
          qu'on tient). Toucher = tenir ; release ≠ destruction, l'entité
          redevient vulnérable au prochain recall. Visible uniquement quand
          le programmer n'est pas vide — son absence est l'état nominal. */}
      {heldCount > 0 && (
        <div className="mx-0 px-2 py-1.5 bg-stagespace-warning/10 border border-stagespace-warning/50 rounded">
          <div className="flex items-center justify-between mb-1">
            <span className="text-stagespace-warning text-[10px] font-semibold uppercase tracking-wider">
              programmer — {heldCount} held
            </span>
            <button
              onClick={() => releaseAllHeld().catch((e) => toast.error(`Release failed: ${e}`))}
              className="text-stagespace-warning hover:text-white text-[10px] px-1.5 py-0.5 rounded border border-stagespace-warning/60 hover:bg-stagespace-warning/20 transition-colors"
              title="Release everything — console Clear: nothing is destroyed, the partition takes over at the next recall"
            >
              release all
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {zones.filter((z) => z.held).map((z) => (
              <button
                key={z.id}
                onClick={() => releaseZone(z.id).catch((e) => toast.error(`Release failed: ${e}`))}
                className="text-[10px] px-1.5 py-0.5 rounded bg-stagespace-warning/15 text-stagespace-warning border border-stagespace-warning/40 hover:bg-stagespace-warning/30 transition-colors"
                title={`Release zone « ${z.name || z.id} »`}
              >
                {z.name || z.id} ×
              </button>
            ))}
            {modulations.filter((m) => m.held).map((m) => (
              <button
                key={m.id}
                onClick={() => releaseModulation(m.id).catch((e) => toast.error(`Release failed: ${e}`))}
                className="text-[10px] px-1.5 py-0.5 rounded bg-stagespace-warning/15 text-stagespace-warning border border-stagespace-warning/40 hover:bg-stagespace-warning/30 transition-colors"
                title={`Release kinematic rule « ${m.name || m.id} »`}
              >
                {m.name || m.id} ×
              </button>
            ))}
            {heldChannels.map(([obj, ch]) => (
              <button
                key={`${obj}:${ch}`}
                onClick={() => releaseChannel(obj, ch).catch((e) => toast.error(`Release failed: ${e}`))}
                className="text-[10px] px-1.5 py-0.5 rounded bg-stagespace-warning/15 text-stagespace-warning border border-stagespace-warning/40 hover:bg-stagespace-warning/30 transition-colors"
                title={`Release channel ${ch.toLowerCase()} on track ${objIndexLabel(obj, manualOscIds)}`}
              >
                trk {objIndexLabel(obj, manualOscIds)} {ch.toLowerCase()} ×
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Zones ── */}
      <Section title="Zones" count={zones.length} onClear={() => clearZones().catch((e) => toast.error(`Spatial FX failed: ${e}`))}>
          {/* Création en un clic — pattern des moves : la zone naît aux
              défauts, sélectionnée ; tout le raffinage vit dans
              l'inspector (sliders live) et le drag de la scène. */}
          <button
            onClick={handleAddZone}
            className="w-full py-1.5 mb-2 bg-gray-800 hover:bg-gray-700 border border-dashed border-gray-600 hover:border-stagespace-accent text-gray-300 hover:text-white text-xs rounded font-medium transition-colors"
            title="Create a sphere zone (r=2, gain=1) at the origin — selected immediately, refine it live in the inspector. Or right-click the scene floor: Create zone here"
          >
            + New zone
          </button>
        {zones.length === 0 ? (
          <EmptyState
            size="sm"
            title="No zones"
            hint="Create one above — or right-click the scene floor: Create zone here."
          />
        ) : (
          <div className="space-y-1">
            {zones.map((zone) => (
              <div
                key={zone.id}
                onClick={() => (editingZoneId === zone.id ? setEditingZoneId(null) : setSelectedZoneId(zone.id))}
                className={`p-2 rounded border transition-colors cursor-pointer ${
                  editingZoneId === zone.id
                    ? 'bg-stagespace-modulation/15 border-stagespace-modulation/60'
                    : 'bg-gray-800/50 border-gray-700/50 hover:border-gray-600'
                }`}
                title="Select this zone — the inspector edits it live (sliders, no submit)"
              >
                <div className="flex justify-between items-start">
                  <div className="flex-1 min-w-0">
                    {zone.name && <div className="text-stagespace-accent text-xs font-medium truncate">{zone.name}</div>}
                    <div className="text-white text-xs font-mono">{describeZoneShape(zone.shape)}</div>
                    <div className="text-gray-500 text-xs truncate">
                      {describeChannels(zone.channels)}
                      {zone.effect && ` · ${zone.effect.kind}=${zone.effect.strength}`}
                      {zone.falloff > 0 && ` · falloff=${zone.falloff}`}
                      {zone.objects && ` · tracks=[${objIndicesLabel(zone.objects, manualOscIds)}]`}
                      {!zone.enabled && ' · disabled'}
                    </div>
                    {zone.held && (
                      <span className="inline-block mt-0.5 px-1 py-px rounded bg-stagespace-warning/15 text-stagespace-warning border border-stagespace-warning/40 text-[9px] font-medium">
                        held
                      </span>
                    )}
                  </div>
                  <button onClick={(e) => { e.stopPropagation(); setConfirmRemove({ label: zone.name ? `zone « ${zone.name} »` : 'this zone', action: () => {
                    removeZone(zone.id).catch((err) => toast.error(`Spatial FX failed: ${err}`));
                  } }); }} className={removeBtnCls} aria-label="Remove zone"><X size={11} /></button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>

      {/* ── Kinematic modulations ── */}
      <Section title="Kinematics" count={modulations.length} onClear={() => clearModulations().catch((e) => toast.error(`Spatial FX failed: ${e}`))}>
        {/* Création en un clic — pattern des zones : tout le raffinage
            vit dans l'inspector. Règles cinématiques (mesure de mouvement
            → canal spatial) — aucun rapport avec les modulateurs des
            graphes per-move/globaux malgré la parenté de nom. */}
        <button
          onClick={handleAddModulation}
          className="w-full py-1.5 mb-2 bg-gray-800 hover:bg-gray-700 border border-dashed border-gray-600 hover:border-stagespace-accent text-gray-300 hover:text-white text-xs rounded font-medium transition-colors"
          title="Create a speed → spread kinematic rule (×0.1, all tracks) — selected immediately, refine it live in the inspector"
        >
          + New rule
        </button>
        {modulations.length === 0 ? (
          <EmptyState
            size="sm"
            title="No kinematic rules"
            hint="Drive a channel from motion (speed → spread, angular speed → yaw…)."
          />
        ) : (
          <div className="space-y-1">
            {modulations.map((mod) => (
              <div
                key={mod.id}
                className={`p-2 bg-gray-800/50 rounded border cursor-pointer transition-colors ${
                  editingModulationId === mod.id
                    ? 'border-stagespace-modulation/60 bg-stagespace-modulation/5'
                    : 'border-gray-700/50 hover:border-gray-600'
                }`}
                onClick={() => setEditingModulationId(editingModulationId === mod.id ? null : mod.id)}
                title="Click to inspect and edit this kinematic rule"
              >
                <div className="flex justify-between items-start">
                  <div className="flex-1 min-w-0">
                    {mod.name && <div className="text-stagespace-accent text-xs font-medium truncate">{mod.name}</div>}
                    <div className="text-white text-xs font-mono">
                      {mod.source.toLowerCase()} → {mod.channel.toLowerCase()}
                      {mod.object !== null && ` [track ${objIndexLabel(mod.object, manualOscIds)}]`}
                    </div>
                    <div className="text-gray-500 text-xs font-mono truncate">
                      ×{mod.scale}
                      {mod.offset !== 0 && ` +${mod.offset}`}
                      {mod.min !== null && ` min=${mod.min}`}
                      {mod.max !== null && ` max=${mod.max}`}
                    </div>
                    {mod.held && (
                      <span className="inline-block mt-0.5 px-1 py-px rounded bg-stagespace-warning/15 text-stagespace-warning border border-stagespace-warning/40 text-[9px] font-medium">
                        held
                      </span>
                    )}
                  </div>
                  <button onClick={(e) => { e.stopPropagation(); setConfirmRemove({ label: mod.name ? `rule « ${mod.name} »` : 'this kinematic rule', action: () => removeModulation(mod.id).catch((err) => toast.error(`Spatial FX failed: ${err}`)) }); }} className={removeBtnCls} aria-label="Remove kinematic rule"><X size={11} /></button>
                </div>
              </div>
            ))}
          </div>
        )}
        {/* Lissage cinématique GLOBAL — un paramètre du moteur de mesure,
            pas d'une règle : il vit au bas de la section, compact, hors
            du chemin de création. */}
        <div className="flex gap-1.5 mt-2 items-center">
          <input
            type="text"
            value={smoothing}
            onChange={(e) => setSmoothing(e.target.value)}
            placeholder="0.5"
            className={`${inputCls} font-mono`}
            title="Kinematic smoothing [0, 0.99] — 0 = raw, high = heavily smoothed. Global: applies to all modulation measurements"
          />
          <button
            onClick={() => {
              const v = parseFloat(smoothing);
              if (!isNaN(v) && v >= 0 && v < 1) {
                setKinematicSmoothing(v).catch((e) => toast.error(`Spatial FX failed: ${e}`));
              }
            }}
            className="px-2 py-1.5 bg-gray-700 hover:bg-gray-600 text-white text-xs rounded whitespace-nowrap"
            title="Apply smoothing globally"
          >
            smoothing
          </button>
        </div>
      </Section>

      {/* ── Object channels ── */}
      <Section
        title="Object channels"
        count={channelEntries.length}
        onClear={() => clearAllSpatialChannels().catch((e) => toast.error(`Spatial FX failed: ${e}`))}
      >
        {/* Création compacte en une ligne — la clé-valeur n'est pas une
            naissance d'entité (décision owner) : le sélecteur track+canal+
            valeur inline, les entrées en dessous. Toucher = tenir. */}
        <div className="flex gap-1 mb-2 items-center">
          <input type="text" value={cObject} onChange={(e) => setCObject(e.target.value)} placeholder="track" className={`${inputCls} font-mono w-14 shrink-0`} />
          <select value={cChannel} onChange={(e) => setCChannel(e.target.value as SpatialChannelName)} className={`${selectCls} flex-1 min-w-0`}>
            {SPATIAL_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {c.toLowerCase()}{sentLabel(c)}
              </option>
            ))}
          </select>
          <input type="text" value={cValue} onChange={(e) => setCValue(e.target.value)} placeholder="value" className={`${inputCls} font-mono w-16 shrink-0`} />
          <button
            onClick={handleSetChannel}
            disabled={isNaN(parseInt(cObject, 10)) || isNaN(parseFloat(cValue))}
            className="shrink-0 px-2 py-1 bg-stagespace-accent hover:opacity-90 text-gray-950 text-xs rounded font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            title="Pin the channel — touch = hold: the pair joins the programmer"
          >
            Set
          </button>
        </div>
        {/* Readback live — canaux effectifs calculés par le merge
            (statiques ⊕ modulés ⊕ zones) : l'effet réel des réglages,
            visible sans écouter le rendu. */}
        {liveEntries.length > 0 && (
          <div className="mb-2 px-2 py-1.5 bg-stagespace-panel rounded border border-stagespace-border">
            <div className="text-[9px] text-stagespace-dim uppercase tracking-widest mb-1">live — computed by merge</div>
            <div className="space-y-0.5 max-h-28 overflow-y-auto">
              {liveEntries.map(([obj, ch]) => (
                <div key={obj} className="text-[10px] font-mono text-stagespace-derived truncate">
                  trk {objIndexLabel(parseInt(obj, 10), manualOscIds)} · {describeLiveChannels(ch)}
                </div>
              ))}
            </div>
          </div>
        )}
        {channelEntries.length === 0 ? (
          <EmptyState
            size="sm"
            title="No static channels"
            hint="Pin a channel value on a specific object."
          />
        ) : (
          <div className="space-y-1">
            {channelEntries.map(([obj, channels]) => (
              <div
                key={obj}
                className={`p-2 bg-gray-800/50 rounded border cursor-pointer transition-colors ${
                  editingChannelObj === parseInt(obj, 10)
                    ? 'border-stagespace-modulation/60 bg-stagespace-modulation/5'
                    : 'border-gray-700/50 hover:border-gray-600'
                }`}
                onClick={() => setEditingChannelObj(editingChannelObj === parseInt(obj, 10) ? null : parseInt(obj, 10))}
                title="Click to inspect and edit this object's pinned channels"
              >
                <div className="flex justify-between items-start">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-white text-xs font-mono">track {objIndexLabel(parseInt(obj, 10), manualOscIds)}</span>
                      {(() => {
                        const n = SPATIAL_CHANNELS.filter((c) => heldChannelKeys.has(`${obj}:${c.toLowerCase()}`)).length;
                        return n > 0 ? (
                          <span className="text-[9px] px-1 rounded bg-stagespace-warning/20 text-stagespace-warning border border-stagespace-warning/40" title={`${n} held channel(s) — in the programmer`}>
                            {n} held
                          </span>
                        ) : null;
                      })()}
                    </div>
                    <div className="text-gray-500 text-xs font-mono truncate">{describeChannels(channels)}</div>
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); clearSpatialChannel(parseInt(obj, 10)).catch((err) => toast.error(`Spatial FX failed: ${err}`)); }}
                    className={removeBtnCls}
                    aria-label="Clear object channels"
                  ><X size={11} /></button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>

      {confirmRemove && (
        <ConfirmModal
          title="Remove spatial FX"
          message={<>Remove <b>{confirmRemove.label}</b>? This can't be undone.</>}
          confirmLabel="Remove"
          onConfirm={() => { confirmRemove.action(); setConfirmRemove(null); }}
          onCancel={() => setConfirmRemove(null)}
        />
      )}
    </div>
  );
}
