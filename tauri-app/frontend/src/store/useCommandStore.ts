/// Store du buffer de la console à commandes (design note COMMAND §4)
/// — le pavé TAPPE dans la ligne (D2 pur : Enter seul exécute), l'input
/// clavier et le pavé sont deux entrées interchangeables vers le même
/// buffer. Sans ce store partagé, pavé et input seraient deux mondes.
import { create } from 'zustand';
import { parseCommand } from '../utils/commandParser';
import { dispatchCommand } from '../utils/commandDispatch';

/// Touches-mots du pavé — entités et verbes s'espacent ; tout le reste
/// (chiffres, connecteurs, point) s'accole. C'est cette jonction qui
/// rend la saisie pavé naturelle : `trk` `1` `+` `3` → `trk 1+3`.
const WORD_KEYS = new Set([
  'trk', 'cue', 'pose', 'slot', 'zone', 'mod',
  'disarm', 'delete',
  'pos', 'park', 'unpark', 'release', 'origin', 'throw', 'attention',
  'arm', 'recall', 'go', 'next', 'prev',
  'snap', 'goto', 'capture', 'play', 'stop', 'solo',
  'clear', 'store', 'update', 'explode', 'converge', 'orbit', 'front',
  'spatial', 'macro', 'soundcheck', 'unsolo', 'panic', 'thru',
]);

export interface CommandEcho {
  text: string;
  ok: boolean;
  /// Horodatage — l'écho persiste mais le composant peut le faner.
  at: number;
}

interface CommandStoreState {
  buffer: string;
  echo: CommandEcho | null;
  history: string[];
  /// -1 = pas de navigation ; 0 = plus récent, croissant vers le passé.
  historyIndex: number;
  dockOpen: boolean;
  /// Visibilité de la console entière (strip + dock) — choix utilisateur
  /// persisté, toggle menu View ou touche C. Défaut visible : la présence
  /// enseigne l'existence, le menu enseigne le contrôle.
  consoleVisible: boolean;
  /// Compteur d'invocation clavier — la ligne observe et prend le focus.
  focusSeq: number;

  keyPress: (key: string) => void;
  setBuffer: (s: string) => void;
  clearBuffer: () => void;
  execute: () => Promise<void>;
  /// Porte machine (passthrough OSC /stagespace/cmd, A2) — la même
  /// grammaire, la même dispatch, l'écho visible dans la ligne (WYSIWYG :
  /// l'opérateur voit ce que la machine a fait). `machine` épargne
  /// l'historique (le spam contrôleur ne pollue pas la pile ↑↓) et ne
  /// touche jamais le buffer en cours de frappe. Retourne le succès.
  runCommand: (input: string, opts?: { machine?: boolean; from?: string }) => Promise<boolean>;
  pushHistory: (cmd: string) => void;
  historyUp: () => string | null;
  historyDown: () => string | null;
  setDockOpen: (open: boolean) => void;
  setConsoleVisible: (v: boolean) => void;
  /// Invocation clavier (touche C) — rend visible ET demande le focus :
  /// le geste d'appel doit permettre de taper dans la foulée.
  summonConsole: () => void;
}

const HISTORY_CAP = 50;

export const useCommandStore = create<CommandStoreState>((set, get) => ({
  buffer: '',
  echo: null,
  history: [],
  historyIndex: -1,
  dockOpen: typeof localStorage !== 'undefined' && localStorage.getItem('stagespace.commandDock') === '1',
  // Persisté comme dockOpen — '0' seul cache (défaut visible).
  consoleVisible: typeof localStorage === 'undefined' || localStorage.getItem('stagespace.commandConsole') !== '0',
  focusSeq: 0,
  setConsoleVisible: (v) => {
    if (typeof localStorage !== 'undefined') localStorage.setItem('stagespace.commandConsole', v ? '1' : '0');
    set({ consoleVisible: v });
  },
  summonConsole: () => {
    get().setConsoleVisible(true);
    set((s) => ({ focusSeq: s.focusSeq + 1 }));
  },

  keyPress: (key) => {
    const { buffer } = get();
    if (WORD_KEYS.has(key)) {
      // Mot-clé — espacé des deux côtés ; en tête de buffer ou après
      // espace, pas d'espace supplémentaire devant.
      const needsLead = buffer.length > 0 && !buffer.endsWith(' ');
      set({ buffer: `${buffer}${needsLead ? ' ' : ''}${key} `, historyIndex: -1 });
    } else {
      // Chiffre / connecteur / point — accolé. Après une espace de
      // mot-clé il se colle naturellement ; jamais d'espace inséré.
      set({ buffer: `${buffer}${key}`, historyIndex: -1 });
    }
  },

  setBuffer: (s) => set({ buffer: s, historyIndex: -1 }),
  clearBuffer: () => set({ buffer: '', historyIndex: -1 }),

  execute: async () => {
    const input = get().buffer.trim();
    if (!input) return;
    const ok = await get().runCommand(input);
    // Succès seulement — erreurs de syntaxe comme sémantiques laissent
    // le buffer pour correction sur place (et hors historique : une
    // erreur n'est pas une commande réutilisable).
    if (ok) set({ buffer: '', historyIndex: -1 });
  },
  runCommand: async (input, opts) => {
    const parsed = parseCommand(input.trim());
    if (!parsed.ok) {
      set({ echo: { text: parsed.error, ok: false, at: Date.now() } });
      return false;
    }
    const result = await dispatchCommand(parsed.command, opts?.from);
    set({ echo: { text: result.echo, ok: result.ok, at: Date.now() } });
    if (result.ok && !opts?.machine) get().pushHistory(input.trim());
    return result.ok;
  },

  pushHistory: (cmd) => {
    const h = [...get().history];
    // Doublon consécutif ignoré — spammer GO ne pollue pas la pile.
    if (h[h.length - 1] !== cmd) {
      h.push(cmd);
      if (h.length > HISTORY_CAP) h.shift();
    }
    set({ history: h });
  },

  historyUp: () => {
    const { history, historyIndex } = get();
    if (!history.length) return null;
    const next = Math.min(historyIndex + 1, history.length - 1);
    set({ historyIndex: next });
    return history[history.length - 1 - next];
  },

  historyDown: () => {
    const { history, historyIndex } = get();
    if (historyIndex < 0) return null;
    const next = historyIndex - 1;
    set({ historyIndex: next });
    return next < 0 ? '' : history[history.length - 1 - next];
  },

  setDockOpen: (open) => {
    if (typeof localStorage !== 'undefined') localStorage.setItem('stagespace.commandDock', open ? '1' : '0');
    set({ dockOpen: open });
  },
}));
