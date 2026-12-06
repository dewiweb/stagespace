/// Math des courbes du score — miroir de `sample_curve` (commands/score/) :
/// mêmes règles de clamp et d'interpolation pour que le ghost editor
/// et le backend évaluent la même chose.
import type { ScoreKeyframe } from '../store/useScoreStore';

/// Échantillonne une courbe à `t` — clamp avant/après les bornes,
/// `None`/undefined = courbe vide.
export function sampleKfs(kfs: ScoreKeyframe[] | undefined, t: number): number | undefined {
  if (!kfs || kfs.length === 0) return undefined;
  if (kfs.length === 1) return kfs[0].v;
  if (t <= kfs[0].t) return kfs[0].v;
  const last = kfs[kfs.length - 1];
  if (t >= last.t) return last.v;
  // partition_point : premier index avec k.t > t → segment [i-1, i).
  let lo = 0, hi = kfs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (kfs[mid].t <= t) lo = mid + 1; else hi = mid;
  }
  const i = lo;
  const a = kfs[i - 1], b = kfs[i];
  const f = (t - a.t) / (b.t - a.t);
  switch (a.interp ?? 'linear') {
    case 'step': return a.v;
    case 'smooth': {
      const s = f * f * (3 - 2 * f);
      return a.v + (b.v - a.v) * s;
    }
    case 'bezier': {
      // Miroir exact de cubic_bezier_eval (commands/score/curves.rs) —
      // bissection 40 itérations, clamps identiques : le ghost editor et
      // le backend évaluent la même chose au bit près.
      if (!a.tout || !b.tin) return a.v + (b.v - a.v) * f;
      const span = b.t - a.t;
      const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
      const p0x = a.t, p0y = a.v;
      const p1x = a.t + clamp(a.tout[0], 0, span), p1y = a.v + a.tout[1];
      const p2x = b.t + clamp(b.tin[0], -span, 0), p2y = b.v + b.tin[1];
      const p3x = b.t, p3y = b.v;
      const cubic = (c0: number, c1: number, c2: number, c3: number, u: number) => {
        const w = 1 - u;
        return w * w * w * c0 + 3 * w * w * u * c1 + 3 * w * u * u * c2 + u * u * u * c3;
      };
      let lo = 0, hi = 1;
      for (let it = 0; it < 40; it++) {
        const midU = (lo + hi) / 2;
        if (cubic(p0x, p1x, p2x, p3x, midU) < t) lo = midU; else hi = midU;
      }
      return cubic(p0y, p1y, p2y, p3y, (lo + hi) / 2);
    }
    default: return a.v + (b.v - a.v) * f;
  }
}

/// Points SVG d'une courbe échantillonnée — `x(t)`, `y(v)` fournis
/// par l'appelant (mapping de l'éditeur). `n` échantillons + les
/// keyframes exacts pour que step/smooth rendosnet juste.
export function curvePolyline(
  kfs: ScoreKeyframe[],
  endMs: number,
  n: number,
  x: (t: number) => number,
  y: (v: number) => number,
): string {
  if (kfs.length === 0) return '';
  const ts = new Set<number>();
  for (let i = 0; i <= n; i++) ts.add(Math.round((endMs * i) / n));
  for (const k of kfs) ts.add(k.t);
  const sorted = [...ts].sort((a, b) => a - b);
  return sorted
    .map((t) => `${x(t)},${y(sampleKfs(kfs, t) ?? 0)}`)
    .join(' ');
}
