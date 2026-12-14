/// La table programmer du dock (design note COMMAND §4) — TOUT ce qui
/// est tenu, au même endroit : positions manuelles et park (la lacune
/// du compteur FX est comblée ici — le dock est la surface console, le
/// programmer y est complet), zones, modulations, canaux tenus. Chaque
/// ligne a sa libération ; release ≠ destruction, l'entité redevient
/// vulnérable au prochain recall.
import React from 'react';
import { useGraphStore } from '../../store/useGraphStore';
import { doClearPosition, doUnpark } from '../../utils/liveActionsSpatial';
import { objIndexLabel } from '../../store/slices/spatialFxSlice';
import { SOURCE_CHIP } from '../../utils/sourceColors';
import { toast } from '../../utils/toast-helpers';
import { clearEverything } from '../../utils/commandDispatch';

interface Row {
  id: string;
  entity: string;
  kind: string;
  tone: 'position' | 'park' | 'zone' | 'modulation' | 'channel';
  release: () => void;
}

/// La couleur des positions/park vient de SOURCE_CHIP — la couleur code
/// QUI pilote l'objet (doctrine sourceColors, module allowlisté) ;
/// zones/modulations/canaux ne sont pas des sources de contrôle objet,
/// ils restent en tokens de rôle du thème.
const TONES: Record<Row['tone'], string> = {
  position: `${SOURCE_CHIP.manual} border border-transparent`,
  park: `${SOURCE_CHIP.park} border border-transparent`,
  zone: 'text-stagespace-accent border-stagespace-accent/40 bg-stagespace-accent/10',
  modulation: 'text-stagespace-modulation border-stagespace-modulation/40 bg-stagespace-modulation/10',
  channel: 'text-stagespace-info border-stagespace-info/40 bg-stagespace-info/10',
};

export const ProgrammerTable: React.FC = () => {
  const objectStates = useGraphStore((s) => s.objectStates);
  const manualOscIds = useGraphStore((s) => s.manualOscIds);
  const zones = useGraphStore((s) => s.zones);
  const modulations = useGraphStore((s) => s.modulations);
  const heldChannels = useGraphStore((s) => s.heldChannels);
  const releaseZone = useGraphStore((s) => s.releaseZone);
  const releaseModulation = useGraphStore((s) => s.releaseModulation);
  const releaseChannel = useGraphStore((s) => s.releaseChannel);

  const rows: Row[] = [];

  // Positions et park — obj_index space, affichage track_id (opérateur).
  for (const [objStr, state] of Object.entries(objectStates)) {
    const obj = Number(objStr);
    const label = `trk ${objIndexLabel(obj, manualOscIds)}`;
    if (state === 'manual' || state === 'hold') {
      rows.push({
        id: `pos-${obj}`, entity: label, kind: state === 'hold' ? 'position (hold)' : 'position', tone: 'position',
        release: () => doClearPosition(obj),
      });
    } else if (state === 'park') {
      rows.push({
        id: `park-${obj}`, entity: label, kind: 'parked', tone: 'park',
        release: () => doUnpark(obj),
      });
    }
  }
  for (const z of zones.filter((z) => z.held)) {
    rows.push({
      id: `zone-${z.id}`, entity: z.name || z.id, kind: 'zone', tone: 'zone',
      release: () => releaseZone(z.id).catch((e) => toast.error(`Release failed: ${e}`)),
    });
  }
  for (const m of modulations.filter((m) => m.held)) {
    rows.push({
      id: `mod-${m.id}`, entity: m.name || m.id, kind: 'modulation', tone: 'modulation',
      release: () => releaseModulation(m.id).catch((e) => toast.error(`Release failed: ${e}`)),
    });
  }
  for (const [obj, ch] of heldChannels) {
    rows.push({
      id: `ch-${obj}-${ch}`, entity: `trk ${objIndexLabel(obj, manualOscIds)}`, kind: `${ch.toLowerCase()} channel`, tone: 'channel',
      release: () => releaseChannel(obj, ch).catch((e) => toast.error(`Release failed: ${e}`)),
    });
  }

  return (
    <div data-testid="programmer-table" className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between px-2 py-1 border-b border-stagespace-border">
        <span className="text-[10px] uppercase tracking-widest text-stagespace-warning font-semibold">
          programmer — {rows.length} held
        </span>
        {rows.length > 0 && (
          <button
            data-testid="programmer-release-all"
            onClick={() => {
              clearEverything()
                .then((echo) => toast.info(echo))
                .catch((e) => toast.error(`Release failed: ${e}`));
            }}
            className="text-[10px] px-1.5 py-0.5 rounded bg-stagespace-warning/15 text-stagespace-warning border border-stagespace-warning/40 hover:bg-stagespace-warning/30 transition-colors"
          >
            release all
          </button>
        )}
      </div>
      <div className="flex-1 overflow-y-auto min-h-0">
        {rows.length === 0 ? (
          <div className="px-2 py-3 text-gray-600 text-[10px] font-mono text-center">
            empty — nothing dominates the next recall
          </div>
        ) : (
          rows.map((r) => (
            <div key={r.id} data-testid={`programmer-row-${r.id}`} className="flex items-center gap-2 px-2 py-0.5 border-b border-stagespace-border/40 hover:bg-gray-800/40">
              <span className={`text-[10px] px-1 rounded border ${TONES[r.tone]}`}>{r.kind}</span>
              <span className="text-xs text-gray-200 font-mono truncate flex-1">{r.entity}</span>
              <button
                data-testid={`release-${r.id}`}
                onClick={r.release}
                className="text-gray-500 hover:text-stagespace-warning text-xs px-1 transition-colors"
                title={`Release ${r.entity} — it becomes vulnerable to the next recall again`}
              >
                ×
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
