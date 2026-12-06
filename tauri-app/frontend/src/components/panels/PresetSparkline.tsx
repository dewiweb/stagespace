import React from 'react';
import type { ShapePreset } from '../../utils/shapePresets';
import { samplePreset, type PresetPaths } from './presetSampling';

/// Aperçu de trajectoire (A-TRAJ) — sparkline SVG double projection
/// top (X/Y) + front (X/Z) — une seule proj aplatit les mouvements
/// verticaux (un helix passerait pour un cercle). Le sampling offline
/// est partagé avec les meters (presetSampling — une passe backend).

type Paths = PresetPaths;

/// Projette les paths en polylignes SVG — une échelle GLOBALE partagée
/// entre les deux vues (les proportions relatives restent vraies).
/// Indices coords : x=0, y=1, z=2 (t, x, y, z par point).
function project(paths: Paths, size: number): { top: string[]; front: string[] } {
  let maxR = 0.01;
  for (const path of paths) {
    for (const [, x, y, z] of path.points) {
      maxR = Math.max(maxR, Math.abs(x), Math.abs(y), Math.abs(z));
    }
  }
  const scale = (size / 2 - 2) / maxR;
  const poly = (a: number, b: number): string[] =>
    paths.map((path) =>
      path.points
        .map((pt) => `${(size / 2 + pt[1 + a] * scale).toFixed(1)},${(size / 2 - pt[1 + b] * scale).toFixed(1)}`)
        .join(' '),
    );
  return { top: poly(0, 1), front: poly(0, 2) };
}

export const PresetSparkline: React.FC<{ preset: ShapePreset; size?: number }> = ({ preset, size = 44 }) => {
  const [projs, setProjs] = React.useState<{ top: string[]; front: string[] } | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    samplePreset(preset)
      .then((paths) => {
        if (!cancelled) setProjs(project(paths, size));
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [preset, size]);

  if (failed || !projs) {
    // Placeholder — l'icône du preset, sans bloquer la carte.
    return (
      <div className="flex items-center justify-center text-gray-600" style={{ width: size * 2 + 6, height: size }}>
        {failed ? preset.icon : '…'}
      </div>
    );
  }
  return (
    <div className="flex gap-1" style={{ height: size }}>
      {([projs.top, projs.front] as const).map((polys, i) => (
        <svg key={i} width={size} height={size} className="bg-black/40 rounded">
          {polys.map((points, j) => (
            <polyline
              key={j}
              points={points}
              fill="none"
              stroke={j === 0 ? '#22d3ee' : '#67e8f9'}
              strokeWidth={j === 0 ? 1.4 : 0.8}
              strokeOpacity={j === 0 ? 0.95 : 0.55}
            />
          ))}
        </svg>
      ))}
    </div>
  );
};

export default PresetSparkline;
