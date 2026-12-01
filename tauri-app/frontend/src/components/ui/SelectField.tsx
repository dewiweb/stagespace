/// SelectField — dropdown calqué sur Blender : boîte plate sombre avec
/// chevron discret, pas de chrome natif visible. Le menu ouvert reste
/// le dropdown natif (accessible, clavier complet) — seul le collapsed
/// state porte le design.
interface SelectFieldProps<T extends string> {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
  disabled?: boolean;
  'aria-label'?: string;
}

export function SelectField<T extends string>({
  value,
  options,
  onChange,
  disabled = false,
  'aria-label': ariaLabel,
}: SelectFieldProps<T>) {
  return (
    <div
      className={`relative flex items-center h-5 rounded bg-gray-800/80 border border-transparent
        ${disabled ? 'opacity-40' : 'hover:bg-gray-700/80 hover:border-gray-600/60'}
        focus-within:border-stagespace-accent/70`}
    >
      <select
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.value as T)}
        className="w-full h-full pl-1.5 pr-5 bg-transparent text-xs text-gray-100 appearance-none focus:outline-none cursor-pointer"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} className="bg-gray-800">
            {o.label}
          </option>
        ))}
      </select>
      <span className="absolute right-1.5 pointer-events-none text-gray-500 text-[8px]">▼</span>
    </div>
  );
}

export default SelectField;
