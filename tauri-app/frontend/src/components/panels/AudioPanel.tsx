import React from 'react';
import { safeInvoke as invoke } from '../../utils/tauri';
import { useGraphStore } from '../../store/useGraphStore';

interface AudioDevice {
  id: string;
  name: string;
}

export default function AudioPanel() {
  const audioState = useGraphStore((s) => s.audioState);
  const selectedAudioDeviceId = useGraphStore((s) => s.selectedAudioDeviceId);
  const setSelectedAudioDeviceId = useGraphStore((s) => s.setSelectedAudioDeviceId);
  // Le cycle de vie de la capture vit dans le store (audioListening +
  // start/stopAudioCapture), pas dans ce composant : le backend capture tant
  // que l'utilisateur ne stoppe pas explicitement — repli du panneau, volet
  // droit masqué ou mode Perform ne doivent pas tuer l'entrée audio.
  const isListening = useGraphStore((s) => s.audioListening);
  const startAudioCapture = useGraphStore((s) => s.startAudioCapture);
  const stopAudioCapture = useGraphStore((s) => s.stopAudioCapture);
  const [error, setError] = React.useState<string | null>(null);
  const [audioDevices, setAudioDevices] = React.useState<AudioDevice[]>([]);
  // Replié par défaut : la capture est un usage occasionnel, le panneau ne doit
  // pas occuper ~40% de la colonne droite en permanence.
  const [collapsed, setCollapsed] = React.useState(true);

  const startListening = React.useCallback(async () => {
    setError(null);
    try {
      await startAudioCapture();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg ?? 'Failed to start audio capture');
    }
  }, [startAudioCapture]);

  // Charger la liste des devices au montage
  React.useEffect(() => {
    invoke<AudioDevice[]>('list_audio_devices', {})
      .then((devices) => setAudioDevices(devices))
      .catch((e: unknown) => {
        console.error('[AudioPanel] list_audio_devices failed:', e);
        const msg = e instanceof Error ? e.message : String(e);
        setError(`Audio device listing failed: ${msg}`);
      });
  }, []);

  const amp = audioState.amplitude;

  return (
    <div className="flex flex-col">
      {/* Header — toujours visible, résume l'état même replié */}
      <button
        onClick={() => setCollapsed((c) => !c)}
        className="w-full flex items-center gap-2 px-3 py-2 hover:bg-gray-800/40 transition-colors text-left"
        title={collapsed ? 'Show audio input controls' : 'Hide audio input controls'}
      >
        <div className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${isListening ? 'bg-stagespace-live animate-pulse' : 'bg-gray-600'}`} />
        <h3 className="text-gray-300 font-semibold text-xs flex-1">Audio Input</h3>
        {isListening && amp && (
          <div className="w-16 h-1.5 bg-gray-900 rounded-full overflow-hidden">
            <div className="h-full bg-stagespace-accent transition-all duration-100" style={{ width: `${Math.min(100, amp.rms * 100)}%` }} />
          </div>
        )}
        {isListening && audioState.bpm && (
          <span className="text-stagespace-accent text-xs font-mono">{audioState.bpm.bpm.toFixed(0)} BPM</span>
        )}
        <span className="text-gray-400 text-xs">{collapsed ? '▸' : '▾'}</span>
      </button>

      {collapsed ? null : (
      <div className="px-3 pb-3 flex flex-col gap-2">

      {error && (
        <div className="p-2 bg-stagespace-danger/15 border border-stagespace-danger/50 rounded text-stagespace-danger text-xs">
          {error}
        </div>
      )}

      {/* Device selector */}
      <select
        value={selectedAudioDeviceId ?? ''}
        onChange={(e) => setSelectedAudioDeviceId(e.target.value || null)}
        disabled={isListening || audioDevices.length === 0}
        className="w-full text-xs bg-gray-900 border border-gray-700 rounded px-2 py-1.5 text-gray-300 focus:outline-none focus:border-stagespace-accent"
      >
        <option value="">{audioDevices.length === 0 ? 'No devices' : 'Default device'}</option>
        {audioDevices.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </select>

      {/* Status */}
      <div className="p-2.5 bg-gray-800/50 rounded-lg border border-gray-700/50">
        <div className="flex items-center justify-between mb-2">
          <span className="text-gray-400 text-xs">Status</span>
          <div className="flex items-center gap-1.5">
            <div className={`w-1.5 h-1.5 rounded-full ${isListening ? 'bg-stagespace-live animate-pulse' : 'bg-gray-600'}`} />
            <span className={`text-xs font-medium ${isListening ? 'text-stagespace-live' : 'text-gray-500'}`}>
              {isListening ? 'Active' : 'Inactive'}
            </span>
          </div>
        </div>
      </div>

      {/* Amplitude */}
      {isListening && amp && (
        <div className="space-y-2">
          <div className="text-gray-400 text-xs font-medium uppercase tracking-wide">Amplitude</div>
          <Bar label="RMS" value={amp.rms} color="bg-stagespace-accent" />
          <Bar label="Bass" value={amp.bass} color="bg-stagespace-accent" />
          <Bar label="Mid" value={amp.mid} color="bg-stagespace-accent" />
          <Bar label="High" value={amp.high} color="bg-stagespace-accent" />
        </div>
      )}

      {/* BPM */}
      {isListening && audioState.bpm && (
        <div className="p-2.5 bg-gray-800/50 rounded-lg border border-gray-700/50">
          <div className="flex items-center justify-between">
            <span className="text-gray-400 text-xs">BPM</span>
            <span className="text-white text-lg font-mono font-bold">
              {audioState.bpm.bpm.toFixed(0)}
            </span>
          </div>
          <div className="mt-1 h-1 bg-gray-900 rounded-full overflow-hidden">
            <div
              className="h-full bg-stagespace-accent transition-all"
              style={{ width: `${audioState.bpm.confidence * 100}%` }}
            />
          </div>
          <div className="text-gray-400 text-xs mt-0.5">Confidence {(audioState.bpm.confidence * 100).toFixed(0)}%</div>
        </div>
      )}

      {/* Spectrum */}
      {isListening && audioState.spectrum && (
        <div className="space-y-1.5">
          <div className="text-gray-400 text-xs font-medium uppercase tracking-wide">Spectrum</div>
          <SpectrumView spectrum={audioState.spectrum.spectrum} fftSize={audioState.spectrum.fft_size} sampleRate={audioState.spectrum.sample_rate ?? 44100} />
        </div>
      )}

      <div className="mt-auto">
        <button
          onClick={isListening ? stopAudioCapture : startListening}
          disabled={audioDevices.length === 0}
          className={`w-full py-2 px-3 rounded-lg font-medium text-xs transition-all ${
            isListening
              ? 'bg-stagespace-danger hover:opacity-90 text-white'
              : audioDevices.length === 0
              ? 'bg-gray-700 text-gray-500 cursor-not-allowed'
              : 'bg-stagespace-accent hover:opacity-90 text-gray-950'
          }`}
        >
          {isListening ? 'Stop' : 'Start'}
        </button>
      </div>
      </div>
      )}
    </div>
  );
}

const Bar: React.FC<{ label: string; value: number; color: string }> = ({ label, value, color }) => (
  <div className="flex items-center gap-2">
    <span className="text-gray-500 text-xs w-10">{label}</span>
    <div className="flex-1 h-2 bg-gray-900 rounded-full overflow-hidden">
      <div
        className={`h-full ${color} transition-all duration-100 rounded-full`}
        style={{ width: `${Math.min(100, value * 100)}%` }}
      />
    </div>
    <span className="text-gray-400 text-xs font-mono w-8 text-right">{(value * 100).toFixed(0)}%</span>
  </div>
);

const SpectrumView: React.FC<{ spectrum: number[]; fftSize: number; sampleRate: number }> = ({ spectrum, fftSize, sampleRate }) => {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const smoothedRef = React.useRef<number[]>([]);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Axe logarithmique en Hertz : l'ancien échantillonnage linéaire prenait
    // un bin isolé tous les ~400 Hz, donc les pics musicaux passaient entre
    // les barres. Chaque barre agrège maintenant sa bande de fréquence et
    // prend son maximum perceptuel — le spectre reste absolu (silence = bas).
    const bars = 48;
    const barWidth = w / bars;
    const binHz = sampleRate / Math.max(fftSize, 1);
    const nyquist = sampleRate / 2;
    const minHz = 20;
    const maxHz = Math.max(minHz * 2, nyquist);

    // Réponse type analyseur musical : chaque barre représente le pic de sa
    // bande logarithmique, sans additionner l'énergie de centaines de bins.
    // Cette distinction est importante — additionner la puissance ferait
    // monter artificiellement les aigus même sur du silence/bruit, puisque
    // les bandes logarithmiques hautes sont beaucoup plus larges en bins.
    const rawBars = Array.from({ length: bars }, (_, i) => {
      const f0 = minHz * Math.pow(maxHz / minHz, i / bars);
      const f1 = minHz * Math.pow(maxHz / minHz, (i + 1) / bars);
      const start = Math.max(0, Math.floor(f0 / binHz));
      const end = Math.min(spectrum.length, Math.max(Math.ceil(f1 / binHz), start + 1));
      let peak = 0;
      for (let j = start; j < end; j++) peak = Math.max(peak, spectrum[j] ?? 0);
      return peak;
    });
    const previous = smoothedRef.current;
    if (previous.length !== bars) smoothedRef.current = Array.from({ length: bars }, () => 0);
    const smoothed = smoothedRef.current;

    for (let i = 0; i < bars; i++) {
      // Léger lissage fréquentiel pour supprimer l'effet peigne/bin isolé,
      // sans créer de pente artificielle vers les hautes fréquences.
      const left = rawBars[Math.max(0, i - 1)];
      const center = rawBars[i];
      const right = rawBars[Math.min(bars - 1, i + 1)];
      const raw = center * 0.64 + (left + right) * 0.18;
      // Attack rapide, release plus lent : lisible comme un analyseur musical,
      // sans figer les pics ni laisser le bruit trembler frame par frame.
      const k = raw > smoothed[i] ? 0.68 : 0.24;
      smoothed[i] += (raw - smoothed[i]) * k;
      const barH = smoothed[i] * h;
      const hue = 200 + (i / bars) * 80;
      ctx.fillStyle = `hsl(${hue}, 80%, 50%)`;
      ctx.fillRect(i * barWidth, h - barH, barWidth - 1, barH);
    }
  }, [spectrum, fftSize, sampleRate]);

  return (
    <canvas
      ref={canvasRef}
      width={220}
      height={60}
      className="w-full h-[60px] bg-gray-900 rounded border border-gray-700/50"
    />
  );
};
