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
  tapeRecording: boolean;
  setScoreRecording: (on: boolean) => void;
  setTapeRecording: (on: boolean) => void;
}

export const useRecorderStore = create<RecorderState>((set) => ({
  scoreRecording: false,
  scoreSince: null,
  tapeRecording: false,
  setScoreRecording: (on) =>
    set({ scoreRecording: on, scoreSince: on ? Date.now() : null }),
  setTapeRecording: (on) => set({ tapeRecording: on }),
}));
