import React from 'react';
import { TriangleAlert } from 'lucide-react';
import { useGraphStore } from '../store/useGraphStore';
import { useMoveEditorStore } from '../store/useMoveEditorStore';
import { useOscArmed } from '../hooks/useOscArmed';
import { useShowStatusStore } from '../store/useShowStatusStore';
import { useCuelistStore } from '../store/useCuelistStore';
import { useScoreStore } from '../store/useScoreStore';
import { ModChips } from './ModChips';
import { SettingsModal } from './SettingsModal';
import { ParkedChip, OverrideChip } from './perform/ParkedChip';
import { doPanic } from '../utils/liveActions';
import { CHIP_SOLID, healthTone } from '../utils/uiColors';
import { STATUS_TONES } from './ui/StatusChip';

/// StatusBar — bandeau persistant en bas de fenêtre, monté dans App pour
/// TOUS les modes (Edit et Perform). C'est la console de monitoring moteur :
/// statut, FPS/OSC/CPU, erreurs. La dispersion précédente (header + Toolbar
/// + topbar Perform) laissait les infos vitales démontées en mode live.
///
/// Volontairement compacte (h-7) : elle informe, elle n'actionne pas —
/// PANIC vit ici — global, toutes surfaces (Toolbar = Atelier seul).
export const StatusBar: React.FC = () => {
  // Sélecteurs granulaires — perfStats rafraîchit à 2 Hz pendant le play.
  const movements = useGraphStore((s) => s.movements);
  const status = useGraphStore((s) => s.status);
  const perfStats = useGraphStore((s) => s.perfStats);
  const compileError = useGraphStore((s) => s.compileError);
  const playError = useGraphStore((s) => s.playError);
  const clearCompileError = useGraphStore((s) => s.clearCompileError);
  const clearPlayError = useGraphStore((s) => s.clearPlayError);
  const oscAddress = useGraphStore((s) => s.oscAddress);
  const oscPort = useGraphStore((s) => s.oscPort);
  const oscProfile = useGraphStore((s) => s.oscProfile);
  const [showSettings, setShowSettings] = React.useState(false);
  const [armed, setArmed] = useOscArmed();
  const flowHealth = useGraphStore((s) => s.flowHealth);
  const perceptual = useGraphStore((s) => s.perceptual);
  const debugPerfVisible = useMoveEditorStore((s) => s.debugPerfVisible);
  const backendDown = useShowStatusStore((s) => s.backendDown);
  const parked = useShowStatusStore((s) => s.parked);
  const objectStates = useGraphStore((s) => s.objectStates);
  const manualPositions = useGraphStore((s) => s.manualPositions);
  const holProject = useGraphStore((s) => s.holProject);
  const isRecalling = useCuelistStore((s) => s.isRecalling);
  const scorePlaying = useScoreStore((s) => s.playing);

  const activeCount = movements.length;
  const hasError = !!(compileError || playError);
  const errorText = compileError ? `Compile: ${compileError}` : `Play: ${playError}`;

  const statusColor =
    activeCount > 0 ? 'bg-stagespace-live' :
    status === 'compiling' ? 'bg-stagespace-warning animate-pulse' :
    status === 'error' ? 'bg-stagespace-danger' :
    status === 'compiled' ? 'bg-stagespace-info' :
    'bg-stagespace-dim';

  const statusLabel =
    activeCount > 0 ? `${activeCount} live` :
    status === 'compiling' ? 'Compiling' :
    status === 'error' ? 'Error' :
    status === 'compiled' ? 'Compiled' :
    'Idle';

  // Overrides hors park (chip cyan propre) — manual/hold/freeze ou une
  // position manuelle posée, mêmes règles que l'ex-ManualReleaseBar.
  const overrideEntries = Object.entries(objectStates)
    .filter(([i, s]) => s !== 'park' && (s === 'manual' || s === 'hold' || s === 'freeze' || manualPositions[Number(i)] != null))
    .map(([i, s]) => ({ obj: Number(i), state: (s === 'hold' || s === 'freeze' ? s : 'manual') as 'manual' | 'hold' | 'freeze' }))
    .sort((a, b) => a.obj - b.obj);

  return (
    <footer className="h-7 flex items-center gap-3 px-3 border-t border-stagespace-border bg-stagespace-panel flex-shrink-0 text-xs select-none">
      {/* PANIC — arrêt d'urgence, global sur toutes les surfaces (le
          bouton Toolbar n'existe qu'en Atelier : le panic du show ne doit
          jamais dépendre de la phase de travail). */}
      <button
        onClick={() => doPanic()}
        className={`px-3 py-0.5 rounded ${CHIP_SOLID.danger} text-[10px] font-black tracking-wider flex-shrink-0`}
        title="PANIC — stop all + positions d'origine (Esc)"
      >
        PANIC
      </button>

      {/* Statut moteur */}
      <div className="flex items-center gap-1.5 flex-shrink-0">
        <span className={`w-2 h-2 rounded-full ${statusColor}`} />
        <span className="text-gray-300 font-medium">{statusLabel}</span>
      </div>

      {/* Arm/disarm — LA métrique de sécurité live ET le contrôle :
          le chip EST l'interrupteur master, disponible sur toutes les
          surfaces (la copie Toolbar a été retirée — doublon). */}
      <button
        onClick={() => setArmed(!armed)}
        className={`px-1.5 py-0.5 rounded font-bold flex-shrink-0 border transition-colors ${
          armed
            ? `${STATUS_TONES.danger} hover:bg-stagespace-danger/50`
            : `${STATUS_TONES.dim} animate-pulse hover:bg-gray-700/50`
        }`}
        title={armed ? 'OSC LIVE — positions attempted; UDP cannot confirm delivery (a powered-off renderer host stays invisible). Click for DRY-RUN' : 'DRY-RUN — OSC muted, nothing is sent. Click to go LIVE'}
      >
        {armed ? 'LIVE' : 'DRY-RUN'}
      </button>

      {/* Recall en cours — le backend supprime les /stagespace/* entrants
          (hors panic) : sans cet indicateur, un desk dont les commandes
          sont avalées jusqu'à 120s ressemble à un bug. */}
      {isRecalling && (
        <span
          className={`px-1.5 py-0.5 rounded font-bold flex-shrink-0 border ${STATUS_TONES.conduite} animate-pulse`}
          title="Cue recall in progress — incoming show-control commands are suppressed (except panic)"
        >
          RECALL
        </span>
      )}

      {/* Objets parkés — gèlent au travers des recalls/panic. Un objet
          qui ignore le move en Atelier ou le recall en Conduite est
          indiscernable d'un bug si l'état n'est pas visible partout. */}
      {parked.length > 0 && <ParkedChip parked={parked} compact dropUp />}

      {/* Overrides live (manual/hold/freeze) — même catégorie que park
          mais transient : l'opérateur a la main, pas le moteur. Remplace
          la barre flottante ManualReleaseBar. */}
      {overrideEntries.length > 0 && <OverrideChip entries={overrideEntries} compact dropUp />}

      {/* Santé des flux — PSN tracking + last show-cmd (inclut TC). Un flux
          mort en silence = un follow-me gelé sans alerte : visible en
          permanence, pas en toast. */}
      {flowHealth.psnRunning && (
        <span
          className={`px-1.5 py-0.5 rounded font-bold flex-shrink-0 border ${
            flowHealth.psnAge != null && flowHealth.psnAge < 2000
              ? STATUS_TONES.tracking
              : `${STATUS_TONES.warning} animate-pulse`
          }`}
          title={flowHealth.psnAge != null ? `PSN tracking — dernière trame il y a ${flowHealth.psnAge}ms` : 'PSN actif, aucune trame reçue'}
        >
          {flowHealth.psnAge != null && flowHealth.psnAge < 2000 ? 'PSN ●' : 'PSN ✕'}
        </span>
      )}
      {flowHealth.tcAgeS != null && (
        <span
          className={`px-1.5 py-0.5 rounded font-bold flex-shrink-0 border ${
            flowHealth.tcAgeS < 1
              ? STATUS_TONES.tracking
              : `${STATUS_TONES.warning} animate-pulse`
          }`}
          title={flowHealth.tcAgeS < 1
            ? `Timecode locked — dernière trame il y a ${flowHealth.tcAgeS.toFixed(2)}s`
            : `Timecode perdu — dernière trame il y a ${flowHealth.tcAgeS.toFixed(1)}s`}
        >
          {flowHealth.tcAgeS < 1 ? 'TC ●' : 'TC ✕'}
        </span>
      )}
      {flowHealth.showCmdAgeS != null && flowHealth.showCmdAgeS < 10 && (
        <span
          className={`px-1.5 py-0.5 rounded font-bold flex-shrink-0 border ${STATUS_TONES.osc}`}
          title={`Show-control OSC actif — dernière commande il y a ${flowHealth.showCmdAgeS.toFixed(1)}s (toute commande, pas spécifiquement le timecode)`}
        >
          OSC ●
        </span>
      )}

      {/* Vu-mètre perceptuel — legibility (vitesse angulaire perçue,
          >5°/s = illisible), looming (approche rapide), vection (champ
          tournant en bloc). Calculé à 60fps côté merge. */}
      {(() => {
        const leg = Math.max(0, ...Object.values(perceptual.legibility_deg_s));
        const parts: { label: string; warn: boolean; tip: string }[] = [];
        if (leg > 0.1)
          parts.push({ label: `${leg.toFixed(0)}°/s`, warn: leg > 5, tip: 'legibility — vitesse angulaire max perçue (MAMA)' });
        if (perceptual.looming_ms > 0.3)
          parts.push({ label: `loom ${perceptual.looming_ms.toFixed(1)}`, warn: perceptual.looming_ms > 3, tip: 'looming — vitesse d\'approche max (m/s)' });
        if (perceptual.vection > 0.7)
          parts.push({ label: `vec ${Math.round(perceptual.vection * 100)}%`, warn: true, tip: 'vection — champ en rotation cohérente' });
        return parts.length > 0 ? (
          <span
            className={`px-1.5 py-0.5 rounded font-mono flex-shrink-0 border ${
              parts.some((p) => p.warn)
                ? STATUS_TONES.warning
                : STATUS_TONES.dim
            }`}
            title={parts.map((p) => p.tip).join(' · ')}
          >
            {parts.map((p) => p.label).join(' ')}
          </span>
        ) : null;
      })()}

      {/* Score en lecture — les moves `sc-*` et les courbes qu'il écrit
          sont sinon indiscernables d'une conduite manuelle (ou d'un bug).
          Visible sur toutes les surfaces. */}
      {scorePlaying && (
        <span
          className={`px-1.5 py-0.5 rounded font-bold flex-shrink-0 border ${STATUS_TONES.tracking}`}
          title="Le sequencer Score joue — ses clips spawnent des moves (sc-*) et ses courbes écrivent des paramètres en live"
        >
          SCORE ▶
        </span>
      )}

      {/* Modulations globales actives — un graphe signal oublié qui drive
          des macros est indiscernable d'un bug de trajectoire : visible
          en permanence, comme ARM/PSN. */}
      <ModChips />

      {/* Backend absent — un silentCatch a avalé un échec IPC. Plus de
          backend = plus d'OSC, plus de recall, plus rien : visible partout. */}
      {backendDown && (
        <span
          className={`px-1.5 py-0.5 rounded font-bold flex-shrink-0 border ${STATUS_TONES.danger} animate-pulse`}
          title="Une commande backend a échoué silencieusement — le moteur ne répond probablement plus"
        >
          BACKEND ✕
        </span>
      )}

      {/* Perf en direct — visible dès qu'un mouvement tourne */}
      {activeCount > 0 && perfStats && (
        <div className="flex items-center gap-2 font-mono flex-shrink-0">
          <span className={healthTone(perfStats.fps >= 55 ? 'ok' : perfStats.fps >= 30 ? 'degraded' : 'critical')}>
            {perfStats.fps.toFixed(0)} FPS
          </span>
          <span
            className={perfStats.oscErrorRate > 0.05 ? healthTone('critical') : 'text-stagespace-osc'}
            title="OSC packets attempted — send() succeeding does NOT prove delivery. Only a refused port (OSC SUSPENDED) is detectable; a dead/offline renderer host is invisible to UDP."
          >
            {perfStats.oscRate.toFixed(0)} osc/s
          </span>
          <span className={perfStats.cpuPercent < 50 ? 'text-gray-400' : healthTone('degraded')}>
            {perfStats.cpuPercent.toFixed(0)}% cpu
          </span>
          {/* Télémétrie dev (merge/lock µs) — gatée derrière debugPerfVisible :
              utile au bench, pas à l'opérateur en live. */}
          {debugPerfVisible && (
            <>
              <span
                className={perfStats.mergeFrameUs < 2000 ? 'text-gray-400' : perfStats.mergeFrameUs < 8000 ? healthTone('degraded') : healthTone('critical')}
                title="Temps de travail réel de la frame merge (µs) — budget 16.6ms"
              >
                {perfStats.mergeFrameUs < 1000
                  ? `${perfStats.mergeFrameUs.toFixed(0)}µs`
                  : `${(perfStats.mergeFrameUs / 1000).toFixed(1)}ms`} merge
              </span>
              <span
                className={perfStats.mergeLockUs < 100 ? 'text-gray-500' : perfStats.mergeLockUs < 500 ? healthTone('degraded') : healthTone('critical')}
                title="Temps d'attente cumulé en acquisition de locks pendant la frame merge (µs) — contention"
              >
                {perfStats.mergeLockUs < 1000
                  ? `${perfStats.mergeLockUs.toFixed(0)}µs`
                  : `${(perfStats.mergeLockUs / 1000).toFixed(1)}ms`} lock
              </span>
            </>
          )}
          {perfStats.oscSuspended && (
            <span className={`${healthTone('degraded')} font-bold animate-pulse`}>OSC SUSPENDED</span>
          )}
          {perfStats.threadDied && (
            <span className={`${healthTone('critical')} font-bold animate-pulse`}>MERGE DEAD</span>
          )}
        </div>
      )}

      {/* Erreur compile/play — pill persistante cliquable (dismiss).
          En Perform c'est le SEUL endroit où ces erreurs survivent. */}
      {hasError && (
        <button
          onClick={() => { clearCompileError(); clearPlayError(); }}
          className={`flex items-center gap-1 px-2 py-0.5 rounded border ${STATUS_TONES.danger} hover:bg-stagespace-danger/80 transition-colors min-w-0`}
          title={`${errorText} — click to dismiss`}
        >
          <TriangleAlert size={11} className="flex-shrink-0" />
          <span className="truncate max-w-[300px]">{errorText}</span>
        </button>
      )}

      <div className="flex-1" />

      {/* Salle chargée — ex-chip Toolbar : info document, à droite avec
          la destination et la version. */}
      {holProject && (
        <span className="text-stagespace-info font-medium flex-shrink-0" title="Venue (.hol) loaded">
          {holProject.tracks.length} tracks
        </span>
      )}

      {/* Destination OSC — seule source d'affichage addr/port/profile
          (visible sur toutes les surfaces, la Toolbar n'existe qu'en
          Atelier). Clic = Settings, l'info EST le point d'entrée. */}
      <button
        onClick={() => setShowSettings(true)}
        className="text-gray-500 font-mono flex-shrink-0 hover:text-gray-200 transition-colors"
        title={`OSC → ${oscAddress}:${oscPort} (${oscProfile}) — UDP: delivery unverified; OSC SUSPENDED only fires on refused port, not on a dead host — click: Settings`}
      >
        → {oscAddress}:{oscPort} {oscProfile} ·unverified
      </button>
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
      <span className="text-gray-400 font-mono flex-shrink-0" title="STAGESPACE version">
        v{__APP_VERSION__}
      </span>
    </footer>
  );
};

export default StatusBar;
