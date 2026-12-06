/// Auto-venue adaptation (A-VENUE) — sémantique boîte englobante,
/// décision owner. Le principe : la composition vit dans l'espace
/// canonique, proportionné à la salle d'origine ; arriver dans une
/// autre salle ne doit pas demander de recomposer — le mapping
/// scale/offset/yaw existant se CALCULE depuis les deux géométries.
///
/// Modèle :
/// - la **référence** = la boîte pour laquelle le show a été composé
///   (voyage avec le show — un show de tournée sait d'où il vient)
/// - la **cible** = la boîte physique de la salle courante (propriété
///   de la machine, pas du show)
/// - scale[i] = cible[i] / référence[i], par axe indépendamment —
///   c'est le choix boîte englobante : les positions remplissent la
///   salle proportionnellement. Conséquence assumée et documentée :
///   un cercle devient ellipse dans une salle non-proportionnelle —
///   c'est exactement ce que « remplir la salle » veut dire.
///
/// Ce qui reste manuel, par nature :
/// - **offset** : dépend de l'origine du repère renderer (centrée ou
///   non) — aucune géométrie de boîte ne peut le deviner
/// - **yaw** : l'orientation façade/renderer est un fait physique de
///   l'installation, pas un ratio de dimensions
///
/// Renderer-agnostique (décision owner — Holophonix n'est pas la seule
/// cible) : la boîte est en mètres physiques, la conversion vers les
/// unités du renderer reste dans le mapping résultant.

export interface VenueBox {
  /// Largeur x en mètres (axe scène, gauche-droite).
  width: number;
  /// Profondeur y en mètres (front → back).
  depth: number;
  /// Hauteur z en mètres.
  height: number;
}

/// Boîte canonique par défaut — studio de composition typique. Le
/// défaut référence == défaut cible → scale identité, aucune surprise
/// à l'adoption : l'adaptation ne fait quelque chose que lorsqu'on
/// déclare une vraie géométrie.
export const DEFAULT_VENUE_BOX: VenueBox = { width: 10, depth: 10, height: 6 };

/// Dérive le scale par axe — pur, testé. Garde-fous :
/// - dimension de référence ≤ 0 ou non finie → scale 1 sur l'axe
///   (jamais de division par zéro, jamais de miroir accidentel)
/// - dimension cible ≤ 0 → scale 1 aussi (une dimension nulle
///   aplatirait tout le show sur un plan — silence spatial)
export function deriveVenueScale(reference: VenueBox, target: VenueBox): [number, number, number] {
  const axis = (ref: number, tgt: number): number => {
    if (!Number.isFinite(ref) || ref <= 0) return 1;
    if (!Number.isFinite(tgt) || tgt <= 0) return 1;
    return tgt / ref;
  };
  return [
    axis(reference.width, target.width),
    axis(reference.depth, target.depth),
    axis(reference.height, target.height),
  ];
}

/// Formatte le scale dérivé en string "x,y,z" — le format wire existant
/// de setVenueConfig. Deux décimales : en dessous du centième le ratio
/// est imperceptible, au-delà c'est de la vanité numérique.
export function formatScale(scale: [number, number, number]): string {
  return scale.map((v) => (Math.round(v * 100) / 100).toString()).join(',');
}
