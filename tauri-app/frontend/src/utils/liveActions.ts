/// Actions live partagées — source unique pour les raccourcis clavier
/// (useLiveShortcuts) et les commandes OSC `/stagespace/*` (useShowControl).
/// Toute action manuelle annule d'abord les timers pre-wait/follow pendus.
///
/// Découpé par domaine (règle modularisation) — ce module reste le point
/// d'import public, les implémentations vivent dans :
///   liveActionsShared.ts     — infra (log, NACK, désarm, routage détachée)
///   liveActionsTransport.ts  — GO setlist, cues, panic, stop
///   liveActionsSlots.ts      — slots busking, solo, macros, TC, arm
///   liveActionsSpatial.ts    — positions, soundcheck, throw, gestes, park
///   liveActionsRehearsal.ts  — répétition, tape, scores
import { useMoveEditorStore } from '../store/useMoveEditorStore';
import { useGraphStore } from '../store/useGraphStore';
import { useRecorderStore } from '../store/useRecorderStore';
import { feLog } from './tauri';
import { nack } from './liveActionsShared';
import { toast } from './toast-helpers';
export * from './liveActionsTransport';
export * from './liveActionsSlots';
export * from './liveActionsSpatial';
export * from './liveActionsRehearsal';

/// `/stagespace/view <surface>` — bascule la surface opérateur depuis
/// un contrôleur externe (atelier|conduite|jeu). Identique au clic
/// sur les onglets surface.
export function doView(v: string | number | null, from?: string): void {
  const surface = String(v);
  if (surface !== 'atelier' && surface !== 'conduite' && surface !== 'jeu' && surface !== 'score') return;
  useMoveEditorStore.getState().setSurface(surface);
  feLog(`[osc-in] /stagespace/view ${surface}${from ? ` (${from})` : ''}`);
}

/// `/stagespace/show/load <path.hfg>` — charge un fichier show depuis
/// le disque local (même fonction que le file dialog). Le chemin est
/// celui de la machine qui fait tourner STAGESPACE.
export function doShowLoad(path: string | number | null, from?: string): void {
  const p = String(path);
  if (!p) return;
  feLog(`[osc-in] /stagespace/show/load ${p}${from ? ` (${from})` : ''}`);
  // Live-safety : le rejet doit être visible des DEUX côtés — toast à
  // l'écran pour l'opérateur ET nack vers le contrôleur OSC, sinon la
  // console n'a aucun retour que son load a été refusé (C6).
  if (useGraphStore.getState().movements.length > 0) {
    nack(from, 'busy: playback — stop all moves before show load');
    toast.warning('Cannot load a show during playback — stop all moves first.');
    return;
  }
  // Prise en cours — même refus que la garde système (loadShowEnvelope),
  // mais NACKé ici : le contrôleur OSC doit savoir que son load est refusé.
  if (useRecorderStore.getState().scoreRecording) {
    nack(from, 'busy: recording — close the take before show load');
    toast.warning('Cannot load a show while recording — close the take first (⏹).');
    return;
  }
  void useGraphStore.getState().loadGraphFromFile(p);
}
