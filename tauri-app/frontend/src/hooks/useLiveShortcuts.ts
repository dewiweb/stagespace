import React from 'react';
import { useGraphStore } from '../store/useGraphStore';
import { useCommandStore } from '../store/useCommandStore';
import { useMoveEditorStore } from '../store/useMoveEditorStore';
import { useScoreStore } from '../store/useScoreStore';
import { toast } from '../utils/toast-helpers';
import { doGo, doCueGo, doCueNext, doCuePrev, doToggleSelectedSlot } from '../utils/liveActions';
import { doSetPosition } from '../utils/liveActionsSpatial';
import {
  writePositionClipboard, readPositionClipboard,
  serializePositionClipboard, parsePositionClipboard,
} from '../utils/graphClipboard';
import { isModalOpen, closeTopModal } from '../utils/modalGuard';
import { saveShow, loadShow } from '../utils/showFileActions';
import { safeInvoke as invoke } from '../utils/tauri';
import type { PerfStatsResponse } from '../types/generated/PerfStatsResponse';

/// Raccourcis live globaux — montés au niveau App (PAS Toolbar) pour survivre
/// au passage en mode Perform (le Toolbar se démonte ; Esc=panic et Enter=GO
/// doivent rester actifs).
///
/// Space (play/stop selected) · Esc (panic) · Enter (GO setlist — crossfade)
/// Shift+Enter (RECALL cue suivant — kill+respawn) · Backspace (cue précédent)
/// Ctrl+Z / Ctrl+Y ou Ctrl+Shift+Z (undo/redo)
export function useLiveShortcuts() {
  const undo = useGraphStore((s) => s.undo);
  const redo = useGraphStore((s) => s.redo);
  const panic = useGraphStore((s) => s.panic);

  React.useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isTextField =
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable;

      // ── Escape : chaîne de priorité explicite ──
      // 1. Un modal/picker est ouvert → Esc le ferme (jamais panic)
      // 2. Dans un champ texte → blur (le prochain Esc paniquera)
      // 3. Un mode d'édition est actif (draw/assign) → annule le mode
      // 4. Sinon → PANIC, inconditionnel (ni bouton ni React Flow ne bloquent)
      if (e.key === 'Escape') {
        if (e.defaultPrevented || e.repeat) return;
        if (isModalOpen()) {
          e.preventDefault();
          closeTopModal();
          return;
        }
        if (isTextField) {
          target.blur();
          return;
        }
        e.preventDefault();
        const gs = useGraphStore.getState();
        if (gs.cancelInteractionModes()) return;
        panic();
        return;
      }

      // Accélérateurs fichier globaux — Ctrl+S/Ctrl+O fonctionnent même en
      // cours de saisie (convention desktop : jamais en conflit avec le
      // texte tapé). Un modal ouvert les bloque (pas de save/load par-
      // dessus un dialog).
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && ['s', 'o', 'n'].includes(e.key)) {
        if (!isModalOpen()) {
          e.preventDefault();
          if (e.key === 's') void saveShow();
          else if (e.key === 'o') void loadShow();
          // Ctrl+N arme la CONFIRMATION (modale App) — le reset complet
          // d'un show ne part jamais sans l'accord de l'opérateur.
          else {
            import('../store/useMoveEditorStore').then(({ useMoveEditorStore }) => {
              useMoveEditorStore.getState().setActiveAppModal('new-show');
            });
          }
        }
        return;
      }

      // Ne pas intercepter les autres touches si on tape dans un champ
      // ou qu'un bouton a le focus (Space/Enter = activation native)
      if (isTextField || target.tagName === 'BUTTON') return;
      // Un handler plus spécifique a déjà consommé la touche
      if (e.defaultPrevented) return;
      // `?` toggle l'aide — avant le guard modal pour permettre de fermer
      // le panneau de shortcuts avec la même touche.
      if (e.key === '?' && !e.repeat) {
        e.preventDefault();
        import('../store/useMoveEditorStore').then(({ useMoveEditorStore }) => {
          const s = useMoveEditorStore.getState();
          s.setShortcutsOpen(!s.shortcutsOpen);
        });
        return;
      }
      // Un modal/picker est ouvert → aucun autre raccourci live
      if (isModalOpen()) return;
      // Maintenir la touche ne doit pas spammer GO/play
      if (e.repeat) return;
      // Dans l'éditeur React Flow : Delete/Backspace suppriment des nodes —
      // aucun raccourci live ne doit s'activer depuis le canvas.
      if (target instanceof Element && target.closest('.react-flow')) return;

      // Copier/coller la POSITION de l'objet sélectionné — Ctrl+C copie
      // la position émise (ce que l'opérateur voit), Ctrl+V l'applique
      // en position manuelle à l'objet sélectionné (reprise opérateur,
      // libérable via l'inspect bar). drawMode a son propre C/V (CPs).
      if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'v')) {
        const gs = useGraphStore.getState();
        if (gs.selectedObjIndex == null || gs.drawMode) return;
        const obj = gs.selectedObjIndex;
        if (e.key === 'c') {
          const pos = gs.emittedPositions[obj];
          if (!pos) return;
          e.preventDefault();
          const p: [number, number, number] = [pos[0], pos[1], pos[2]];
          writePositionClipboard(p);
          navigator.clipboard?.writeText(serializePositionClipboard(p)).catch(() => {});
        } else {
          e.preventDefault();
          const clip = readPositionClipboard();
          if (clip) {
            doSetPosition(obj, clip[0], clip[1], clip[2]);
            return;
          }
          navigator.clipboard
            ?.readText()
            .then((text) => {
              const parsed = parsePositionClipboard(text);
              if (parsed) doSetPosition(obj, parsed[0], parsed[1], parsed[2]);
            })
            .catch(() => {});
        }
        return;
      }

      // Surface Score — le séquenceur a son propre domaine : Space pilote
      // SON transport (pas le slot Atelier) ; undo graphe (Ctrl+Z) et les
      // conduites-busking (Enter/Backspace = GO/cue) agiraient sur le
      // mauvais domaine depuis cette vue : bloqués. Esc/panic et les
      // accélérateurs fichier restent globaux (déjà traités au-dessus).
      if (useMoveEditorStore.getState().surface === 'score') {
        if (e.key === ' ') {
          e.preventDefault();
          const ss = useScoreStore.getState();
          if (ss.playing) ss.stopScore();
          else void ss.playScore();
        }
        // Undo/redo du domaine score (UX-001) — la branche retournait
        // déjà avant l'undo graphe (mauvais domaine) ; elle route
        // maintenant vers la pile du document score.
        if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
          e.preventDefault();
          useScoreStore.getState().undoScore();
        } else if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
          e.preventDefault();
          useScoreStore.getState().redoScore();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo();
      } else if (e.key === 'Enter' && !e.shiftKey) {
        // GO = avance la SETLIST (crossfade vers le prochain move).
        // Distinct du cue recall (Shift+Enter) : le GO ne tue pas les moves
        // layerés, il fait la transition de scène prévue.
        // UX-014 — Enter est CONTEXTUEL : en surface Conduite le réflexe
        // console « Enter = GO » doit tirer la cue armée (ou la suivante) —
        // le bouton géant de la vue est CUE GO, y avancer le setlist à la
        // place piégeait l'opérateur. Partout ailleurs : GO setlist inchangé.
        e.preventDefault();
        if (useMoveEditorStore.getState().surface === 'conduite') doCueGo('keyboard');
        else doGo();
      } else if (e.key === 'Enter' && e.shiftKey) {
        // RECALL = cue suivant — kill + respawn du snapshot complet.
        // Shift requis : action de scène entière, jamais sur un Enter nu.
        e.preventDefault();
        doCueNext();
      } else if (e.key === 'Backspace') {
        // Previous cue
        e.preventDefault();
        doCuePrev();
      } else if (e.key === ' ') {
        // Space: play/stop the selected (editing) slot — même chemin que
        // l'entrée de menu Show (doToggleSelectedSlot).
        e.preventDefault();
        doToggleSelectedSlot('keyboard');
      } else if (e.key === 't' || e.key === 'T' || e.key === 'i' || e.key === 'I' || e.key === 'z' || e.key === 'Z') {
        // A3.3 — toggles viewers au clavier : T = trajectoires, I = idle,
        // Z = wireframes de zones. Mêmes setters que le menu View —
        // préférence persistée en un seul endroit (interactionModesSlice).
        // Ni ctrl ni shift : geste fréquent en composition, un seul doigt.
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        const gs = useGraphStore.getState();
        if (e.key === 't' || e.key === 'T') gs.setViewerTrajectories(!gs.viewerTrajectories);
        else if (e.key === 'z' || e.key === 'Z') gs.setViewerShowZones(!gs.viewerShowZones);
        else gs.setViewerShowIdle(!gs.viewerShowIdle);
      } else if ((e.key === 'c' || e.key === 'C') && e.altKey && !e.ctrlKey && !e.metaKey) {
        // Alt+C = console à commandes — toggle de visibilité (le chrome
        // Jeu/Conduite, choix utilisateur persisté). Alt requis : une
        // frappe nue perdue hors champ texte ne doit pas avoir d'effet
        // de bord — T/I/Z restent nues car leur effet est immédiatement
        // visible et réversible au même doigt, la console change le
        // chrome de la surface (plus structurel). Au rappel c'est une
        // invocation : le focus suit pour taper dans la foulée.
        e.preventDefault();
        const cs = useCommandStore.getState();
        if (cs.consoleVisible) cs.setConsoleVisible(false);
        else cs.summonConsole();
      }
    };
    window.addEventListener('keydown', handler);
    // Un bouton qui garde le focus après un click capture Space/Enter —
    // Space re-cliquait le bouton (ex: GO) au lieu de jouer le slot.
    const blurButtons = (e: MouseEvent) => {
      if ((e.target as HTMLElement).tagName === 'BUTTON') {
        (e.target as HTMLElement).blur();
      }
    };
    document.addEventListener('click', blurButtons, true);
    return () => {
      window.removeEventListener('keydown', handler);
      document.removeEventListener('click', blurButtons, true);
    };
  }, [undo, redo, panic]);
}

/// Polling perf stats pendant la lecture + alertes live-safety (merge thread
/// mort = blackout OSC silencieux, taux d'erreur OSC > 5%). Monté au niveau
/// App — ces alertes doivent fonctionner aussi en mode Perform.
export function usePerfStatsPolling() {
  const activeMovements = useGraphStore((s) => s.movements.length);
  const setPerfStats = useGraphStore((s) => s.setPerfStats);

  const oscErrorToastShown = React.useRef(false);
  const mergeDiedToastShown = React.useRef(false);

  React.useEffect(() => {
    if (activeMovements === 0) {
      setPerfStats({
        fps: 0,
        oscRate: 0,
        latencyMs: 0,
        mergeFrameUs: 0,
        mergeLockUs: 0,
        cpuPercent: 0,
        oscErrorRate: 0,
        oscRefusedRate: 0,
        oscSuspended: false,
        isRunning: false,
        threadDied: false,
        mergeFrames: 0,
        droppedPositions: 0,
      });
      oscErrorToastShown.current = false;
      mergeDiedToastShown.current = false;
      return;
    }
    const interval = setInterval(async () => {
      try {
        const stats = await invoke<PerfStatsResponse>('get_perf_stats');
        setPerfStats(stats);
        // Merge thread mort = blackout OSC silencieux (fps affiché = valeur
        // figée, pas un signe de vie). Alerter une fois.
        if (stats.threadDied && !mergeDiedToastShown.current) {
          mergeDiedToastShown.current = true;
          toast.error(
            'CRITICAL: merge thread died — OSC output is stopped. Stop all moves and restart playback (Esc = panic).',
            0,
          );
        }
        // Alerte OSC si taux d'erreur > 5% (une seule fois par session de playback).
        // ECONNREFUSED dominant = personne n'écoute le port cible (pas du packet loss).
        if (stats.oscErrorRate > 0.05 && !oscErrorToastShown.current) {
          oscErrorToastShown.current = true;
          const refusedDominant = stats.oscRefusedRate > stats.oscErrorRate / 2;
          const { oscAddress: host, oscPort: port } = useGraphStore.getState();
          toast.error(
            refusedDominant
              ? `OSC destination unreachable — nothing is listening on ${host}:${port}. Is the spatializer running?`
              : `OSC output failing: ${(stats.oscErrorRate * 100).toFixed(0)}% packet loss. Check network connection to spatializer.`,
            10000,
          );
        }
        if (stats.oscErrorRate < 0.01) {
          oscErrorToastShown.current = false;
        }
      } catch {
        // ignore — le prochain tick retentera
      }
    }, 500);
    return () => clearInterval(interval);
  }, [activeMovements, setPerfStats]);
}
