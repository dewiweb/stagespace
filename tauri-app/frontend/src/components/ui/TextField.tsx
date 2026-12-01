import React from 'react';

/// TextField — input texte calqué sur Blender : boîte plate sombre,
/// sans chrome visible au repos ; hover légèrement éclairci, focus =
/// liseré accent. Non contrôlé — commit au blur/Enter, Esc annule et
/// restaure (pas de re-render par frappe en live). `null` affiche le
/// placeholder ; une saisie vide commit `null` si nullable.
interface TextFieldProps {
  value: string | null;
  onCommit: (v: string | null) => void;
  placeholder?: string;
  nullable?: boolean;
  disabled?: boolean;
  mono?: boolean;
  align?: 'left' | 'right' | 'center';
  'aria-label'?: string;
}

export const TextField: React.FC<TextFieldProps> = ({
  value,
  onCommit,
  placeholder,
  nullable = false,
  disabled = false,
  mono = false,
  align = 'left',
  'aria-label': ariaLabel,
}) => {
  const commit = (raw: string) => {
    const t = raw.trim();
    if (t === '') {
      if (nullable) onCommit(null);
      else if ((value ?? '') !== '') onCommit(null); // vide = efface si nullable, sinon ignore
      return;
    }
    if (t !== (value ?? '')) onCommit(t);
  };
  return (
    <input
      defaultValue={value ?? ''}
      key={value ?? '<null>'} // reset le champ si la valeur externe change
      placeholder={placeholder}
      disabled={disabled}
      aria-label={ariaLabel}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          (e.target as HTMLInputElement).value = value ?? '';
          (e.target as HTMLInputElement).blur();
        }
      }}
      className={`w-full h-5 px-1.5 rounded bg-gray-800/80 border border-transparent text-xs text-gray-100
        ${mono ? 'font-mono' : ''}
        ${align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : ''}
        placeholder:text-gray-600
        hover:bg-gray-700/80 hover:border-gray-600/60
        focus:outline-none focus:bg-gray-900 focus:border-stagespace-accent/70
        disabled:opacity-40`}
    />
  );
};

export default TextField;
