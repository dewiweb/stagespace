/// Navigation clavier des menus — partagée entre MenuBar (MEN-01) et
/// ContextMenu (MEN-09) : mêmes conventions desktop partout.

/// Prochaine entrée activable dans une liste — wrap-around, saute les
/// separators et les disabled. Retourne null si rien n'est activable.
export function nextEnabledIndex<T extends { separator?: boolean; disabled?: boolean }>(
  entries: readonly T[],
  from: number,
  dir: 1 | -1,
): number | null {
  const n = entries.length;
  if (n === 0) return null;
  for (let step = 1; step <= n; step++) {
    const i = (((from + dir * step) % n) + n) % n;
    const e = entries[i];
    if (e.separator) continue;
    if (e.disabled) continue;
    return i;
  }
  return null;
}
