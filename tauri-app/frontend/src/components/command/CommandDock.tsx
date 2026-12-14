/// Le dock console (design note COMMAND §4, D1) — strip fermée = la
/// ligne seule (input + écho + chevron) ; ouverte = la table programmer
/// à gauche et le pavé à droite au-dessus de la ligne. Une seule ligne
/// de coût quand il est fermé, la console complète quand il est ouvert.
import React from 'react';
import { useCommandStore } from '../../store/useCommandStore';
import { CommandLine } from './CommandLine';
import { CommandPad } from './CommandPad';
import { ProgrammerTable } from './ProgrammerTable';

export const CommandDock: React.FC = () => {
  // La visibilité est un choix utilisateur (menu View / touche C) —
  // point unique : les surfaces montent le dock sans se soucier de la pref.
  const consoleVisible = useCommandStore((s) => s.consoleVisible);
  const dockOpen = useCommandStore((s) => s.dockOpen);

  if (!consoleVisible) return null;

  return (
    <div data-testid="command-dock" className="flex-shrink-0 flex flex-col border-t border-stagespace-border bg-stagespace-panel">
      {dockOpen && (
        <div data-testid="command-dock-open" className="flex gap-2 px-2 pt-2 h-60 min-h-0">
          <div className="flex-1 min-w-0 border border-stagespace-border rounded bg-stagespace-bg/60 overflow-hidden">
            <ProgrammerTable />
          </div>
          <div className="w-64 flex-shrink-0 overflow-y-auto">
            <CommandPad />
          </div>
        </div>
      )}
      <CommandLine />
    </div>
  );
};
