/// MEN-07 — menu contextuel du pad Jeu (C17). Composant pur piloté par
/// props — PerformView ne fait que l'instancier avec l'état du slot,
/// même séparation présentation/câblage que ConduiteView. Les verbes
/// sont dynamiques (Play/Stop, ±setlist) : un menu qui montre « Stop »
/// sur un pad arrêté mentirait sur ce que le clic fera.
import React from 'react';
import ContextMenu from '../ui/ContextMenu';

export interface PadContextMenuProps {
  x: number;
  y: number;
  slotName: string;
  /// Numéro OSC stable du slot — survit aux réordonnements (UX-013),
  /// l'opérateur le connaît par cœur (/stagespace/slot n).
  oscNum: number;
  isPlaying: boolean;
  inSetlist: boolean;
  onPlay: () => void;
  onStop: () => void;
  /// Inspect = sélection pour l'édition des paramètres (le « tap » du
  /// pad) — le menu rend le geste découvrable, pas seulement mémorisé.
  onInspect: () => void;
  onToggleSetlist: () => void;
  onDuplicate: () => void;
  onClose: () => void;
}

export const PadContextMenu: React.FC<PadContextMenuProps> = ({
  x, y, slotName, oscNum, isPlaying, inSetlist,
  onPlay, onStop, onInspect, onToggleSetlist, onDuplicate, onClose,
}) => (
  <ContextMenu
    x={x}
    y={y}
    header={`${slotName} — #${oscNum}`}
    onClose={onClose}
    items={[
      isPlaying
        ? { label: 'Stop', title: 'Stop the move (slot fade-out)', onClick: onStop }
        : { label: 'Play', title: 'Play the move (slot fade-in)', onClick: onPlay },
      {
        label: 'Inspect',
        title: 'Open the move parameters for editing',
        onClick: onInspect,
      },
      { separator: true },
      inSetlist
        ? {
            label: 'Remove from setlist',
            title: 'Leave the show flow — the move stays available as a layer',
            onClick: onToggleSetlist,
          }
        : {
            label: 'Add to setlist',
            title: 'Join the show flow — GO will reach this move',
            onClick: onToggleSetlist,
          },
      {
        label: 'Duplicate',
        title: 'Copy the move into a new slot',
        onClick: onDuplicate,
      },
      // Pas de Delete : la doctrine PerformView exclut explicitement la
      // suppression de la surface live (« tout ce qui peut casser le
      // show ») — la destruction reste une affaire de l'Atelier.
    ]}
  />
);

export default PadContextMenu;
