/// Barre d'inspect d'une zone sélectionnée — miroir exact d'ObjectInspectBar :
/// identité, géométrie, emprise live (objets actuellement sous influence),
/// actions rapides. La zone sélectionnée parle le même langage que l'objet
/// sélectionné — la sélection est un citoyen de la scène, quel que soit son
/// type.
import React from 'react';
import { useGraphStore } from '../../store/useGraphStore';
import { zoneInfluence, zoneAppliesTo, restDisplayPositions } from '../../utils/zoneMath';
import { describeZoneShape, zoneToParams } from '../../store/slices/spatialFxSlice';
import { VIZ } from '../../utils/uiColors';
import { toast } from '../../utils/toast-helpers';

interface ZoneInspectBarProps {
  positions: Record<number, [number, number, number]>;
}

function zoneCenterOf(z: { shape: { shape: string; center?: number[]; min?: number[]; max?: number[] } }): [number, number, number] {
  if (z.shape.shape === 'sphere' && z.shape.center) return z.shape.center as [number, number, number];
  if (z.shape.min && z.shape.max) {
    return [
      (z.shape.min[0] + z.shape.max[0]) / 2,
      (z.shape.min[1] + z.shape.max[1]) / 2,
      (z.shape.min[2] + z.shape.max[2]) / 2,
    ];
  }
  return [0, 0, 0];
}

export const ZoneInspectBar: React.FC<ZoneInspectBarProps> = ({ positions }) => {
  const selectedZoneId = useGraphStore((s) => s.selectedZoneId);
  const setSelectedZoneId = useGraphStore((s) => s.setSelectedZoneId);
  const zones = useGraphStore((s) => s.zones);
  const manualPositions = useGraphStore((s) => s.manualPositions);
  const trackPositions = useGraphStore((s) => s.trackPositions);
  const manualOscIds = useGraphStore((s) => s.manualOscIds);
  const holProject = useGraphStore((s) => s.holProject);

  const zone = zones.find((z) => z.id === selectedZoneId);
  if (!zone) return null;

  // Emprise live — objets actuellement sous influence de la zone. La
  // résolution de position reprend celle du render loop : émise (jeu) →
  // manuelle (drag) → origine de track (rest ghost). Sans ça le compteur
  // est muet au repos — précisément quand on règle la zone.
  const holTracks = holProject?.tracks ?? [];
  const posOf = (objIdx: number): [number, number, number] | undefined => {
    const live = positions[objIdx];
    if (live) return live;
    const mp = manualPositions[objIdx];
    if (mp) return mp;
    const trackId = holTracks[objIdx]?.id ?? manualOscIds[objIdx];
    if (trackId != null && trackPositions?.[trackId]) return trackPositions[trackId];
    // Dernier recours : la position AFFICHÉE (spawn fallback compris) —
    // la couverture reflète ce que l'utilisateur voit.
    return restDisplayPositions.get(objIdx);
  };
  let inside = 0;
  let influenced = 0;
  const nObjs = Math.max(
    Object.keys(positions).length,
    Object.keys(manualPositions).length,
    manualOscIds.length,
    holTracks.length,
    restDisplayPositions.size,
  );
  for (let objIdx = 0; objIdx < nObjs; objIdx++) {
    if (!zoneAppliesTo(zone, objIdx)) continue;
    const p = posOf(objIdx);
    if (!p) continue;
    const infl = zoneInfluence(zone, p[0], p[1], p[2]);
    if (infl >= 1) inside += 1;
    else if (infl > 0) influenced += 1;
  }
  const label = zone.name || 'unnamed zone';
  const center = zoneCenterOf(zone);

  const toggleEnabled = () => {
    const s = useGraphStore.getState();
    const z = { ...zone, enabled: !zone.enabled };
    s.updateZone(zone.id, zoneToParams(z, center))
      .then(() => toast.success(zone.enabled ? `Zone « ${label} » disabled` : `Zone « ${label} » enabled`))
      .catch((e) => toast.error(`Zone toggle failed: ${e}`));
  };

  return (
    <div className="px-1.5 py-1 rounded bg-gray-800/80 border border-gray-700 text-[10px] flex items-center gap-1.5 flex-shrink-0">
      <span
        className="w-2 h-2 rounded-full flex-shrink-0"
        style={{ backgroundColor: VIZ.zoneManual }}
      />
      <span className="text-white font-bold truncate max-w-[120px]">{label}</span>
      <span className="text-gray-400 font-mono">{describeZoneShape(zone.shape)}</span>
      {(inside > 0 || influenced > 0) && (
        <span className="text-gray-300 font-mono" title="Objects fully inside · partially in falloff">
          ⊙{inside}{influenced > 0 && `+${influenced}`}
        </span>
      )}
      {!zone.enabled && <span className="text-stagespace-warning font-semibold">off</span>}
      {!zone.name && (
        <span className="text-gray-500 italic" title="Unnamed zones can't be addressed by score curves">
          no name — no score
        </span>
      )}
      <span className="flex-1" />
      <button
        onClick={toggleEnabled}
        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
          zone.enabled
            ? 'bg-gray-700 text-gray-200 hover:bg-gray-600'
            : 'bg-stagespace-accent/70 text-gray-950 hover:bg-stagespace-accent'
        }`}
        title={zone.enabled ? 'Disable — live toggle without destroying' : 'Enable the zone'}
      >
        {zone.enabled ? 'disable' : 'enable'}
      </button>
      <button
        onClick={() => useGraphStore.getState().setEditZoneRequestId(zone.id)}
        className="px-1.5 py-0.5 rounded bg-gray-700 text-gray-200 hover:bg-gray-600 text-[10px] font-bold"
        title="Edit in the Spatial FX panel — channels, falloff, filter"
      >
        edit
      </button>
      <button
        onClick={() => setSelectedZoneId(null)}
        className="px-1 text-gray-500 hover:text-white"
        title="Désélectionner"
      >
        ×
      </button>
    </div>
  );
};

export default ZoneInspectBar;
