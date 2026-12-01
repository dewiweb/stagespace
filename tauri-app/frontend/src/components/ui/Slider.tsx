import React from 'react';
import { NumField } from './NumField';

/// Slider partagé — réimplémenté sur NumField (design-system Blender) :
/// le champ unifié scrubbable remplace le range HTML + boîte de valeur.
/// L'API historique est préservée — toutes les surfaces consommatrices
/// (Inspector, macros, MovesTable, MacroControls, DrawToolbar, zones,
/// transforms) héritent du design Blender sans migration individuelle.
///
/// layout:
///  - 'row'    : label à gauche (w-16), champ pleine largeur — panels
///  - 'stack'  : label sur une ligne, champ dessous — MacroControls
///  - 'bare'   : champ seul — overlays compacts (draw Z, TrackGrid depth)
interface SliderProps {
  label?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  /// Suffixe affiché après la valeur ("°", "%", "s", "x")
  unit?: string;
  /// Teinte fonctionnelle — accent chrome par défaut, modulation pour
  /// les paramètres pilotés par un signal.
  tone?: 'accent' | 'modulation';
  layout?: 'row' | 'stack' | 'bare';
  /// Affiche la valeur en vert quand le contrôle agit sur un move live
  live?: boolean;
  /// Déprécié — le champ est TOUJOURS éditable au clic (design Blender).
  /// Conservé pour compatibilité d'API le temps de la migration.
  editable?: boolean;
  disabled?: boolean;
  /// Nombre de décimales forcé (sinon déduit du step)
  decimals?: number;
  className?: string;
}

export const Slider: React.FC<SliderProps> = ({
  label,
  value,
  min,
  max,
  step,
  onChange,
  unit,
  tone = 'accent',
  layout = 'row',
  live = false,
  editable: _editable,
  disabled = false,
  decimals,
  className = '',
}) => {
  // Mapping des teintes historiques vers les tons du champ — `live`
  // prime sur la teinte fonctionnelle (contrôle agissant sur du live).
  const fieldTone = live ? 'live' : tone === 'modulation' ? 'modulation' : 'default';
  const field = (
    <NumField
      value={value}
      onChange={(v) => v !== null && onChange(v)}
      min={min}
      max={max}
      step={step}
      unit={unit}
      decimals={decimals}
      disabled={disabled}
      tone={fieldTone}
      aria-label={label ?? 'slider'}
    />
  );

  if (layout === 'bare') return <div className={className}>{field}</div>;

  if (layout === 'stack') {
    return (
      <div className={`space-y-1 ${className}`}>
        {label !== undefined && (
          <span className="text-gray-400 text-xs truncate block" title={label}>{label}</span>
        )}
        {field}
      </div>
    );
  }

  return (
    <div className={`flex items-center gap-2 ${className}`}>
      {label !== undefined && (
        <span className="text-gray-400 text-xs w-16 flex-shrink-0 truncate" title={label}>
          {label}
        </span>
      )}
      <div className="flex-1 min-w-0">{field}</div>
    </div>
  );
};

export default Slider;
