import React from 'react';
import { X } from 'lucide-react';
import { Slider } from './ui/Slider';
import { IconButton } from './ui/IconButton';
import type { AudioMod, AudioModTarget } from '../store/useMoveEditorStore';
import { useMoveEditorStore } from '../store/useMoveEditorStore';
import { useGraphStore } from '../store/useGraphStore';
import { audioSourceLabel, audioTargetLabel } from '../utils/audioModLabels';
import { toast } from '../utils/toast-helpers';

/// Valeur live de la source, formatée pour la rangée du mod — la chaîne
/// capture→analyse doit être visible d'un coup d'œil, sinon un mod inerte
/// est indéboguable. Mêmes champs que `get_audio_value` côté moteur.
function liveSourceDisplay(source: AudioMod['source'], audio: ReturnType<typeof useGraphStore.getState>['audioState']): string | null {
  if (typeof source === 'string') {
    switch (source) {
      case 'bpm':
        return audio.bpm ? `${audio.bpm.bpm.toFixed(0)} BPM` : null;
      case 'amplitude_rms':
        return audio.amplitude ? `${(audio.amplitude.rms * 100).toFixed(0)} %` : null;
      case 'amplitude_bass':
        return audio.amplitude ? `${(audio.amplitude.bass * 100).toFixed(0)} %` : null;
      case 'amplitude_mid':
        return audio.amplitude ? `${(audio.amplitude.mid * 100).toFixed(0)} %` : null;
      case 'amplitude_high':
        return audio.amplitude ? `${(audio.amplitude.high * 100).toFixed(0)} %` : null;
      default:
        return null;
    }
  }
  const idx = source.spectrum_band;
  const v = audio.spectrum?.bands?.[idx] ?? audio.spectrum?.spectrum?.[idx];
  return v != null ? `${(v * 100).toFixed(0)} %` : null;
}

// Le delta audio = amount × valeur (dans l'unité native de la macro).
// Pour yaw/pitch/roll l'unité est le DEGRÉ : un amount de 2 ne donne
// qu'un swing de ±2° — imperceptible. Les cibles rotation ont donc
// une plage d'intensité en degrés (jusqu'à 360° de swing).
const ROTATION_TARGETS: ReadonlySet<AudioModTarget> = new Set(['yaw', 'pitch', 'roll']);

const amountRange = (target: AudioModTarget) =>
  ROTATION_TARGETS.has(target)
    ? { max: 360, step: 1, decimals: 0 }
    : { max: 2, step: 0.05, decimals: 2 };

export function AudioModAdder({ onAdd, onCancel }: { onAdd: (mod: AudioMod) => void; onCancel: () => void }) {
  const [sourceKind, setSourceKind] = React.useState<'bpm' | 'amplitude_rms' | 'amplitude_bass' | 'amplitude_mid' | 'amplitude_high' | 'spectrum_band'>('amplitude_bass');
  const [spectrumBand, setSpectrumBand] = React.useState(0);
  const [target, setTarget] = React.useState<AudioModTarget>('radius_scale');
  const [amount, setAmount] = React.useState(0.5);

  // Défaut sensé au changement de cible : 90° pour une rotation
  // (0.5 serait imperceptible), 0.5 sinon.
  const onTargetChange = (t: AudioModTarget) => {
    setTarget(t);
    setAmount(ROTATION_TARGETS.has(t) ? 90 : 0.5);
  };

  return (
    <div className="bg-gray-800/80 rounded p-2 space-y-2 border border-stagespace-modulation/40">
      <div>
        <div className="text-gray-400 text-xs mb-0.5">Source</div>
        <select value={sourceKind}
          onChange={(e) => setSourceKind(e.target.value as typeof sourceKind)}
          className="w-full bg-gray-900 text-white text-xs rounded px-1.5 py-1 border border-gray-700">
          <option value="bpm">BPM</option>
          <option value="amplitude_rms">Amplitude RMS</option>
          <option value="amplitude_bass">Bass</option>
          <option value="amplitude_mid">Mid</option>
          <option value="amplitude_high">High</option>
          <option value="spectrum_band">Spectrum band</option>
        </select>
        {sourceKind === 'spectrum_band' && (
          <select value={spectrumBand}
            onChange={(e) => setSpectrumBand(parseInt(e.target.value, 10))}
            className="w-full mt-1 bg-gray-900 text-white text-xs rounded px-1.5 py-1 border border-gray-700">
            {Array.from({ length: 8 }, (_, i) => <option key={i} value={i}>Band {i}</option>)}
          </select>
        )}
      </div>
      <div>
        <div className="text-gray-400 text-xs mb-0.5">Target (macro)</div>
        <select value={typeof target === 'string' ? target : 'radius_scale'}
          onChange={(e) => onTargetChange(e.target.value as AudioModTarget)}
          className="w-full bg-gray-900 text-white text-xs rounded px-1.5 py-1 border border-gray-700">
          <option value="radius_scale">Radius Scale</option>
          <option value="height_offset">Height Offset</option>
          <option value="speed">Speed</option>
          <option value="scale">Scale</option>
          <option value="offset_x">Offset X</option>
          <option value="offset_y">Offset Y</option>
          <option value="offset_z">Offset Z</option>
          <option value="yaw">Yaw</option>
          <option value="pitch">Pitch</option>
          <option value="roll">Roll</option>
        </select>
      </div>
      <Slider label={`Intensity${ROTATION_TARGETS.has(target) ? ' (deg)' : ''}`}
        value={amount} min={0} {...amountRange(target)}
        onChange={setAmount} tone="modulation" />
      <div className="flex gap-1.5">
        <button onClick={() => onAdd({ source: sourceKind === 'spectrum_band' ? { spectrum_band: spectrumBand } : sourceKind, target, amount, base_value: 0, smoothing: 0.3 })}
          className="flex-1 py-1.5 bg-stagespace-modulation hover:brightness-110 text-gray-950 text-xs rounded font-medium">
          Add
        </button>
        <IconButton onClick={onCancel}>
          <X size={11} />
        </IconButton>
      </div>
    </div>
  );
}

/// Liste éditable des audio mods du `current` (write-through vers le slot
/// édité + update_animation_state si live). Partagée Inspector / PerformView.
export function AudioModList() {
  const current = useMoveEditorStore((s) => s.current);
  const updateCurrent = useMoveEditorStore((s) => s.updateCurrent);
  const addAudioMod = useMoveEditorStore((s) => s.addAudioMod);
  const removeAudioMod = useMoveEditorStore((s) => s.removeAudioMod);
  const audioListening = useGraphStore((s) => s.audioListening);
  const audioState = useGraphStore((s) => s.audioState);
  const startAudioCapture = useGraphStore((s) => s.startAudioCapture);
  const [showAdd, setShowAdd] = React.useState(false);
  const [starting, setStarting] = React.useState(false);

  // « disabled is a dead end, make it a door » — le prérequis de capture
  // est signifié LÀ où les mods vivent, avec l'action qui le lève. Sans
  // ça le mod est inerte en silence (étude UX roadtrip 2026-12).
  const startInline = async () => {
    setStarting(true);
    try {
      await startAudioCapture();
    } catch (e) {
      toast.error(`Audio capture failed: ${e}`);
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="space-y-1.5">
      {!audioListening && current.audio_mods.length > 0 && (
        <div className="flex items-center gap-2 bg-stagespace-warning/10 border border-stagespace-warning/40 rounded px-2 py-1.5">
          <span className="flex-1 text-stagespace-warning text-xs">
            Audio input inactive — mods are frozen
          </span>
          <button
            onClick={() => void startInline()}
            disabled={starting}
            className="px-2 py-0.5 bg-stagespace-warning text-gray-950 text-xs rounded font-bold disabled:opacity-50"
          >
            {starting ? '…' : 'Start'}
          </button>
        </div>
      )}
      {current.audio_mods.length === 0 && !showAdd && (
        <div className="text-gray-400 text-xs py-1">
          No audio mod. Click « + Add » to create an audio mapping.
        </div>
      )}
      {current.audio_mods.map((mod, i) => (
        <div key={i} className="bg-gray-800/60 rounded p-2 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-stagespace-modulation text-xs font-mono">
              {audioSourceLabel(mod.source)} → {audioTargetLabel(mod.target)}
            </span>
            <span className="flex items-center gap-1.5">
              {audioListening && liveSourceDisplay(mod.source, audioState) && (
                <span className="text-stagespace-accent text-[10px] font-mono" title="Live source value">
                  {liveSourceDisplay(mod.source, audioState)}
                </span>
              )}
              <button onClick={() => removeAudioMod(i)} className="text-stagespace-danger text-xs"><X size={11} /></button>
            </span>
          </div>
          <Slider label={`Intensity${ROTATION_TARGETS.has(mod.target) ? ' (deg)' : ''}`}
            value={mod.amount} min={0} {...amountRange(mod.target)}
            onChange={(v) => {
              const mods = [...current.audio_mods];
              mods[i] = { ...mod, amount: v };
              updateCurrent({ audio_mods: mods });
            }} tone="modulation" />
          <Slider label="Smoothing" value={mod.smoothing} min={0} max={0.95} step={0.05}
            onChange={(v) => {
              const mods = [...current.audio_mods];
              mods[i] = { ...mod, smoothing: v };
              updateCurrent({ audio_mods: mods });
            }} tone="modulation" />
        </div>
      ))}
      {showAdd ? (
        <AudioModAdder onAdd={(mod) => { addAudioMod(mod); setShowAdd(false); }} onCancel={() => setShowAdd(false)} />
      ) : (
        <button onClick={() => setShowAdd(true)}
          className="w-full py-1.5 bg-stagespace-modulation/15 hover:bg-stagespace-modulation/25 text-stagespace-modulation text-xs rounded font-medium">
          + Add audio mod
        </button>
      )}
    </div>
  );
}
