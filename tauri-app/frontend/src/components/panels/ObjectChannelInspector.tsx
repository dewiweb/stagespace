import React from 'react';
import { useGraphStore } from '../../store/useGraphStore';
import { toast } from '../../utils/toast-helpers';
import { Section } from '../ui/Section';
import { NumField } from '../ui/NumField';
import { InspectorHeader } from '../ui/InspectorHeader';
import {
  SPATIAL_CHANNELS,
  objIndexLabel,
} from '../../store/slices/spatialFxSlice';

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

/// ObjectChannelInspector — édition live des canaux épinglés d'un objet.
/// La paire (objet, canal) est sa propre clé stable — aucune identité
/// technique requise, et `set_spatial_channel` EST le chemin d'update
/// (écriture clé-valeur, pas de distinction create/update). Chaque canal
/// est un NumField scrubbable en write-through direct : pas de dirty
/// state — la valeur éditée EST la valeur appliquée, le backend re-liste.
/// null = canal absent (non épinglé) — vider le champ dé-épingle.
export default function ObjectChannelInspector({ objectIndex }: { objectIndex: number }) {
  const channels = useGraphStore((s) => s.objectChannels[objectIndex] ?? null);
  const setSpatialChannel = useGraphStore((s) => s.setSpatialChannel);
  const clearSpatialChannel = useGraphStore((s) => s.clearSpatialChannel);
  const setEditingChannelObj = useGraphStore((s) => s.setEditingChannelObj);
  const manualOscIds = useGraphStore((s) => s.manualOscIds);

  // Objet sans aucun canal épinglé (tout effacé) → sortir de l'inspection.
  React.useEffect(() => {
    if (channels === null) setEditingChannelObj(null);
  }, [channels, setEditingChannelObj]);

  if (!channels) return null;

  const trackLabel = objIndexLabel(objectIndex, manualOscIds);
  // La clé du type généré est le nom minuscule du canal (serde rename).
  const get = (ch: string): number | null =>
    (channels as unknown as Record<string, number | null>)[ch.toLowerCase()] ?? null;

  const writeChannel = (ch: string, v: number | null) => {
    if (v === null) {
      clearSpatialChannel(objectIndex, ch).catch((e) => toast.error(`Channel clear failed: ${e}`));
    } else {
      setSpatialChannel(objectIndex, ch.toLowerCase(), v).catch((e) =>
        toast.error(`Channel update failed: ${e}`));
    }
  };

  return (
    <div className="h-full flex flex-col overflow-hidden bg-stagespace-panel">
      <InspectorHeader
        type="channel"
        tone="text-stagespace-modulation"
        name={`track ${trackLabel}`}
        meta="pinned"
        onClose={() => setEditingChannelObj(null)}
        closeTitle="Close channel inspector — end editing (the context below resurfaces)"
      />
      <div className="flex-1 overflow-y-auto">
        <Section title="Pinned channels">
          <div className="space-y-1">
            {SPATIAL_CHANNELS.map((ch) => (
              <Row key={ch} label={ch.toLowerCase()} title={`Static ${ch.toLowerCase()} pinned on track ${trackLabel} — empty = not pinned`}>
                <NumField
                  value={get(ch)}
                  aria-label={`Channel ${ch.toLowerCase()} track ${trackLabel}`}
                  step={0.05}
                  onChange={(v) => writeChannel(ch, v)}
                />
              </Row>
            ))}
          </div>
        </Section>
      </div>
    </div>
  );
}
