/// État d'enregistrement observable — le trou UX d'origine : on pouvait
/// rouler sans le savoir (rien ne l'affichait hors un toast éphémère).
///
/// - scoreRecording : capture busking → clips (frontend-local à la
///   console qui enregistre, par nature — chaque surface a sa prise)
/// - tapeRecording : flux positions 30Hz — vérité backend, synchronisée
///   par le listener app-lifetime (fetch initial + event dédié, doctrine
///   osc-armed) car plusieurs fenêtres/frontends coexistent.
import { create } from 'zustand';

interface RecorderState {
  scoreRecording: boolean;
  /// Date.now() du début de prise — elapsed affiché dans le transport.
  scoreSince: number | null;
  /// Actions captées dans la prise en cours — feedback de prise dans
  /// les surfaces sans curseur visible (Jeu). Incrémenté par rec(),
  /// reset au punch-in.
  takeEvents: number;
  tapeRecording: boolean;
  setScoreRecording: (on: boolean) => void;
  setTapeRecording: (on: boolean) => void;
  /// Sync inter-fenêtres (recorder:state) — le `since` vient de la
  /// fenêtre propriétaire : l'elapsed affiché dans les détachées doit
  /// être vrai, pas reset à la réception.
  syncScoreRecording: (on: boolean, since: number | null, events?: number) => void;
}

export const useRecorderStore = create<RecorderState>((set) => ({
  scoreRecording: false,
  scoreSince: null,
  takeEvents: 0,
  tapeRecording: false,
  setScoreRecording: (on) =>
    set({ scoreRecording: on, scoreSince: on ? Date.now() : null, takeEvents: 0 }),
  setTapeRecording: (on) => set({ tapeRecording: on }),
  syncScoreRecording: (on, since, events) =>
    set((st) => ({
      scoreRecording: on,
      scoreSince: since,
      // Le compteur voyage avec la sync — sinon la détachée afficherait
      // « ·0 » en permanence pendant une prise de la propriétaire.
      takeEvents: events !== undefined ? events : (on ? st.takeEvents : 0),
    })),
}));
