import React from 'react';
import type { CueData } from '../../store/useCuelistStore';
import {
  describeChannels,
  describeZoneShape,
  objIndexLabel,
} from '../../store/slices/spatialFxSlice';

/// Inspection d'une cue — « voir a posteriori le contenu de ce qui a été
/// enregistré » (chantier CONSOLE CO1). Pure surface de lecture : la cue
/// est déjà un snapshot typé complet côté frontend, aucun IPC n'est
/// nécessaire. Chaque catégorie n'apparaît que si elle est non-vide —
/// une cue partielle se lit comme telle, sans bruit de sections vides.

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  if (count === 0) return null;
  return (
    <div className="mt-1.5 first:mt-0">
      <div className="text-gray-500 text-[9px] font-semibold uppercase tracking-wider">
        {title} · {count}
      </div>
      <div className="mt-0.5 space-y-0.5">{children}</div>
    </div>
  );
}

/// État de sélection des composants (CONSOLE CO3) — clés stables par
/// entité : `move:<id>`, `zone:<id>`, `mod:<id>`, `pos:<obj_index>`,
/// `chan:<obj_index>`, `macros`, `global_graph`, `signal_graph`. Quand
/// `selection` est absent, le composant reste une pure surface de
/// lecture (quick-peek inline) ; présent, les rows gagnent leur
/// checkbox — la workbench de l'inspector.
export interface CueSelection {
  selected: ReadonlySet<string>;
  toggle: (key: string) => void;
}

function Row({ children, title, rowKey, selection }: {
  children: React.ReactNode;
  title?: string;
  rowKey?: string;
  selection?: CueSelection;
}) {
  const selectable = selection != null && rowKey != null;
  const checked = selectable && selection.selected.has(rowKey);
  return (
    <div
      className={`text-gray-300 text-[10px] font-mono truncate flex items-center gap-1.5 ${selectable ? 'cursor-pointer hover:bg-gray-800/60 rounded px-0.5 -mx-0.5' : ''} ${checked ? 'text-white' : ''}`}
      title={title}
      onClick={selectable ? () => selection.toggle(rowKey) : undefined}
    >
      {selectable && (
        <input
          type="checkbox"
          checked={checked}
          onChange={() => selection.toggle(rowKey)}
          onClick={(e) => e.stopPropagation()}
          className="w-2.5 h-2.5 flex-shrink-0 accent-stagespace-conduite cursor-pointer"
          aria-label={`Select ${rowKey}`}
        />
      )}
      <span className="truncate">{children}</span>
    </div>
  );
}

/// Macros non-défaut seulement — le défaut est le silence, ce qui compte
/// c'est l'écart (même doctrine que le programmer : l'absence est nominale).
function describeMacros(m: {
  speed?: number | null;
  scale?: number | null;
  shift_x?: number | null;
  shift_y?: number | null;
  shift_z?: number | null;
  yaw?: number | null;
  pitch?: number | null;
  roll?: number | null;
} | null): string | null {
  if (!m) return null;
  const parts: string[] = [];
  if (m.speed != null && m.speed !== 1) parts.push(`speed×${m.speed}`);
  if (m.scale != null && m.scale !== 1) parts.push(`scale×${m.scale}`);
  const sx = m.shift_x ?? 0, sy = m.shift_y ?? 0, sz = m.shift_z ?? 0;
  if (sx !== 0 || sy !== 0 || sz !== 0) parts.push(`shift(${sx},${sy},${sz})`);
  if ((m.yaw ?? 0) !== 0) parts.push(`yaw${m.yaw}°`);
  if ((m.pitch ?? 0) !== 0) parts.push(`pitch${m.pitch}°`);
  if ((m.roll ?? 0) !== 0) parts.push(`roll${m.roll}°`);
  return parts.length > 0 ? parts.join(' ') : null;
}

export const CueContents: React.FC<{ cue: CueData; manualOscIds: number[]; selection?: CueSelection }> = ({ cue, manualOscIds, selection }) => {
  const moves = cue.moves ?? [];
  const zones = cue.zones ?? [];
  const modulations = cue.channel_modulations ?? [];
  const positions = Object.entries(cue.manual_positions ?? {});
  const objectChannels = Object.entries(cue.object_channels ?? {});
  const macroLine = describeMacros(cue.macros);
  const scope = cue.scope ?? {};
  const scopeOff = Object.entries(scope)
    .filter(([, v]) => v === false)
    .map(([k]) => k);

  return (
    <div className="px-2 py-1.5 ml-6 border-l-2 border-stagespace-border/60 bg-gray-900/40 rounded-r">
      <Section title="moves" count={moves.length}>
        {moves.map((m) => {
          const flags = [
            m.loop_mode !== 'loop' && m.loop_mode,
            (m.fade_in ?? 0) > 0 && `in${m.fade_in}s`,
            (m.fade_out ?? 0) > 0 && `out${m.fade_out}s`,
          ].filter(Boolean).join(' ');
          const macro = describeMacros(m.macros as Parameters<typeof describeMacros>[0]);
          return (
            <Row key={m.id} rowKey={`move:${m.id}`} selection={selection} title={`${m.name} — ${m.osc_ids.length} track(s)${flags ? ' · ' + flags : ''}`}>
              <span className="text-white">{m.name}</span>
              <span className="text-gray-500">
                {' '}{m.osc_ids.length}trk{flags && ` · ${flags}`}{macro && ` · ${macro}`}
              </span>
            </Row>
          );
        })}
      </Section>

      <Section title="zones" count={zones.length}>
        {zones.map((z) => (
          <Row key={z.id} rowKey={`zone:${z.id}`} selection={selection} title={describeChannels(z.channels)}>
            <span className="text-white">{z.name || z.id}</span>
            <span className="text-gray-500">
              {' '}{describeZoneShape(z.shape)} · {describeChannels(z.channels)}
              {z.effect && ` · ${z.effect.kind}`}
            </span>
          </Row>
        ))}
      </Section>

      <Section title="modulations" count={modulations.length}>
        {modulations.map((m) => (
          <Row key={m.id} rowKey={`mod:${m.id}`} selection={selection}>
            <span className="text-white">{m.name || `${m.source.toLowerCase()}→${m.channel.toLowerCase()}`}</span>
            <span className="text-gray-500">
              {' '}×{m.scale}
              {m.offset !== 0 && ` +${m.offset}`}
              {m.object !== null && ` [${objIndexLabel(m.object, manualOscIds)}]`}
            </span>
          </Row>
        ))}
      </Section>

      <Section title="positions" count={positions.length}>
        {positions.map(([obj, pos]) => (
          <Row key={obj}>
            <span className="text-white">{objIndexLabel(Number(obj), manualOscIds)}</span>
            <span className="text-gray-500">
              {' '}@({(pos ?? [0, 0, 0]).map((v) => v.toFixed(1)).join(',')})
            </span>
          </Row>
        ))}
      </Section>

      <Section title="object channels" count={objectChannels.length}>
        {objectChannels.map(([obj, channels]) => {
          const parts = Object.entries(channels as Record<string, number | null>)
            .filter(([, v]) => v !== null && v !== undefined)
            .map(([k, v]) => `${k}=${v}`)
            .join(' ');
          return (
            <Row key={obj} rowKey={`chan:${obj}`} selection={selection} title={parts}>
              <span className="text-white">{objIndexLabel(Number(obj), manualOscIds)}</span>
              <span className="text-gray-500"> {parts}</span>
            </Row>
          );
        })}
      </Section>

      {(macroLine || scopeOff.length > 0 || cue.global_graph || cue.signal_graph) && (
        <div className="mt-1.5">
          <div className="text-gray-500 text-[9px] font-semibold uppercase tracking-wider">scene</div>
          <div className="mt-0.5 space-y-0.5">
            {macroLine && <Row rowKey="macros" selection={selection}><span className="text-gray-500">macros {macroLine}</span></Row>}
            {cue.global_graph && (
              <Row rowKey="global_graph" selection={selection}><span className="text-gray-500">global graph · {cue.global_graph.nodes?.length ?? 0} nodes</span></Row>
            )}
            {cue.signal_graph && (
              <Row rowKey="signal_graph" selection={selection}><span className="text-gray-500">signal graph · {cue.signal_graph.nodes?.length ?? 0} nodes</span></Row>
            )}
            {scopeOff.length > 0 && (
              <Row>
                <span className="text-stagespace-warning">scope excludes: {scopeOff.join(', ')}</span>
              </Row>
            )}
          </div>
        </div>
      )}

      {moves.length === 0 && zones.length === 0 && modulations.length === 0 &&
        positions.length === 0 && objectChannels.length === 0 && !macroLine && (
        <div className="text-gray-600 text-[10px] italic">empty snapshot — no recorded content</div>
      )}
    </div>
  );
};
