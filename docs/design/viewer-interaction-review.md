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

---

# LA REVUE — matrice construite (2026-12-03)

Inventaire exhaustif de la grammaire existante, lu dans le code —
`useSceneGestures.ts`, `useManipulateMode.ts`, `useInteractionModes.ts`,
`useManipulateHandle.ts`, `useRenderLoop.ts`, `ViewerToolPalette.tsx`,
`Radar2D.tsx`.

## 1. La grammaire actuelle par mode

### Select (neutre — aucun mode actif)

| Geste | Effet |
|---|---|
| tap gauche | sélection unitaire — objet le plus proche (fallback 40px), sinon zone sous le clic ; les deux s'excluent mutuellement |
| drag gauche | **orbite caméra** (OrbitControls actif) |
| Ctrl+clic | release instantané de la position manuelle |
| tap droit | menu contextuel objet (Release/Park/Copy/Paste) ou zone (Edit/Enable/Remove) |
| drag droit | pan caméra (OrbitControls) |
| drag middle | zoom/dolly (OrbitControls) |
| molette | zoom caméra |
| drag à vide | orbite caméra — **pas de marquee dans ce mode** |

### Manipulate

| Geste | Effet |
|---|---|
| drag objet | déplace l'objet (multi-drag si membre de la sélection) — écrit les positions manuelles, **émet même sans move en jeu** (P1.1) |
| drag zone | déplace le centre de la zone (plan face caméra) |
| drag handle | déplace le centroïde de la trajectoire — **gate `count > 0` sur positions live : INERTE quand rien ne joue** |
| Shift+drag handle | rotation yaw du move |
| Shift+clic objet | toggle multi-sélection |
| Ctrl+clic objet | release position manuelle |
| drag à vide | **marquee** — capture objets uniquement (zones hors-scope) |
| tap à vide | désélection complète (objets + zones) |
| molette sur handle | scale de la trajectoire |
| molette sur zone | resize de la zone |
| molette ailleurs | zoom caméra |
| middle-drag ou Alt+drag | orbite caméra (OrbitControls désactivés dans ce mode) |
| tap droit | menu contextuel (transverse, tous modes) |

### Assign

Clic objet = toggle la track dans le slot en édition. Retiré des fenêtres
détachées. Tout le reste est transverse.

### Draw

Le studio spline possède le canvas entièrement (sous-palette propre :
freehand/place/edit). Hors scope de cette matrice — grammaire interne
documentée dans DrawToolbar.

### Radar 2D (surface Jeu) — pas de modes du tout

| Geste | Effet |
|---|---|
| tap sur objet | sélection |
| fling sur objet | **throw** — vélocité balistique depuis le trail du drag |
| drag à vide | **rien** — case libre |
| marquee | **inexistant** |

## 2. La matrice objets × opérations — état actuel

Légende : ✅ cohérent · ⚠️ partiel/incohérent · ❌ absent · — sans objet

| Objet | Opération | Manipulate | Select | État |
|---|---|---|---|---|
| **objet** | sélection unitaire | clic (avec multi) | tap | ✅ |
| objet | multi-sélection | Shift+clic, marquee | — | ⚠️ deux gestes disjoints, marquee seulement en manipulate |
| objet | déplacement | drag → positions manuelles | — | ✅ (émet même idle — P1.1) |
| objet | release | Ctrl+clic / menu droit | idem | ✅ transverse |
| objet | throw | — | — | ❌ 3D (existe au radar — fling) |
| **zone** | sélection | tap / incluse au drag | tap | ⚠️ unitaire seulement — pas de multi-select de zones |
| zone | déplacement | drag centre | — | ✅ |
| zone | resize | molette sur surface | — | ✅ mais invisible dans la palette (découverte hasardeuse) |
| zone | multi-opérations | — | — | ❌ aucune (move/resize/delete groupés impossibles) |
| **trajectoire** | visibilité | toggle Traj — union playing ∪ editing | idem | ✅ depuis 2c/41db55d |
| trajectoire | déplacement (handle) | drag — **inerte si stoppée** | — | ⚠️ **l'incohérence déclencheuse** |
| trajectoire | rotation | Shift+drag handle | — | ⚠️ même gate que le drag |
| trajectoire | scale | molette sur handle | — | ⚠️ écrit les macros — mais lesquelles quand le slot est stoppé ? |
| **handle** | position affichée | centroïde des positions **live** | — | ⚠️ gelé/stale quand rien ne joue — jamais repositionné |
| **caméra** | orbite | middle/Alt+drag | drag gauche | ⚠️ deux gestes différents selon le mode pour la même action |
| caméra | zoom | molette hors cibles | molette | ✅ |
| caméra | pan | — | drag droit | ⚠️ absent en manipulate |

## 3. La dimension contexte — le vrai trou du design

Le design actuel ne connaît pas le contexte **playing / stoppé-édité /
idle**. Trois faits qui dessinent la cible :

1. **Les objets sont déjà contexte-agnostiques** — une position manuelle
   émet même sans move en jeu (P1.1) : l'opérateur peut arranger la
   scène idle, c'est cohérent partout.
2. **La trajectoire stoppée est visible** (2c) mais son handle regarde
   les positions live — visibilité et manipulabilité décorrélées.
   Pire : le handle reste **gelé à sa dernière position live** (le
   render loop ne le repositionne jamais quand `pos.length === 0`) —
   il affiche une position qui n'a plus de sens.
3. **Les macros écrites par le handle** (offset/scale/yaw) vont au slot
   en édition via `animStore.updateCurrent` — le chemin d'écriture est
   déjà contexte-agnostique ! Seule la LECTURE du centroïde ne l'est pas.

**Le correctif structural est donc petit** : le centroïde et la ligne
doivent suivre la même union que la visibilité (positions live si le
move joue, samples offline du graphe édité sinon) — la manipulation
devient cohérente sans toucher au chemin d'écriture.

## 4. Réponses proposées aux 7 questions

**Q1 — Handle stoppé.** ✅ Implémenter la proposition du brief :
centroïde depuis les samples offline (ils existent déjà pour le tracé
2c — même source, pas de double calcul), drag écrit les macros du slot
en édition (déjà le cas), la trajectoire offline se redessine en direct.
La boucle paramétrage-sans-jouer est complète. Priorité haute — c'est
l'incohérence déclencheuse.

**Q2 — Drag d'objets idle.** ✅ Déjà cohérent (P1.1) — reste à
documenter : la sémantique est « arranger la scène » — les positions
manuelles sont visibles au radar et au viewer même sans move. Pas de
travail sauf la matrice elle-même.

**Q3 — Zones multi-sélectionnables.** Proposition : **non, pas de
multi-select de zones** — le besoin n'existe pas (on ne déplace/
resize pas des zones par groupe ; leur nombre est petit, unitaire
suffit). MAIS le marquee devrait les *signaler* : une zone dont le
centre est capturé devient la sélection unitaire si aucun objet n'est
capturé. Coût quasi nul, supprime la surprise « le marquee ignore les
zones ».

**Q4 — Radar 2D marquee.** ✅ Le drag-à-vide y est **libre** (le throw
exige de saisir un objet) — le marquee a une case naturelle sans
conflit de geste. Le throw reste implicite (fling sur objet) — pas de
palette au radar, surface Jeu = gestes directs.

**Q5 — Right-drag.** Proposition : **pan caméra** — c'est la convention
OrbitControls (déjà active en mode Select), ça comble le pan absent en
manipulate, et le tap-droite reste au menu contextuel (seuil 6px/500ms
existant les distingue déjà).

**Q6 — Handle vs fallback proximité.** ✅ Le fallback 40px devrait
couvrir le handle en manipulate — cible petite et précieuse, le rater
de 10px ne devrait pas armer le marquee. Ordre de résolution au down :
handle exact → handle proximité → objet exact → objet proximité → zone
→ marquee.

**Q7 — Slot édité qui joue.** Proposition : **l'édition domine** — le
handle pilote les macros du slot édité dans les deux cas ; quand le
move joue, ces macros sont aussi celles du live (le playing suit
l'édition, write-through existant). Une seule source de vérité : le
graphe édité. Le centroïde lu sur les positions live reste correct —
elles reflètent déjà les macros éditées.

## 5. Doctrine cible — « visibilité = manipulabilité »

1. Tout ce qui est **visible** a une sémantique de manipulation définie
   — soit manipulable, soit explicitement non-manipulable (et pourquoi).
2. Le **contexte** (playing/stoppé/idle) ne change pas les gestes,
   seulement la source de données — l'union playing ∪ editing est le
   modèle unique, pour la visibilité ET la manipulation.
3. **Un geste = une action** quelle que soit la cible : la molette
   scale/resize selon la cible survolée (déjà le modèle), le drag
   déplace selon la cible saisie.
4. La caméra doit rester **manœuvrable dans tous les modes** — orbite,
   pan, zoom accessibles partout, sans quitter le mode.
5. Ce qui est impossible est **dit** (grisé + pourquoi) — jamais
   silencieusement inerte. Le handle gelé quand rien ne joue est le
   contre-exemple fondateur.
