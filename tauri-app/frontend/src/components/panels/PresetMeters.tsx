import React from 'react';
import type { ShapePreset } from '../../utils/shapePresets';
import { samplePreset } from './presetSampling';
import { computePerceptualMeters, DEFAULT_THRESHOLDS, type PerceptualMeters } from '../../utils/perceptualMeters';

/// Meters perceptuels par preset (A-PERC) — la lecture composition :
/// ce que le public percevra, pas ce que le moteur calcule. Consomme le
/// même sampling offline que le sparkline (une seule passe backend).
///
/// Affichage compact — trois signaux :
/// - vitesse angulaire médiane au sweet spot, colorée par bande de
///   lisibilité (gris imperceptible / vert lisible / rouge flou)
/// - loom si approche significative (signature émotionnelle — Neuhoff)
/// - vection si le champ co-rotationne (puissant, à doser — Riecke)

export const PresetMeters: React.FC<{ preset: ShapePreset }> = ({ preset }) => {
  const [meters, setMeters] = React.useState<PerceptualMeters | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    samplePreset(preset)
      .then((paths) => {
        if (!cancelled) setMeters(computePerceptualMeters(paths));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [preset]);

  if (!meters) return null;

  const { legibility, looming, vection } = meters;
  const deg = legibility.medianDegPerSec;
  const band =
    deg < DEFAULT_THRESHOLDS.mamaDegPerSec
      ? { label: 'imperceptible', cls: 'text-gray-500' }
      : deg > DEFAULT_THRESHOLDS.blurDegPerSec
        ? { label: 'blur', cls: 'text-stagespace-danger' }
        : { label: 'legible', cls: 'text-stagespace-live' };

  return (
    <div className="flex items-center gap-2 mt-1 text-[9px] font-mono" title={
      `Perceptual meters at the sweet spot — angular speed ${deg.toFixed(1)}°/s ` +
      `(legible ${Math.round(legibility.pctLegible * 100)}%, imperceptible ${Math.round(legibility.pctImperceptible * 100)}%, blur ${Math.round(legibility.pctBlur * 100)}%)` +
      (looming.maxApproachMs >= 0.3 ? ` · loom ${looming.maxApproachMs.toFixed(1)} m/s` : '') +
      (vection.rotationPct > 0.5 ? ` · vection ${Math.round(vection.coherence * 100)}%` : '')
    }>
      <span className={band.cls}>{deg.toFixed(0)}°/s {band.label}</span>
      {looming.maxApproachMs >= 0.3 && (
        <span className="text-stagespace-warning">loom {looming.maxApproachMs.toFixed(1)}m/s</span>
      )}
      {vection.rotationPct > 0.5 && (
        <span className="text-stagespace-modulation">vection</span>
      )}
    </div>
  );
};

export default PresetMeters;
