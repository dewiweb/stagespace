import React from 'react';

/// NumField — champ numérique scrubbable calqué sur le design de Blender.
///
/// Un seul widget unifié (pas de track séparé + boîte de valeur) : le
/// champ EST le contrôle.
///  - **drag horizontal** n'importe où sur le champ = scrub la valeur
///    (1 px = 1 step ; Shift = ×0.1 fin ; Ctrl = snapping 10×step)
///  - **w-full systématique** — chez Blender un champ remplit toujours sa
///    cellule de layout ; le conteneur dimensionne, jamais le champ
///  - **clic sans drag** = mode édition — saisie libre, Enter/blur commit,
///    Esc annule
///  - **◂ ▸** aux bords au survol — clic = ±step
///  - **fill proportionnel** quand min+max définis — la position dans la
///    plage se lit sous le texte, sans track séparé
///  - flèches clavier ↑/→ = +step, ↓/← = −step quand le champ a le focus
///
/// Nullable : `null` s'affiche « — » (off) ; scrub ou flèche part de 0 ;
/// saisie vide en édition = null. Valeur clampée à min toujours, à max
/// si défini.
interface NumFieldProps {
  value: number | null;
  onChange: (v: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  decimals?: number;
  nullable?: boolean;
  disabled?: boolean;
  /// Teinte de la valeur — hérite la sémantique live/conduite des surfaces.
  tone?: 'default' | 'conduite' | 'live' | 'modulation';
  /// Slider muet — la valeur n'est pas affichée au repos (le fill
  /// proportionnel porte l'information, ex. zoom de timeline à la NLE) ;
  /// l'édition au clic la montre toujours.
  hideValue?: boolean;
  'aria-label'?: string;
}

export const NumField: React.FC<NumFieldProps> = ({
  value,
  onChange,
  min,
  max,
  step = 0.1,
  unit,
  decimals,
  nullable = false,
  disabled = false,
  hideValue = false,
  tone = 'default',
  'aria-label': ariaLabel,
}) => {
  const dec = decimals ?? (step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0);
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  const [hover, setHover] = React.useState(false);
  const drag = React.useRef<{ startX: number; startVal: number; moved: boolean } | null>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);

  const clamp = (v: number) => {
    let r = min !== undefined ? Math.max(min, v) : v;
    if (max !== undefined) r = Math.min(max, r);
    return r;
  };
  const snap = (v: number) => Math.round(v / step) * step;

  const display = value === null ? '—' : `${value.toFixed(dec)}${unit ?? ''}`;
  const fillPct =
    value !== null && min !== undefined && max !== undefined && max > min
      ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100))
      : null;

  const commitDraft = () => {
    const t = draft.trim();
    if (t === '' && nullable) {
      onChange(null);
    } else {
      const v = parseFloat(t);
      // Soft-bound Blender : la borne max contraint le SCRUB, pas la
      // saisie — un plafond arbitraire ne doit pas interdire une valeur
      // légitime tapée explicitement (ex. duration sans plafond réel).
      if (Number.isFinite(v)) onChange(min !== undefined ? Math.max(min, v) : v);
    }
    setEditing(false);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (disabled || editing) return;
    // Ne pas démarrer un scrub depuis les flèches — elles ont leur action.
    if ((e.target as HTMLElement).dataset.stepper) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { startX: e.clientX, startVal: value ?? 0, moved: false };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    if (Math.abs(dx) > 3) d.moved = true;
    if (!d.moved) return;
    const scale = e.shiftKey ? 0.1 : 1;
    let v = d.startVal + dx * step * scale;
    if (e.ctrlKey || e.metaKey) v = Math.round(v / (step * 10)) * step * 10;
    else v = snap(v);
    onChange(clamp(v));
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved && !disabled) {
      // Clic simple → édition. La saisie démarre de la valeur courante.
      setDraft(value === null ? '' : value.toFixed(dec));
      setEditing(true);
      e.preventDefault();
    }
  };

  const stepBy = (dir: 1 | -1) => {
    if (disabled) return;
    onChange(clamp(snap((value ?? 0) + dir * step)));
  };

  // Molette — comportement Blender : scroll au survol du champ = ±step
  // (Shift = fin ×0.1, Ctrl = grossier ×10). preventDefault exige un
  // listener NATIF non-passif — React attache wheel en passif à la
  // racine, et sans le blocage la page derrière scrollerait en même
  // temps que la valeur change.
  React.useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (disabled) return;
      e.preventDefault();
      e.stopPropagation();
      const scale = e.shiftKey ? 0.1 : e.ctrlKey || e.metaKey ? 10 : 1;
      const dir = e.deltaY < 0 ? 1 : -1;
      // Le snap suit la granularité du modifieur — snappé au step brut,
      // l'incrément fin ×0.1 serait annulé par l'arrondi à la grille
      // grossière (1.01 → 1.0), tuant le contrôle fin.
      const effStep = step * scale;
      const v = (value ?? 0) + dir * effStep;
      onChange(clamp(Math.round(v / effStep) * effStep));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  const toneCls =
    tone === 'conduite' ? 'text-stagespace-conduite'
    : tone === 'live' ? 'text-stagespace-live'
    : tone === 'modulation' ? 'text-stagespace-modulation'
    : 'text-gray-100';

  return (
    <div
      ref={rootRef}
      role="spinbutton"
      aria-label={ariaLabel}
      aria-valuenow={value ?? undefined}
      tabIndex={disabled ? -1 : 0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onKeyDown={(e) => {
        if (editing) return;
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); stepBy(1); }
        if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); stepBy(-1); }
        if (e.key === 'Enter' && !disabled) {
          setDraft(value === null ? '' : value.toFixed(dec));
          setEditing(true);
        }
      }}
      className={`nodrag relative flex items-center h-5 w-full min-w-0 rounded select-none overflow-hidden
        bg-gray-800/80 border border-transparent
        ${disabled ? 'opacity-40' : 'cursor-ew-resize hover:bg-gray-700/80 hover:border-gray-600/60'}
        focus:outline-none focus:border-stagespace-accent/70
        ${editing ? '!cursor-text border-stagespace-accent/70 bg-gray-900' : ''}`}
    >
      {/* Fill proportionnel — la position dans la plage se lit sous le
          texte, calqué sur les champs bornés de Blender. */}
      {fillPct !== null && !editing && (
        <div
          className="absolute inset-y-0 left-0 bg-stagespace-accent/15 pointer-events-none"
          style={{ width: `${fillPct}%` }}
        />
      )}
      {/* Steppers ◂ ▸ — visibles au survol, hors mode édition */}
      {!editing && !disabled && hover && (
        <button
          data-stepper
          tabIndex={-1}
          onClick={(e) => { e.stopPropagation(); stepBy(-1); }}
          className="relative z-10 px-1 text-gray-500 hover:text-white text-[9px] flex-shrink-0"
          aria-label="decrement"
        >
          ◂
        </button>
      )}
      {editing ? (
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitDraft();
            if (e.key === 'Escape') setEditing(false);
            e.stopPropagation();
          }}
          onFocus={(e) => e.target.select()}
          className="relative z-10 flex-1 min-w-0 bg-transparent text-center text-xs font-mono text-white focus:outline-none px-1"
          aria-label={ariaLabel}
        />
      ) : hideValue ? (
        <span className="relative z-10 flex-1 px-1" aria-hidden="true" />
      ) : (
        <span className={`relative z-10 flex-1 text-center text-xs font-mono truncate px-1 ${toneCls} ${value === null ? 'text-gray-600' : ''}`}>
          {display}
        </span>
      )}
      {!editing && !disabled && hover && (
        <button
          data-stepper
          tabIndex={-1}
          onClick={(e) => { e.stopPropagation(); stepBy(1); }}
          className="relative z-10 px-1 text-gray-500 hover:text-white text-[9px] flex-shrink-0"
          aria-label="increment"
        >
          ▸
        </button>
      )}
    </div>
  );
};

export default NumField;
