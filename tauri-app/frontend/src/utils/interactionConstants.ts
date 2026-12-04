/**
 * Constantes d'interaction du viewer — VI4a. Deux mesures du même geste
 * humain ne doivent pas diverger par accident : chaque seuil vit ici, nommé
 * et justifié, plutôt qu'en magic number dispersé.
 *
 * Distinctions assumées (valeurs différentes mais légitimes) :
 * - les objets sont des cibles grosses et éparses → proximité large ;
 * - les CPs du draw sont petits et denses → proximité étroite (sinon le
 *   picking capture le mauvais voisin).
 */

/** Proximité écran de sélection d'un objet (clic / hover). */
export const OBJ_PROXIMITY_PX = 40;

/** Proximité écran de sélection d'un control point du draw. */
export const CP_HIT_PX = 24;

/**
 * Dead-zone click-vs-drag : en dessous de ce déplacement le pointeur est un
 * clic, au-delà c'est un drag. Un seul seuil pour tous les gestes (pan
 * caméra, marquee, drag d'objet) — le tap droit du menu contextuel et le
 * drag du compas en dépendent aussi.
 */
export const DRAG_THRESHOLD_PX = 6;
