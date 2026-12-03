# Viewer — revue du workflow interactions (chantier à faire)

Brief pour la prochaine session. Décision owner 2026-06-08 : « il va
falloir revoir tout le workflow des modes, des contextes et des types
d'objets, des opérations dans le viewer ».

## L'événement déclencheur

Après 2c (trajectoire visible move stoppé), l'utilisateur tente
naturellement de saisir la trajectoire en mode Manipulate — et rien ne
se passe. Cause trouvée : le drag du handle calcule son centroïde
depuis les positions backend **live** (`movementPositions`) — gate
`if (count > 0)` dans `useManipulateMode.ts` (~l.370). Quand rien ne
joue, aucun shift n'est appliqué. Ce gate est ancien mais dormant :
avant 2c la trajectoire stoppée était invisible, personne ne tentait
le geste. **2c a aligné la visibilité sans aligner la manipulabilité.**

Principe que cet épisode révèle : **visibilité et manipulabilité
doivent être cohérentes** — tout ce qui est visible dans le viewer
doit avoir une sémantique de manipulation définie (même si c'est
« non manipulable, et voici pourquoi »).

## La matrice à construire — cœur du chantier

Le design actuel a été accumulé geste par geste, pas construit. La
revue doit produire la matrice complète :

**Modes** (existants) : Select(neutre) / Manipulate / Assign / Draw
**Contextes** : move en jeu / move stoppé-édité / scène idle
**Types d'objets** : objets (tracks) / zones / trajectoires / handle
**Opérations** : sélection (clic, marquee) / déplacement / rotation /
scale / orbite caméra / release / assignation

Pour chaque cellule : comportement actuel, comportement voulu, et si
impossible — pourquoi (affiché à l'utilisateur, doctrine « dire
pourquoi c'est grisé »).

## Questions ouvertes inventoriées

1. **Handle stoppé** — le centroïde devrait venir de la trajectoire
   offline (points samplés existants) ou du centre du graphe ; le shift
   écrirait les macros du slot en édition, visible en direct sur la
   trajectoire offline — la boucle complète du paramétrage-sans-jouer.
2. **Drag d'objets quand rien ne joue** — sémantique ? Les manual
   positions n'ont de sens que pour des objets contrôlés. Affichage
   des positions éditées même idle ?
3. **Zones multi-sélectionnables** — actuellement sélection unitaire
   (`selectedZoneId`) ; le marquee 3D ne les capture pas (hors-scope
   assumé du commit bcca811).
4. **Radar 2D** — marquee pas encore porté ; le drag=throw existant
   devient-il un outil explicite (modèle palette) ?
5. **Right-drag** — partagé entre release-menu (clic) et rien (drag) :
   orbite ou pan possible sur le drag si le seuil clic/drag le permet.
6. **Handle vs marquee sur drag-à-vide** — vérifier que le marquee
   n'arme pas quand le clic visait un objet manqué de peu (fallback
   proximité 40px existe — couvre-t-il le handle ?).
7. **Preview vs editing** — la prévisu d'un slot stoppé est le même
   geste que l'édition (décision) — mais que voit-on/fait-on quand le
   slot édité JOUE en même temps ? La dédup existe côté tracé, pas
   côté manipulation.

## Documents de référence

- `docs/design/trajectory-visibility.md` — modèle arrêté des sources
  de trajectoires (playing ∪ editing, dimming)
- `docs/design/handover-graph-viewer-ux.md` — 2a/2b/2c/2d résolus
- Palette existante : `ViewerToolPalette.tsx` ; grammaire des gestes :
  `useManipulateMode.ts`, `useSceneGestures.ts`, `useInteractionModes.ts`
