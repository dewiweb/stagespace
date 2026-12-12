/// UX-002 — sélection au lasso (marquee) du score, géométrie pure.
///
/// Règles métier (standard DAW) :
///  - le rectangle porte DEUX dimensions : fenêtre temps × lanes couvertes
///  - un clip « span » (durationMs > 0) est inclus si sa fenêtre touche la
///    fenêtre x (contact par les bords inclus — le lasso qui frôle sélectionne)
///  - un clip instantané est inclus si son startMs tombe DANS la fenêtre x
///  - la visibilité lane suit la vérité de RENDU : clipLaneIds (lanes
///    globales) ∪ lanes objets des pistes effectives ; un cue/pose sans
///    trackIds couvre TOUTES les pistes — il est visible partout.
import { clipLaneIds, laneIdOf, type ScoreClipDoc } from '../../store/useScoreStore';
import { effectiveTrackIds } from '../../utils/scoreResolve';

/// Lanes sur lesquelles le clip est visuellement rendu — la sélection au
/// lasso doit épouser ce que l'opérateur VOIT, pas une vérité abstraite.
export function visualLaneIdsOf(c: ScoreClipDoc, allObjLaneIds: string[]): Set<string> {
  const eff = effectiveTrackIds(c);
  const lanes = new Set(clipLaneIds(c, eff));
  const coversAll = eff.length === 0 && (c.ref.type === 'cue' || c.ref.type === 'pose');
  if (coversAll) {
    for (const id of allObjLaneIds) lanes.add(id);
  } else {
    for (const t of eff) lanes.add(laneIdOf(t));
  }
  return lanes;
}

/// ids des clips intersectant le rectangle [xRange ms] × [yLaneIds].
/// `xRange` peut être inversé (drag droite→gauche) — normalisé ici.
/// L'ordre du document est préservé (sélection stable pour moveClipsBy).
export function marqueeClipIds(
  clips: ScoreClipDoc[],
  xRange: [number, number],
  yLaneIds: Set<string>,
  allObjLaneIds: string[],
): string[] {
  const xa = Math.min(xRange[0], xRange[1]);
  const xb = Math.max(xRange[0], xRange[1]);
  const hit: string[] = [];
  for (const c of clips) {
    const dur = c.durationMs ?? 0;
    const end = c.startMs + dur;
    // span : intersection de fenêtres (bords inclus) ; instant : point dans la fenêtre.
    const xHit = dur > 0 ? c.startMs <= xb && end >= xa : c.startMs >= xa && c.startMs <= xb;
    if (!xHit) continue;
    const lanes = visualLaneIdsOf(c, allObjLaneIds);
    let yHit = false;
    for (const id of yLaneIds) {
      if (lanes.has(id)) { yHit = true; break; }
    }
    if (yHit) hit.push(c.id);
  }
  return hit;
}
