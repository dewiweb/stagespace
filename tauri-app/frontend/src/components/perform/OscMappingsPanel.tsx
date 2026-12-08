import React from 'react';
import { useGraphStore } from '../../store/useGraphStore';
import { safeInvoke, silentCatch } from '../../utils/tauri';
import { toast } from '../../utils/toast-helpers';
import type { MappingSource } from '../../types/generated/MappingSource';
import { validateDestinationSpec } from '../../store/slices/oscSlice';

/// Liste + création des mappings OSC IN — destination texte
/// (`handler:name`, `macro:scale`, `channel:gain:3`, `position:2`,
/// `modparam:<rule>:<field>`) + aspect de la source (valeur, delta ou
/// vélocité du geste) + LEARN : bouge le fader, l'adresse se remplit
/// toute seule.
export const OscMappingsPanel: React.FC = () => {
  const oscMappings = useGraphStore((s) => s.oscMappings);
  const addOscMapping = useGraphStore((s) => s.addOscMapping);
  const removeOscMapping = useGraphStore((s) => s.removeOscMapping);
  const setOscMappingEnabled = useGraphStore((s) => s.setOscMappingEnabled);
  const learnAddOscMapping = useGraphStore((s) => s.learnAddOscMapping);
  const [dest, setDest] = React.useState('');
  const [aspect, setAspect] = React.useState<MappingSource>('value');
  const [transform, setTransform] = React.useState('');
  const [addr, setAddr] = React.useState('');
  const [learning, setLearning] = React.useState(false);
  const [liveValues, setLiveValues] = React.useState<Record<string, number[]>>({});
  const mappings = Array.from(oscMappings.values());

  // Mount : re-pull backend — les mappings restaurés par un show load (ou
  // modifiés par une autre UI sync) ne passent pas par le store local.
  React.useEffect(() => {
    void useGraphStore.getState().refreshOscMappings?.();
     
  }, []);

  // Valeurs live : poll léger — l'opérateur voit son fader bouger dans la
  // liste (feedback immédiat du learn ET du mapping).
  React.useEffect(() => {
    const t = setInterval(() => {
      safeInvoke<Record<string, number[]>>('osc_get_all_values')
        .then((v) => setLiveValues(v ?? {}))
        .catch(silentCatch);
    }, 500);
    return () => clearInterval(t);
  }, []);

  // Sérialise le transform pour pré-remplir le formulaire à l'édition —
  // addOscMapping remplace à même adresse (insert HashMap) = update.
  const describeTransform = (t: unknown): string => {
    const tr = (t ?? {}) as Record<string, number | null>;
    const parts: string[] = [];
    const dflt: Record<string, number | null> = { scale: 1, offset: 0, smooth: 0, deadzone: 0 };
    for (const k of ['scale', 'offset', 'min', 'max', 'smooth', 'deadzone']) {
      const v = tr[k];
      if (v != null && v !== dflt[k]) parts.push(`${k}=${v}`);
    }
    return parts.join(' ');
  };

  const describe = (d: unknown): string => {
    const m = d as { kind: string };
    if (m.kind === 'channel') {
      const c = d as { channel: string; object: unknown };
      return `channel:${c.channel}:${c.object}`;
    }
    if (m.kind === 'macro') return `macro:${(d as { name: string }).name}`;
    if (m.kind === 'position') return `position:${(d as { object: unknown }).object}`;
    if (m.kind === 'modulation_param') {
      const c = d as { rule: string; field: string };
      return `modparam:${c.rule}:${c.field}`;
    }
    return `handler:${(d as { name: string }).name}`;
  };

  const doLearn = async () => {
    if (!dest.trim()) {
      toast.warning('Enter a destination first (e.g. channel:gain:3 or macro:scale)');
      return;
    }
    // Même validation upfront que le Add — sinon un mapping invalide appris
    // serait rejeté par le backend en silence après les 10 s d'attente.
    const invalid = validateDestinationSpec(dest.trim());
    if (invalid) { toast.warning(invalid); return; }
    setLearning(true);
    let learned: string | null = null;
    let rejected: unknown = null;
    try {
      learned = await learnAddOscMapping(dest.trim(), transform.trim() || null);
    } catch (e) {
      rejected = e;
    }
    setLearning(false);
    if (rejected) toast.error(`Mapping rejected: ${rejected}`);
    else if (learned) toast.success(`Learned → ${learned}`);
    else toast.warning('OSC learn timed out — move the fader/knob');
  };

  return (
    <div className="px-4 py-3 space-y-2 text-xs">
      <div className="text-gray-400 uppercase tracking-wider">OSC IN mappings ({mappings.length})</div>
      {mappings.map((m) => (
        <div key={m.address} className={`flex items-center gap-2 py-1 border-b border-gray-800/50 ${m.enabled === false ? 'opacity-40' : ''}`}>
          <input
            type="checkbox"
            checked={m.enabled !== false}
            onChange={(e) => void setOscMappingEnabled(m.address, e.target.checked)}
            className="w-4 h-4 flex-shrink-0"
            title={m.enabled !== false ? 'Disable (kept, no dispatch)' : 'Enable'}
          />
          <span className="text-stagespace-osc font-mono truncate flex-1">{m.address}</span>
          {liveValues[m.address] && (
            <span className="text-stagespace-live/80 font-mono text-[10px] tabular-nums">
              {liveValues[m.address].map((v) => v.toFixed(2)).join(' ')}
            </span>
          )}
          {(m.source ?? 'value') !== 'value' && (
            <span
              className="text-stagespace-modulation text-[9px] font-bold uppercase"
              title={m.source === 'delta' ? 'Delta — the variation is routed, not the value' : 'Velocity — the gesture speed is routed'}
            >
              {m.source === 'delta' ? 'Δ' : 'Δ/t'}
            </span>
          )}
          <span className="text-gray-400">→</span>
          <span className="text-gray-200">{describe(m.destination)}</span>
          <button
            onClick={() => {
              setAddr(m.address);
              setDest(describe(m.destination));
              setTransform(describeTransform(m.transform));
              setAspect(m.source ?? 'value');
            }}
            className="text-gray-500 hover:text-stagespace-osc px-1"
            title="Edit — pre-fills the form (Add replaces at the same address)"
          >
            ✎
          </button>
          <button
            onClick={() => void removeOscMapping(m.address)}
            className="text-gray-600 hover:text-stagespace-danger px-1"
            title="Remove mapping"
          >
            ✕
          </button>
        </div>
      ))}
      {mappings.length === 0 && <div className="text-gray-600 italic">No mappings yet</div>}
      <div className="flex items-center gap-2 pt-1">
        <input
          value={addr}
          onChange={(e) => setAddr(e.target.value)}
          placeholder="/fader/1"
          className="w-44 bg-gray-900 border border-gray-700 rounded px-2 py-1.5 text-gray-200 font-mono"
        />
        <span className="text-gray-500">→</span>
        <input
          value={dest}
          onChange={(e) => setDest(e.target.value)}
          placeholder="channel:gain:3 | macro:scale | modparam:rule:scale"
          className="flex-1 bg-gray-900 border border-gray-700 rounded px-2 py-1.5 text-gray-200 font-mono"
        />
        <select
          value={aspect}
          onChange={(e) => setAspect(e.target.value as MappingSource)}
          className="bg-gray-900 border border-gray-700 rounded px-1 py-1.5 text-gray-300"
          title="Routed aspect — raw value, variation (delta) or gesture speed (velocity)"
        >
          <option value="value">val</option>
          <option value="delta">Δ delta</option>
          <option value="velocity">Δ/t vel</option>
        </select>
        <input
          value={transform}
          onChange={(e) => setTransform(e.target.value)}
          placeholder="scale=… (opt)"
          className="w-28 bg-gray-900 border border-gray-700 rounded px-2 py-1.5 text-gray-200 font-mono"
        />
        <button
          onClick={() => {
            if (!addr.trim() || !dest.trim()) { toast.warning('Address + destination required'); return; }
            // Validation upfront — une variante inconnue (macro:speed…) serait
            // rejetée par le backend en silence sinon (roadtrip T2).
            const invalid = validateDestinationSpec(dest.trim());
            if (invalid) { toast.warning(invalid); return; }
            // Clear au succès seulement — en échec l'opérateur corrige la
            // typo au lieu de tout retaper. Le rejet IPC est enfin surfacé.
            addOscMapping(addr.trim(), dest.trim(), transform.trim() || null, aspect)
              .then(() => setAddr(''))
              .catch((e) => toast.error(`Mapping rejected: ${e}`));
          }}
          className="px-3 py-1.5 rounded bg-stagespace-accent text-gray-950 font-semibold"
        >
          Add
        </button>
        <button
          onClick={() => void doLearn()}
          disabled={learning}
          className={`px-4 py-1.5 rounded font-bold ${learning ? 'bg-stagespace-osc animate-pulse' : 'bg-stagespace-osc/80 hover:bg-stagespace-osc'} text-gray-950`}
          title="OSC learn — move the fader: the address auto-fills"
        >
          {learning ? 'MOVE…' : 'LEARN'}
        </button>
      </div>
    </div>
  );
};
