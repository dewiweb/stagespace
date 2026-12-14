/// Le pavé de commande (design note COMMAND §4, D2 pur) — chaque touche
/// TAPPE dans le buffer partagé ; Enter est la seule touche d'exécution,
/// Esc vide. Le pavé ne dispatche jamais rien lui-même : pavé et clavier
/// sont deux entrées interchangeables vers la même ligne.
import React from 'react';
import { useCommandStore } from '../../store/useCommandStore';

interface PadKey {
  label: string;
  key?: string;       // token tapé dans le buffer — absent = action
  action?: 'enter' | 'clear';
  tone?: 'entity' | 'verb' | 'digit' | 'danger' | 'enter';
  span?: boolean;
}

/// Layout grandMA-like — numérique à gauche, entités à droite, verbes
/// fréquents en bas. Les verbes choisis = ceux du live (park/release/
/// store/update/go/clear), pas l'exhaustivité de la grammaire : le
/// clavier couvre le reste.
const KEYS: PadKey[][] = [
  [
    { label: '7', key: '7', tone: 'digit' }, { label: '8', key: '8', tone: 'digit' }, { label: '9', key: '9', tone: 'digit' },
    { label: 'trk', key: 'trk', tone: 'entity' },
  ],
  [
    { label: '4', key: '4', tone: 'digit' }, { label: '5', key: '5', tone: 'digit' }, { label: '6', key: '6', tone: 'digit' },
    { label: 'cue', key: 'cue', tone: 'entity' },
  ],
  [
    { label: '1', key: '1', tone: 'digit' }, { label: '2', key: '2', tone: 'digit' }, { label: '3', key: '3', tone: 'digit' },
    { label: 'pose', key: 'pose', tone: 'entity' },
  ],
  [
    { label: '0', key: '0', tone: 'digit' }, { label: '+', key: '+', tone: 'digit' }, { label: '-', key: '-', tone: 'digit' },
    { label: 'slot', key: 'slot', tone: 'entity' },
  ],
  [
    { label: 'pos', key: 'pos', tone: 'verb' }, { label: 'park', key: 'park', tone: 'verb' }, { label: 'release', key: 'release', tone: 'verb' },
    { label: 'clear', key: 'clear', tone: 'danger' },
  ],
  [
    { label: 'store', key: 'store', tone: 'verb' }, { label: 'update', key: 'update', tone: 'verb' }, { label: 'go', key: 'go', tone: 'verb' },
    { label: 'Enter', action: 'enter', tone: 'enter' },
  ],
];

const TONES: Record<string, string> = {
  digit: 'bg-gray-800 hover:bg-gray-700 text-gray-100 border-gray-600',
  entity: 'bg-stagespace-accent/20 hover:bg-stagespace-accent/40 text-stagespace-accent border-stagespace-accent/40',
  verb: 'bg-stagespace-live/15 hover:bg-stagespace-live/35 text-stagespace-live border-stagespace-live/40',
  danger: 'bg-stagespace-warning/15 hover:bg-stagespace-warning/35 text-stagespace-warning border-stagespace-warning/40',
  enter: 'bg-stagespace-conduite/25 hover:bg-stagespace-conduite/50 text-stagespace-conduite border-stagespace-conduite/50 font-bold',
};

export const CommandPad: React.FC = () => {
  const keyPress = useCommandStore((s) => s.keyPress);
  const execute = useCommandStore((s) => s.execute);
  const clearBuffer = useCommandStore((s) => s.clearBuffer);

  const press = (k: PadKey) => {
    if (k.action === 'enter') void execute();
    else if (k.action === 'clear') clearBuffer();
    else if (k.key) keyPress(k.key);
  };

  return (
    <div data-testid="command-pad" className="flex flex-col gap-1 select-none">
      {KEYS.map((row, i) => (
        <div key={i} className="flex gap-1">
          {row.map((k) => (
            <button
              key={k.label}
              data-pad-key={k.label}
              onMouseDown={(e) => {
                // mousedown + preventDefault — le focus reste dans
                // l'input de la ligne, la complétion continue d'y vivre.
                e.preventDefault();
                press(k);
              }}
              className={`flex-1 min-w-11 px-1.5 py-1.5 rounded border text-[11px] font-mono font-semibold transition-colors active:scale-95 ${TONES[k.tone ?? 'digit']}`}
            >
              {k.label}
            </button>
          ))}
        </div>
      ))}
      <div className="flex gap-1">
        <button
          data-pad-key="esc"
          onMouseDown={(e) => { e.preventDefault(); clearBuffer(); }}
          className="flex-1 px-1.5 py-1 rounded border border-gray-700 bg-gray-800/60 hover:bg-gray-700 text-gray-400 text-[10px] font-mono transition-colors"
          title="Clear the buffer"
        >
          esc — clear buffer
        </button>
      </div>
    </div>
  );
};
