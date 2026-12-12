import React from 'react';
import { createPortal } from 'react-dom';
import { useModalGuard } from '../../utils/modalGuard';
import { nextEnabledIndex } from '../../utils/menuNav';

export type ContextMenuItem =
  | { separator: true }
  | {
      separator?: false;
      label: string;
      danger?: boolean;
      disabled?: boolean;
      title?: string;
      /// Accélérateur affiché à droite (pédagogie du raccourci — même
      /// rôle que MenuBar : le menu enseigne, le clavier exécute).
      shortcut?: string;
      onClick: () => void;
    };

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
  /// Titre optionnel (header grisé — ex: nom de l'objet ciblé).
  header?: string;
}

/// Menu contextuel générique (clic-droit) — même langue visuelle que le
/// node-menu de l'éditeur : fixed, clampé au viewport, fermeture sur
/// clic dehors / Esc / action. Les items disabled restent visibles avec
/// un title explicatif (comme MenuBar — dire pourquoi c'est grisé).
export const ContextMenu: React.FC<ContextMenuProps> = ({ x, y, items, onClose, header }) => {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = React.useState({ x, y });

  // Clamp au viewport — mesure réelle post-mount (taille variable selon
  // le nombre d'items), re-clamp sur changement d'items.
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      x: Math.min(x, window.innerWidth - r.width - 8),
      y: Math.min(y, window.innerHeight - r.height - 8),
    });
  }, [x, y, items.length]);

  // Enregistré dans la stack modalGuard tant que monté : Esc ferme le menu
  // via closeTopModal — jamais le panic (même classe de bug que le menu
  // applicatif, roadtrip F1). Le listener keydown manuel devient inutile.
  useModalGuard(onClose);

  // Navigation clavier (MEN-09) — mêmes conventions que la menubar
  // (MEN-01) : ↑↓ déplacent le highlight (wrap, sautent separators +
  // disabled), Enter active l'entrée highlightée. Capture window +
  // stopPropagation : sans ça les flèches fuyaient vers la surface sous
  // le menu (trou live — ArrowDown scrollait les lanes du score).
  const [highlight, setHighlight] = React.useState<number | null>(null);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Enter') {
        if (highlight == null) return; // pas d'exécution arbitraire
        const item = items[highlight];
        if (!item || ('separator' in item && item.separator) || item.disabled) return;
        onClose();
        item.onClick();
        return;
      }
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      setHighlight((h) => nextEnabledIndex(items, h ?? (dir === 1 ? -1 : 0), dir));
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [items, highlight, onClose]);

  React.useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as globalThis.Node)) onClose();
    };
    // Capture : un clic sur le canvas ReactFlow en dessous ne doit pas
    // démarrer un drag avant la fermeture.
    window.addEventListener('mousedown', onDown, true);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      className="fixed z-menu min-w-[180px] bg-gray-900 border border-gray-700 rounded-lg shadow-xl overflow-hidden"
      style={{ left: pos.x, top: pos.y }}
      role="menu"
    >
      {header && (
        <div className="px-3 py-1.5 text-xs font-semibold text-gray-400 uppercase tracking-wider border-b border-gray-800 truncate max-w-[240px]">
          {header}
        </div>
      )}
      {items.map((item, i) => ('separator' in item && item.separator) ? (
        <div key={i} className="border-t border-gray-800 my-0.5" />
      ) : (
        <button
          key={i}
          role="menuitem"
          disabled={item.disabled}
          title={item.title}
          onClick={() => {
            onClose();
            item.onClick();
          }}
          onMouseEnter={() => {
            // Convention desktop : le highlight clavier suit la souris —
            // sinon Enter activerait une autre entrée que celle survolée.
            if (!item.disabled) setHighlight(i);
          }}
          {...(highlight === i ? { 'data-menu-highlight': true } : {})}
          className={`w-full text-left px-3 py-1.5 text-xs transition-colors ${
            highlight === i
              ? 'bg-gray-700/60 text-white'
              : item.disabled
                ? 'text-gray-600 cursor-default'
                : item.danger
                  ? 'text-stagespace-danger hover:bg-stagespace-danger/15'
                  : 'text-gray-300 hover:bg-stagespace-accent/10 hover:text-white'
          }`}
        >
          <span className="flex items-center justify-between gap-4">
            <span>{item.label}</span>
            {item.shortcut && (
              <span className="text-[10px] text-gray-500 flex-shrink-0">{item.shortcut}</span>
            )}
          </span>
        </button>
      ))}


    </div>,
    document.body,
  );
};

export default ContextMenu;
