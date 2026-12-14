/// La ligne de commande de la console (design note COMMAND §4) — input
/// + écho inline + popup de complétion au-dessus (la strip vit en bas
/// d'écran). Clavier : ↑↓ navigue la complétion ouverte sinon
/// l'historique, Tab complète, Enter exécute, Esc ferme puis vide.
/// Le buffer est partagé (useCommandStore) — le pavé tape dedans aussi.
import React, { useRef, useState, useEffect, useMemo } from 'react';
import { useCommandStore } from '../../store/useCommandStore';
import { completeCommand, applyCompletion, type CompletionInput } from '../../utils/commandCompletion';
import { useGraphStore } from '../../store/useGraphStore';
import { useCuelistStore } from '../../store/useCuelistStore';
import { usePoseStore } from '../../store/usePoseStore';

const KIND_TONES: Record<string, string> = {
  entity: 'text-stagespace-accent',
  verb: 'text-stagespace-live',
  target: 'text-gray-200',
  connector: 'text-stagespace-warning',
  arg: 'text-stagespace-modulation',
};

export const CommandLine: React.FC = () => {
  const buffer = useCommandStore((s) => s.buffer);
  const echo = useCommandStore((s) => s.echo);
  const setBuffer = useCommandStore((s) => s.setBuffer);
  const clearBuffer = useCommandStore((s) => s.clearBuffer);
  const execute = useCommandStore((s) => s.execute);
  const historyUp = useCommandStore((s) => s.historyUp);
  const historyDown = useCommandStore((s) => s.historyDown);
  const dockOpen = useCommandStore((s) => s.dockOpen);
  const setDockOpen = useCommandStore((s) => s.setDockOpen);

  // Données vivantes de complétion — patch, cues, poses, slots.
  const manualOscIds = useGraphStore((s) => s.manualOscIds);
  const moveSlots = useGraphStore((s) => s.moveSlots);
  const zones = useGraphStore((s) => s.zones);
  const modulations = useGraphStore((s) => s.modulations);
  const cues = useCuelistStore((s) => s.cues);
  const poses = usePoseStore((s) => s.poses);

  const inputRef = useRef<HTMLInputElement>(null);
  const [dismissed, setDismissed] = useState(false);
  const [highlight, setHighlight] = useState(0);

  const candidates = useMemo(() => {
    if (dismissed || !buffer.trim()) return [];
    const ctx: CompletionInput = {
      patchedTracks: manualOscIds.filter((t): t is number => t != null),
      cues: cues.map((c, i) => ({ position: i + 1, name: c.name })),
      poses: poses.map((p) => p.name),
      slots: moveSlots.map((s) => s.oscIndex).filter((n): n is number => n != null),
      zones: zones.map((z, i) => ({ position: i + 1, name: z.name })),
      mods: modulations.map((m, i) => ({ position: i + 1, name: m.name })),
    };
    // Complétion sur le texte avant le curseur — le clavier peut éditer
    // au milieu ; le pavé appende toujours en fin.
    const pos = inputRef.current?.selectionStart ?? buffer.length;
    return completeCommand(buffer.slice(0, pos), ctx).slice(0, 8);
  }, [buffer, dismissed, manualOscIds, cues, poses, moveSlots, zones, modulations]);

  // Invocation clavier (touche C) — le focus suit le geste d'appel :
  // la console appelée au clavier se pilote au clavier. Curseur en fin,
  // comme après navigation historique.
  const focusSeq = useCommandStore((s) => s.focusSeq);
  useEffect(() => {
    if (focusSeq > 0 && inputRef.current) {
      inputRef.current.focus();
      const len = inputRef.current.value.length;
      inputRef.current.setSelectionRange(len, len);
    }
  }, [focusSeq]);

  // Le highlight se borne à la liste courante — le buffer change sous lui.
  useEffect(() => {
    setHighlight((h) => Math.min(h, Math.max(0, candidates.length - 1)));
  }, [candidates.length]);

  const popupOpen = candidates.length > 0;

  const accept = (idx: number) => {
    const c = candidates[idx];
    if (!c) return;
    const pos = inputRef.current?.selectionStart ?? buffer.length;
    const r = applyCompletion(buffer, pos, c.insert);
    setBuffer(r.text);
    requestAnimationFrame(() => {
      inputRef.current?.setSelectionRange(r.cursor, r.cursor);
      inputRef.current?.focus();
    });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      setDismissed(false);
      void execute();
      return;
    }
    if (e.key === 'Tab') {
      if (popupOpen) {
        e.preventDefault();
        accept(highlight);
      }
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (popupOpen) {
        const dir = e.key === 'ArrowDown' ? 1 : -1;
        setHighlight((h) => (h + dir + candidates.length) % candidates.length);
      } else {
        const cmd = e.key === 'ArrowUp' ? historyUp() : historyDown();
        if (cmd != null) {
          setBuffer(cmd);
          requestAnimationFrame(() => {
            inputRef.current?.setSelectionRange(cmd.length, cmd.length);
          });
        }
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // jamais de fuite — Esc live = panic ailleurs
      if (popupOpen) setDismissed(true);
      else clearBuffer();
      return;
    }
    // Toute autre frappe ré-ouvre la complétion.
    if (dismissed) setDismissed(false);
  };

  return (
    <div className="relative flex items-center gap-2 px-3 h-8 bg-stagespace-panel border-t border-stagespace-border flex-shrink-0">
      {/* Popup complétion — au-dessus, la strip est en bas d'écran. */}
      {popupOpen && (
        <div
          data-testid="completion-popup"
          className="absolute bottom-full left-2 mb-1 min-w-56 max-w-96 bg-gray-900 border border-stagespace-border rounded shadow-xl overflow-hidden z-50"
        >
          {candidates.map((c, i) => (
            <button
              key={`${c.insert}-${i}`}
              data-completion-highlight={i === highlight ? true : undefined}
              className={`w-full flex items-baseline gap-2 px-2.5 py-1 text-left text-xs transition-colors ${
                i === highlight ? 'bg-stagespace-accent/20' : 'hover:bg-gray-800'
              }`}
              onMouseDown={(e) => {
                // mousedown — avant le blur de l'input.
                e.preventDefault();
                accept(i);
              }}
              onMouseEnter={() => setHighlight(i)}
            >
              <span className={`font-mono font-semibold ${KIND_TONES[c.kind] ?? 'text-gray-200'}`}>{c.insert}</span>
              {c.detail && <span className="text-gray-500 text-[10px] truncate">{c.detail}</span>}
              <span className="ml-auto text-gray-600 text-[9px] uppercase">{c.kind}</span>
            </button>
          ))}
        </div>
      )}

      <span className="text-gray-500 text-[10px] font-mono select-none flex-shrink-0" title="Command line — pad and keyboard type here, Enter executes">
        ❯
      </span>
      <input
        ref={inputRef}
        data-testid="command-input"
        value={buffer}
        onChange={(e) => setBuffer(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="trk 1+3 park — Tab completes, Enter executes"
        className="flex-1 min-w-0 bg-transparent text-xs font-mono text-gray-100 placeholder-gray-600 outline-none"
        spellCheck={false}
        autoComplete="off"
      />
      {echo && (
        <span
          data-testid="command-echo"
          className={`text-[10px] font-mono truncate max-w-64 flex-shrink-0 ${echo.ok ? 'text-stagespace-live' : 'text-stagespace-danger'}`}
          title={echo.text}
        >
          {echo.text}
        </span>
      )}
      <button
        data-testid="dock-toggle"
        onClick={() => setDockOpen(!dockOpen)}
        className="text-gray-500 hover:text-gray-200 text-xs px-1 transition-colors flex-shrink-0"
        title={dockOpen ? 'Close the console dock' : 'Open the console dock — pad + programmer'}
      >
        {dockOpen ? '▾' : '▴'}
      </button>
    </div>
  );
};
