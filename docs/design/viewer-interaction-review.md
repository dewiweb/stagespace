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

---

# PARTIE 2 — Étude systémique UX/UI (2026-12-03)

Décision owner : « c'est toute la logique de l'ensemble qui doit être
étudiée en profondeur pour que les interactions soient intuitives en
terme UX/UI ». Cette partie dépasse la matrice d'audit : elle analyse
le modèle mental, la sélection, les modes, le langage gestuel et le
feedback **comme un système** — puis propose la cible cohérente.

## 1. Le modèle mental du produit

Stagespace est une **console de spatialisation** — pas un éditeur de
graphes avec une vue 3D accessoire. L'opérateur pense :

- **la scène** est un plateau — les sources ont des positions, réelles
  ou potentielles ;
- **les trajectoires sont des objets** — pas des paramètres abstraits
  d'un move : des formes dans l'espace qu'on place, tourne, scale ;
- **les zones sont des régions d'influence** — de la matière scénique,
  au même titre que les sources ;
- **la partition** (cues/score) décide, le **programmer** (ce que je
  touche) domine — la doctrine console déjà actée partout ailleurs.

Conséquence directe : le viewer n'est pas une *visualisation* du
backend, il est **la surface de travail principale** — tout ce qui s'y
voit doit s'y manipuler, et ce qui ne s'y manipule pas doit le dire.
C'est la doctrine « visibilité = manipulabilité » de la partie 1,
maintenant fondée sur le modèle mental.

## 2. Les trois surfaces — trois intentions, pas trois grammmaires

| Surface | Intention | Ce que l'opérateur y fait | Exigence interaction |
|---|---|---|---|
| **Atelier** | composer | paramétrer trajectoires, zones, positions — précision, itération | manipulation complète, multi-sélection, modes riches |
| **Jeu** | opérer | rattraper, positionner, lancer — vitesse, gestes directs, pardon | zéro mode, tout est immédiat, pas de clic de trop |
| **Conduite** | conduire | suivre les cues, surveiller, intervenir ponctuellement | lecture d'abord — manipulation possible mais non première |

**Principe systémique** : les *verbes* sont les mêmes partout (on ne
réapprend pas le produit en changeant de surface), mais la *densité*
diffère — l'atelier expose tout, le jeu n'expose que le direct. Le
radar 2D est la vue jeu par excellence : pas de modes, gestes immédiats
(tap/fling) — et il le reste. Le 3D de l'atelier est le lieu des modes.

## 3. La sélection — la vraie colonne vertébrale

L'audit révèle **quatre concepts de sélection parallèles** :

| Concept | Portée | Rôle actuel |
|---|---|---|
| `selectedObjIndex` | global | tap-select unitaire — pilote l'inspector |
| `manipSelection` | manipulate-mode | multi-sélection — purgée à la sortie du mode |
| `selectedZoneId` | global | sélection zone unitaire — pilote l'inspector |
| `editingSlotId` | global | le move en édition — pilote trajectoires offline, macros, inspector |

**Les incohérences systémiques** :

1. La multi-sélection est **otage du mode manipulate** — pourtant la
   sélection est un concept de *désignation*, pas de manipulation. On
   devrait pouvoir multi-sélectionner en mode neutre (marquee) puis
   agir — la sélection précède l'action, c'est l'ordre console
   (on sélectionne les channels, PUIS on tourne le encodeur).
2. Objet et zone s'excluent mutuellement au tap — mais rien ne dit
   pourquoi une sélection ne pourrait pas être **mixte** (2 objets +
   1 zone), chaque type répondant aux opérations qui le concernent.
   L'inspector à récence sait déjà arbitrer un type à la fois.
3. `editingSlotId` n'est pas une sélection de la scène mais commande
   la moitié des interactions (trajectoire offline, handle, macros) —
   c'est en réalité le **focus d'édition**, un concept orthogonal qui
   mérite d'être nommé et visible comme tel.

**La cible — un modèle de sélection unifié** :

```
Selection = { objects: Set<obj>, zones: Set<zoneId> }
Focus     = editingSlotId (orthogonal, inchangé)
```

- La sélection est **transverse** — elle existe dans tous les modes,
  survit aux changements de mode (elle n'est purgée que par action
  explicite : clic à vide, Esc, ou nouvelle sélection exclusive).
- Tap = sélection exclusive (remplace) — Shift+tap = toggle — marquee
  = ajout/exclusif selon modifier, **dans tous les modes** (sauf draw,
  dont le clic appartient au studio spline).
- L'inspector à récence ne change pas : il affiche le type du dernier
  geste — la sélection mixte n'affecte pas l'inspection unitaire.
- Les opérations de masse (drag, release) s'appliquent à tous les
  membres qui la supportent — une zone dans la sélection suit le drag
  comme les objets (elle a un centre, donc une position).

## 4. Les modes — critique et cible

**Pourquoi les modes existent** — un seul conflit : le drag-gauche.
Caméra (orbite) ou manipulation (objet) ? Le mode tranche en
désactivant OrbitControls. Tout le reste de la complexité des modes
découle de ce unique partage.

**Le coût actuel** : quatre modes × gestes différents = l'orbite n'est
pas au même endroit selon le mode (drag-gauche en neutre, middle/alt
en manipulate) — la caméra, geste le plus fréquent du viewer, est la
moins stable des interactions. Le marquee n'existe qu'en manipulate.
Le clic à vide désélectionne en manipulate mais orbite en neutre.

**Trois candidats** :

**(a) Statu quo** — modes explicites, palette. Le conflit est résolu
par le mode. Coût : les incohérences listées.

**(b) Modeless complet** — la caméra n'est *jamais* sur le drag-gauche
(orbite = middle ou right-drag partout, comme la majorité des DCC 3D) :
le drag-gauche devient universellement disponible pour la manipulation
directe — sur objet = drag, à vide = marquee, partout, tout le temps.
Les modes meurent sauf draw (studio modal par nature) et assign
(geste momentané, pourrait être un modifier). Coût : réapprentissage
pour les habitués de l'orbite-gauche ; risque de drag accidentel
d'objets en live (une source accrochée par erreur en plein spectacle —
mais c'est déjà possible en manipulate, et l'undo n'existe pas pour
les positions).

**(c) Hybride — manipulation directe + garde live** : modeless à
l'atelier (précision, itération), gestes verrouillés en jeu (pas de
drag d'objet au clic-gauche simple — le throw et la position passent
par des gestes engagés : drag confirmé, ou mode manipulate conservé
uniquement sur cette surface).

**Proposition : (c)** — l'intention de la surface décide, conformément
à la section 2. L'atelier devient modeless : les interactions y sont
dense et itératives, le mode manipulate n'y est qu'une friction (on y
vit en permanence — un mode qu'on ne quitte jamais n'est pas un mode,
c'est l'état normal). Le jeu reste en gestes engagés : la scène live
ne se perturbe pas par accident.

**Conséquence immédiate quel que soit le choix** : même si le statu
quo survivait, l'orbite caméra doit être **unifiée** — middle-drag +
molette partout, dans tous les modes, sans exception. C'est non
négociable pour l'intuitivité : la navigation dans l'espace est
infrastructurelle, comme le scroll dans une page.

## 5. Le langage gestuel unifié — les verbes

Six verbes, une sémantique stable quel que soit l'objet :

| Verbe | Geste canonique | objet | zone | trajectoire | caméra |
|---|---|---|---|---|---|
| **désigner** | tap | sélectionne | sélectionne | — (via son move) | — |
| **saisir** | drag | déplace | déplace (centre) | déplace (handle) | orbite/pan |
| **transformer** | molette sur cible | — | resize | scale (handle) | zoom |
| **tourner** | Shift+drag | — | — | yaw (handle) | — |
| **relâcher** | Ctrl+clic / menu | release position | release held | release held | — |
| **interroger** | tap droit | menu contextuel | menu contextuel | (menu move ?) | — |

**Discipline des modificateurs** — une famille de sens par modificateur,
valable dans tout le produit :

- **Shift = accumulation** — multi-sélection (toggle), multi-drag.
  ⚠️ *Violation actuelle* : Shift+drag handle = rotation. La rotation
  devrait migrer (proposition : Shift reste accumulation, la rotation
  du handle passe par un drag sur un anneau/poignée dédiée du handle,
  ou par modifier Alt-gr — à trancher).
- **Ctrl = retrait** — release, suppression, soustraction à la sélection.
- **Alt = caméra** — partout, toujours (déjà vrai en manipulate).


## 5bis. Le mode draw — inventaire sérieux (ajout 2026-12-03)

Le draw avait été écarté de la première passe (« grammaire interne ») —
erreur corrigée : c'est le mode le plus riche du produit, et il s'avère
être à la fois **la meilleure validation du modèle cible** et **le
pire contre-exemple de la doctrine caméra**.

### Sa grammaire complète (useDrawMode.ts)

Trois sous-outils (`splineTool`) — une machine à états interne :

| Outil | Geste | Effet |
|---|---|---|
| **freehand** | drag | stroke brut collecté → au relâchement, fit en CPs → bascule auto en `edit` |
| **place** | clic | ajout d'un CP au point visé sur la feuille |
| **edit** | drag CP | déplace la SÉLECTION de CPs (delta ancre 1:1) |
| edit | Shift+clic CP | toggle dans la sélection |
| edit | clic CP membre sans bouger | collapse la sélection à ce seul CP |
| edit | Shift+drag CP | **contrainte d'axe** (verticale selon la vue) |
| edit | drag à vide | marquee CPs — Shift au départ = union |
| edit | clic à vide | désélection |
| edit | double-clic | insertion d'un CP sur la courbe (nearest-u) |
| edit | clic-droit CP | **suppression directe — sans menu** |
| edit | Ctrl+C/V | copie/colle de CPs (clipboard système compris) |
| tout | Done | commit explicite dans le node — frontière nette |

Plus : undo snapshots (`cpHistory`), vues ortho verrouillées
(top/front/side — snap caméra, rotation verrouillée, pan/zoom conservés,
orientation partagée avec le radar), readout curseur monde en status bar.

### Ce que le draw fait BIEN — la preuve interne du modèle cible

La sélection de CPs suit **exactement** le modèle unifié proposé en
section 3 pour la scène : sélection first-class transverse à l'outil,
drag d'un membre = drag de l'ensemble, collapse sur membre immobile,
marquee avec union-au-shift, désélection au clic à vide. Conventions
éditeurs vectoriels, appliquées proprement. **Le modèle cible n'est pas
une théorie — il tourne déjà dans le produit, à l'intérieur du draw.**
La revue n'invente rien : elle généralise ce qui y fait ses preuves.

### Ce que le draw fait MAL — trois violations systémiques

**1. La caméra y est MORTE — la violation la plus grave du produit.**
`useInteractionModes` désactive intégralement OrbitControls en draw, et
le draw n'implémente aucune navigation propre : ni orbite, ni pan, ni
zoom. Conséquence vécue : on dessine une forme, impossible de orbiter
pour la vérifier en volume — il faut **sortir du mode, orbiter, revenir
dans le mode** (mode-tennis). Les vues ortho atténuent sans résoudre :
elles imposent des angles canoniques, pas la libre inspection. C'est le
contre-exemple fondateur de la doctrine « la caméra est
infrastructurelle » — VI1 (caméra unifiée tous modes) le répare
directement.

**2. Le clic-droit y a la sémantique inverse de la scène.** Dans la
scène : tap droit = menu contextuel (interroger). Dans le draw-edit :
clic droit sur CP = **suppression immédiate, sans confirmation ni
menu**. Un destructeur silencieux sur le même geste qui partout ailleurs
ouvre un menu — exactement le genre d'inversion qui crée des erreurs
en conditions réelles. Cible : le clic droit partout = interroger ;
delete CP passe dans le menu (ou Suppr clavier, déjà standard).

**3. Ses constantes ne parlent pas avec celles de la scène.** Dead-zone
marquee 4px vs 6px dans la scène ; hit CP 24px vs proximité objet 40px.
Deux mesures du même geste humain — à unifier dans un module partagé
(`interactionConstants.ts`), sinon chaque surface aura sa propre idée
de ce qu'est « un clic ».

**4. Le Shift y porte deux familles de sens.** Toggle/union = la famille
accumulation (cohérent avec la discipline proposée) — mais Shift+drag =
**contrainte d'axe**, une autre famille. Dans la scène Shift+drag handle
= rotation : troisième famille. La discipline « Shift = accumulation »
renvoie contrainte et rotation à leurs propres solutions (la contrainte
d'axe a une convention établie : touches X/Y/Z pendant le drag, modèle
Blender — cohérent avec le design system déjà adopté).

### Conséquence pour la matrice cible

Le draw **reste un mode** — c'est même le seul dont la nature modale
est légitime (édition bornée avec commit explicite, modèle Blender
edit-mode). Mais il doit être **traversable par la caméra** : orbite/
pan/zoom actifs en permanence, le dessin n'étant premier que sur le
geste clic-gauche. Le mode-tennis disparaît ; l'ortho reste disponible
comme commodité, plus comme contournement.

## 6. Feedback et affordance — le système qui manque

Le hover feedback existe (`hoveredEntity` → emissive/objets, opacité
zones) — c'est la fondation. Ce qui manque pour que l'ensemble soit
intuitif :

1. **Le curseur comme grammaire** — le curseur doit annoncer le verbe :
   `default` à vide, `pointer` sur sélectionnable, `grab`/`grabbing`
   sur draggable, `crosshair` en draw. Aujourd'hui rien ne distingue
   une cible saisissable d'un décor avant le survol emissive.
2. **La sélection doit se voir dans la scène** — les objets sélectionnés
   ont un état visuel propre (emissive fort/halo), distinct du hover
   (léger) et du focus d'édition (couleur du slot). Aujourd'hui la
   sélection n'est visible que dans l'inspector — la scène, surface
   principale, ne la montre pas.
3. **Le handle annonce son état** — gelé/inerte (rien ne joue, pas de
   slot édité) il doit être visuellement *absent ou désactivé*, pas
   présent et muet. Actif, il montre ses degrés de liberté (déplacement
   plan, rotation, scale) — les poignées dédiées si Q-rotation bascule.
4. **Le marquee prévisualise** — les entités capturées s'illuminent
   *pendant* le drag, pas seulement au relâchement (feedback continu,
   convention DCC).
5. **« Dire pourquoi c'est grisé »** — le draw désactivé sans node
   drawable le fait déjà (tooltip). Généraliser : tout geste impossible
   a une raison visible.

## 7. La matrice cible consolidée

Hypothèse (c) — hybride par surface. ✱ = changement vs actuel.

### Atelier (modeless, manipulation directe)

| Geste | Effet cible |
|---|---|
| tap | sélection exclusive (objet/zone — mixte possible) |
| Shift+tap | toggle dans la sélection ✱ (sorti du mode manipulate) |
| drag sur entité | déplacement de la sélection si membre, sinon de l'entité ✱ |
| drag à vide | marquee — objets + zones ✱ |
| drag middle / Alt+drag | orbite caméra — partout, stable ✱ |
| drag droit | pan caméra ✱ |
| tap droit | menu contextuel (seuil tap/drag existant) |
| molette | zoom — sauf sur cible transformable (zone/handle) |
| drag handle | trajectoire du slot édité — live OU offline ✱ (Q1 résolu) |
| Ctrl+clic | release |
| Esc | désélection d'abord, panic ensuite — ordre explicite ✱ |

### Jeu (radar + 3D PerformView — gestes engagés)

| Geste | Effet cible |
|---|---|
| tap | sélection |
| drag rapide sur objet (fling) | throw — inchangé |
| drag maintenu sur objet | position manuelle — geste engagé ✱ |
| drag à vide radar | marquee ✱ (case libre découverte par l'audit) |
| long-press / tap droit | menu contextuel (release en premier) |

### Conduite

Lecture d'abord — les gestes live du jeu y fonctionnent, la densité
d'interaction reste basse par construction.

## 8. Les chantiers d'implémentation ordonnés

Chaque chantier est indépendant et committable — ordre par valeur/risque :

1. **VI1 — Caméra unifiée** : orbite middle/Alt + pan right-drag +
   zoom molette, dans TOUS les modes, les trois surfaces. Sans risque,
   gain immédiat — c'est l'infrastructure de navigation.
2. **VI2 — Handle union live ∪ offline** (Q1) : centroïde et ligne
   depuis les samples offline quand le slot édité est stoppé —
   l'incohérence fondatrice, correctif petit et localisé.
3. **VI3 — Sélection visible** : état visuel de sélection dans la scène
   (emissive/halo distinct du hover) + curseurs-verbes. Le feedback
   avant la grammaire — chaque changement suivant devient auto-évident.
4. **VI4 — Sélection unifiée transverse** : le modèle `{objects, zones}`
   sorti du mode manipulate, marquee tous modes (sauf draw), sélection
   mixte, purge explicite. **Le chantier structural** — toucher la
   sélection touche tout, d'où l'importance de VI3 d'abord.
5. **VI5 — Marquee radar + drag position engagé** — jeu surface.
6. **VI6 — Atelier modeless** — la bascule finale, quand VI1-VI4 ont
   stabilisé la grammaire. La palette se réduit à Select/Draw/Assign.
7. **VI7 — Rotation du handle** — résoudre la violation Shift :
   poignée dédiée ou modifier distinct. Après VI2 (le handle a alors
   une sémantique d'affichage complète).

**Questions restées ouvertes pour l'owner** :

- (c) hybride par surface — validé implicitement ? ou modeless total (b) ?
- Shift+handle rotation : quelle destination pour le geste rotation —
  poignée dédiée du handle (visible, découvrable) ou modifier ?
- Sélection mixte objets+zones : la cible unifiée la permet — faut-il
  encore l'exclusion mutuelle au tap simple (confort) avec mixité
  seulement par Shift/marquee ?

---

# PARTIE 3 — Le viewer dans l'économie de l'app (2026-12-03)

Le contexte général, posé par l'owner : la revue des gestes n'a de sens
que si l'on comprend d'abord **ce que le viewer EST pour le produit**.
Cette partie fonde les deux précédentes — elle aurait dû les précéder.

## 1. Le produit est silencieux — le viewer est le seul canal sensoriel

Stagespace ne produit **aucun son**. Sa sortie est des messages OSC vers
un renderer en aval (Holophonix, SPAT…) — la spatialisation réelle a
lieu hors de la machine, hors de la pièce parfois. L'opérateur qui
prépare un show à l'hôtel, en répétition sans système, ou même en live
dos à la scène, n'a **aucun retour auditif** de ce qu'il fait.

Le viewer n'est donc pas une visualisation — il est une **substitution
sensorielle** : le seul organe par lequel l'opérateur perçoit ce que le
système produit. C'est déjà la doctrine readback actée dans le produit
(« l'effet réel des réglages, visible sans écouter le rendu » — les
canaux effectifs calculés par le merge) ; la revue l'étend : **toute la
vérité spatiale doit être visible**, pas seulement les positions.

Conséquences directes pour la priorité des chantiers :

- Ce qui affecte l'espace et reste invisible est une **dette sensorielle**
  — ex : l'influence d'une zone se lit aujourd'hui dans un drawer
  textuel (readback canaux), pas *dans l'espace* où elle agit. La
  trajectoire offline (2c) a réparé un trou de cette dette ; il en
  reste (influence de zones, orientation des sources, portée des
  émetteurs…).
- La manipulation directe n'est pas un confort : c'est la complétude
  de l'instrument. Si je ne peux pas saisir ce que je vois, l'instrument
  est à moitié muet — d'où la doctrine visibilité = manipulabilité,
  qui n'est plus esthétique mais **fonctionnelle**.

## 2. La continuité spatiale — pourquoi Scene3D ne démonte jamais

Décision architecturale trouvée dans App.tsx : la scène reste montée en
permanence, même position, jamais réinitialisée — traverser les surfaces
ne la reconstruit pas. Ce n'est pas une optimisation : c'est la
**mémoire spatiale de l'opérateur** qui est protégée. Repérer une source
par son mouvement, reconnaître une forme — ces repères sont sensorimoteurs,
ils meurent si la scène se réinitialise.

Tout ce qui préserve cette continuité est systémiquement important :
les fantômes de repos (viewerRestGhosts), les positions idle affichées,
l'orientation unifiée top/radar (`viewerTopOrientation` partagé — la
même scène a le même nord partout), le dimming plutôt que le masquage
(décision 41db55d — l'awareness collision survit au focus).

## 3. Une scène, plusieurs regards — la topologie des instances

Le viewer n'est pas un composant mais une **famille** :

| Instance | Surface | Regard |
|---|---|---|
| Scene3D | atelier (+ jeu) | complet — manipulation, volume |
| Radar2D | jeu | tactique — overhead, gestes directs |
| CueAuditionRadar | cues/conduite | audition — ce que la cue contient |
| viewers conduite | conduite | suivi — où en est la scène |

**Une seule scène, plusieurs regards** — c'est le même plateau sous
tous les angles, jamais des mondes parallèles. D'où des exigences que
l'audit initial n'avait pas vues :

- **La grammaire appartient à la scène, pas au composant** — un geste
  qui déplace une source dans le 3D doit faire la même chose au radar
  (à la dimension près). L'audit du radar (tap select / fling throw)
  et celui du 3D ne sont pas deux grammaires à harmoniser par
  compromis : ce sont deux projections d'une seule.
- **La sélection est partagée entre les regards** — sélectionner une
  source au radar doit la montrer sélectionnée dans le 3D (et c'est
  déjà vrai, le store étant global — le point est de le *protéger*
  comme invariant dans les chantiers à venir).
- L'audition (cue radar) est un regard **non-manipulable assumé** —
  le premier cas où la doctrine « visibilité = manipulabilité » a sa
  réponse négative légitime : « non manipulable, parce que ceci est
  le contenu figé d'une cue, pas la scène live ». La doctrine tient —
  à condition que ce soit dit visuellement.

## 4. Deux moments, un instrument — designer et operator

La même personne vit deux moments avec le produit :

- **la préparation** (designer) — offline, sans rig, souvent sans
  renderer : le viewer EST l'instrument, totalement. La complétude de
  la manipulation y est critique — tout ce qui ne s'y fait pas exige
  le rig qui n'est pas là. C'est le moment de l'atelier modeless (VI6).
- **le spectacle** (operator) — live, attention partagée, le réel
  domine le virtuel : le viewer redevient un regard parmi d'autres,
  priorité à l'awareness (où sont les sources, que va-t-il se passer)
  sur la manipulation. Les gestes engagés du jeu protègent l'essentiel.

Les chantiers de la revue servent les deux moments différemment — ce
qui explique des tensions apparentes : la manipulation directe universelle
(atelier) et les gestes engagés (jeu) ne sont pas un compromis mou,
c'est la même grammaire à deux densités, parce que le même instrument
sert deux intensités d'attention.

## 5. Ce que ça change à la lecture des chantiers

- **VI1 caméra unifiée** — naviguer dans l'espace, c'est orienter son
  regard sur l'instrument : aussi fondamental que d'en tourner la
  tête. Jamais verrouillable. *Inchangé, priorité confirmée.*
- **VI2 handle offline** — paramétrer sans rig suppose que l'objet
  trajectoire existe complètement hors du live : visible, saisissable,
  mutable. C'est la complétude du moment designer. *Inchangé.*
- **VI3 sélection visible** — dans un instrument silencieux, le feedback
  visuel n'est pas un polissage : c'est la moitié du canal sensoriel.
  *Priorité renforcée par cette partie.*
- **Nouvelle direction à étudier** — la dette sensorielle au-delà des
  positions : rendre visible dans l'espace ce qui s'y passe (influence
  des zones en action, readback spatial du merge). Hors scope des
  chantiers d'interaction, mais la revue doit le nommer : c'est la
  suite logique de la doctrine readback.

---

# PARTIE 4 — Ce que les use cases enseignent (2026-12-03)

L'owner l'a rappelé : le produit a des use cases de référence
(`docs/book/src/use-cases.md` + les quatre running sheets ORBE, GRID,
SILLAGE, TRAVERSE). La revue se confronte ici au réel — ce que les
opérateurs font effectivement, production par production, puis les
besoins transverses qui en découlent pour le viewer.

## 1. Production par production — le rôle réel du viewer

### ORBE — acousmatique, cue-driven (24 objets, dôme 32 HP)

L'opérateur est au **pupitre de diffusion** : cue list + pads, un geste
à la fois — « the attention rule as an aesthetic ». Le patch organise
les objets par **rôle spatial** : fondations aux coins bas, orbiteurs
en anneau r=6m, solistes au front, nuages perlin, hauteurs à z=+4m.

Ce que le viewer y est : la surface d'**anticipation et de vérification**
— avant le GO, on regarde où va aller la scène ; pendant, on vérifie que
le geste est ce qu'il doit être. La lecture des rôles spatiaux
(coins/anneau/front/hauteurs) est la grammaire même de la pièce — le
viewer doit la rendre lisible en un coup d'œil.

### GRID — DJ busking (16 stems, club 360°, console-led)

Le point critique : **« Origins : trackpos per track before each set —
no .hol (variable club) »**. Le club change chaque soir — le layout
spatial est un **réglage de spectacle**, refait à chaque venue, au
soundcheck. Aujourd'hui ce réglage se fait par commandes OSC
(`/stagespace/trackpos n x y z`) — des coordonnées numériques à la
souris, pour un acte fondamentalement spatial. **Le viewer devrait être
le lieu de cet arrangement** — c'est le geste « arranger le plateau »,
exactement ce que le drag idle (P1.1) permet déjà… sauf que le drag
écrit des positions *manuelles* (éphémères, que le panic balaye), pas
des *origines* (persistantes, où le panic ramène). Il manque le geste
« poser l'origine ici » — trou de workflow réel, découvert par use case.

Autre fait : la conduite est console-led — pendant le set, l'opérateur
regarde sa console, pas le laptop. Le viewer sert au **soundcheck et au
monitoring**, pas au jeu proprement dit. Et le club est sombre —
l'awareness rapide (où est quoi) prime sur la manipulation.

### SILLAGE — théâtre danse, tracking PSN (24 objets)

Le viewer y est un **moniteur de santé du tracking** : V1/V2 répondent-ils
au PSN ? Le stream est-il vivant ? Les followers (F1 poursuit V1 avec
800ms de retard) sont des **relations spatiales** — les voir, c'est
comprendre le système. Le check de début de show (« ARM + tracking
check — V1/V2 respond to PSN ») est une procédure visuelle : l'opérateur
regarde si les objets bougent quand les danseurs bougent. Que voit le
viewer aujourd'hui quand le stream PSN meurt ? L'objet se fige —
silencieusement indistinguishable d'un objet arrêté normalement.
**Dette sensorielle use-case-prouvée** : la vitalité d'un stream de
tracking est une vérité spatiale à rendre visible.

### TRAVERSE — multimédia (40 objets, tout en même temps)

L'échelle maximale : 40 objets dont 8 couches génératives longues, 4
musiciens **permanent-parked**, du busking dans un show timecodé. Deux
enseignements :

- **La lisibilité à l'échelle est un besoin de production**, pas un
  confort — 40 objets en vue, le dimming/le focus/les toggles de
  visibilité (décisions déjà actées) deviennent critiques. Le patch
  par rôles (voix/musiciens/stems/génératifs/hauteurs/followers/FX)
  demande une lecture groupée — aujourd'hui les couleurs suivent les
  slots, pas les rôles.
- **Le park permanent est un état spatial** — les musiciens sont sur
  scène, visibles du public, et leurs positions ne doivent jamais
  bouger. Le viewer devrait montrer l'état parked *dans l'espace*
  (ParkedChip existe dans l'UI perform — la scène, elle, ne distingue
  pas visuellement un objet parké).

## 2. Besoins transverses dégagés par les use cases

**UC1 — Arranger le plateau par venue** (GRID, tous en vrai) :
poser/ajuster les origines `trackpos` visuellement, au soundcheck, en
drag — distinct des positions manuelles éphémères. Geste candidat :
drag idle écrit la position manuelle (actuel), et « définir comme
origine » dans le menu contextuel de l'objet — le menu existe déjà
(Release/Park/Copy/Paste), l'entrée y a sa place naturelle. *Nouveau
chantier candidat — non couvert par VI1–VI7.*

**UC2 — Santé du tracking visible** (SILLAGE, TRAVERSE) : la vitalité
PSN/stream par objet — fraîcheur du dernier paquet, figement anormal.
Relève de la dette sensorielle nommée en partie 3 — le use case prouve
qu'elle est opérationnelle, pas théorique.

**UC3 — Lisibilité par rôle à l'échelle** (TRAVERSE 40 objets, ORBE
24) : lecture groupée du patch — couleurs/formes par rôle ou groupe,
pas seulement par slot. À étudier : le mapping track→rôle vit dans le
patch (le .hol nomme les tracks) — le viewer a déjà les labels.

**UC4 — Park visible dans l'espace** (TRAVERSE, SILLAGE) : distinguer
visuellement l'objet protégé — la protection console a sa marque
spatiale. Cheap et cohérent avec « la scène montre la vérité ».

**UC5 — La console est primaire en live** (GRID, TRAVERSE, use case §1) :
le viewer sert au soundcheck et au monitoring — ce qui renforce encore
l'asymétrie des moments designer/operator de la partie 3. La
manipulation complète est un besoin de *préparation* ; en live le
viewer est regardé, peu touché.

**UC6 — Le cadre de référence du lieu** : `useHolMarkers` existe —
anneaux et labels des tracks du .hol dans la scène. Le sweet spot WFS
(use case 2b : « moves must stay in the zone covered by the array »)
montre le niveau suivant : la couverture du système comme vérité
spatiale. Hors scope interactions, rangé dans la dette sensorielle.

## 3. Ce que les use cases changent à la revue

1. **Ils valident la structure des moments** — designer/operator n'est
   pas une abstraction : GRID arrange chaque soir (designer) puis ne
   regarde plus (operator) ; SILLAGE monitore (operator) ; ORBE anticipe
   (les deux). La grammaire à deux densités tient face au réel.
2. **Ils ajoutent un chantier : UC1 origines visuelles** — le seul
   vrai trou de workflow découvert, et il est dans le cœur du viewer.
   À insérer dans l'ordonnancement — proposition : **VI5bis**, après
   la sélection unifiée (le menu contextuel est déjà le bon véhicule,
   pas de dépendance dure).
3. **Ils reconfirment la dette sensorielle** comme chantier majeur
   futur — UC2/UC4/UC6 en sont les premiers items concrets, chacun
   adossé à une production réelle.
4. **Ils temporent l'ambition du live-tactile** : la console étant
   primaire en live, les gestes engagés du jeu restent la bonne
   réponse — pas besoin d'y surinvestir.

---

# PARTIE 5 — Layers et gizmos (2026-12-03, propositions owner)

Deux concepts apportés par l'owner, analysés contre la revue. Les deux
sont adoptés — l'un résout une question restée ouverte, l'autre renforce
l'ancrage spatial.

## 1. Layers par type de contenu — le verrou répond à la question de sélection

**Constat** : un système de layers embryonnaire existe sans le nom —
les toggles de visibilité (traj/idle/zones/ghosts/dim, prefs persistées).
Ils couvrent la dimension *visible* mais pas la dimension **verrouillable**
(non-sélectionnable) — et c'est elle qui compte pour les interactions.

**La question qu'ils résolvent** : « comment le viewer sait ce qu'il doit
sélectionner » (handover 2d) restait ouverte — capture-tout, récence ou
modifiers étaient des réponses compliquées. La réponse canonique
(CAD/Illustrator) est meilleure : **le marquee et le tap capturent ce qui
est sélectionnable — le verrou de layer décide**. Zones verrouillées →
le marquee les ignore, le tap les traverse. C'est explicite (l'état est
affiché, pas mémorisé), non-modal (pas d'exclusivité), et ça scale :
chaque nouveau type de contenu (HP, grille, repères) entre dans le même
cadre.

**Forme retenue** — PAS de panneau layers façon Photoshop (overkill pour
4-5 types, hiérarchie/réordering sans objet). Extension des ViewToggles
existants : chaque toggle de visibilité gagne un état verrou (œil /
cadenas — convention éditeurs). Types : objets / trajectoires / zones /
marqueurs lieu / idle-ghosts.

**Doctrine appliquée** : tenter de saisir une entité verrouillée le dit
(« zones verrouillées » au survol/tap) — jamais silencieusement inerte.
Et la visibilité reste indépendante du verrou : une zone cachée est
évidemment insélectionnable, une zone visible-verrouillée est consultable
mais pas saisissable.

**Impact sur la matrice** : la sélection unifiée (VI4) gagne sa règle
de ciblage — « ce que le marquee capture » = types déverrouillés. La
sélection mixte devient naturelle : elle arrive quand plusieurs types
sont déverrouillés, impossible quand l'opérateur a restreint.

## 2. Gizmo de navigation — le compas du plateau

**Le besoin double** : les vues ortho (top/front/side, avec orientation
upstage/downstage) existent mais sont cachées dans les options du draw —
indiscoverables. Et la navigation caméra est purement musculaire : rien
ne montre en permanence où l'on regarde.

**La proposition** : viewcube/compas en coin du viewer (convention
Blender/Maya/Fusion) — clic = snap ortho de la face visée, drag =
orbite libre. Mais la version stagespace a une valeur que les DCC n'ont
pas : **l'orientation métier**. Upstage/downstage n'est pas +Y abstrait,
c'est le sens réel du spectacle — le compas affiche le « nord du plateau »
(le réglage viewerTopOrientation existe déjà pour le définir). Ancrage
spatial permanent, directement au service de la continuité spatiale
(partie 3) — dans un instrument silencieux, savoir où est la scène en
un coup d'œil est de l'awareness de base.

**Rattachement** : VI1 (caméra unifiée) — le compas fait partie de
l'infrastructure de navigation au même titre que l'orbite unifiée.

## 3. Gizmo de manipulation — la destination naturelle du handle

Le handle actuel est un octaèdre nu : drag = translate, Shift+drag =
rotation (violation du Shift-accumulation), molette = scale — trois
verbes sur un seul corps invisible. La convention établie (TransformControls
de three.js, présent en stock) : flèches de translation, anneaux de
rotation, cube de scale — **chaque degré de liberté a sa poignée visible
et découvrable**. La rotation n'a alors plus besoin du Shift — la
violation disparaît par construction, pas par patch. Rattachement :
VI7 réécrit — « le handle devient un gizmo TransformControls » —
après VI2 (sa sémantique de données d'abord, sa forme ensuite).

---

# PARTIE 6 — Le compromis CAD/live existe déjà : c'est la console (2026-12-03)

La tension traversait toute la revue : philosophie CAD/Blender (modes,
marquee, précision, délibération) contre interactions live (immédiateté,
gestes directs, pardon). Posée ainsi, elle est insoluble — choisir un
camp perd l'autre. Mais elle est mal posée : **le compromis est déjà
trouvé, il est dans le métier** — la console de mixage EST la machine
qui réconcilie précision et jeu depuis cinquante ans. Stagespace en
porte déjà la doctrine (programmer, toucher = tenir, release). Il reste
à traduire ses principes dans le viewer.

## 1. Ce que la console fait — les principes du compromis

**Noun-verb, mais le noun est léger.** On sélectionne les channels,
puis on tourne l'encodeur — l'ordre CAD. Mais la sélection est d'un
geste, visible en permanence (boutons lumineux), jamais enfermée dans
un mode. La puissance de la sélection-multiple existe (groupes, VCA)
sans jamais être exigée : un seul doigt suffit au cas simple.

**Les encodeurs agissent maintenant, sans confirmation.** Zéro dialogue,
zéro mode d'édition — l'action est immédiate. La précision ne vient pas
de la structure mais du geste : l'encodeur est fin par nature, le tour
lent dose, le tour vite va vite. *Le geste porte lui-même son niveau
d'engagement.*

**La réversibilité par continuité, pas par undo.** Rarement d'undo sur
une console : le fader EST son propre undo — toute valeur continue se
re-dose. Le danger n'est jamais l'action, c'est la *discontinuité* (le
saut, le silence, le clip). C'est pourquoi les fades existent partout
dans stagespace — la doctrine est déjà là.

**Les modes sont superficiels et lumineux.** Flip, layers — ils existent,
mais ils sont visibles (boutons allumés), instantanément réversibles,
et ne cachent rien : l'état du mode est écrit sur la surface elle-même.

**Le feedback précède la conséquence.** Le PFL écoute avant d'ouvrir ;
le scribble-strip montre ce qu'on va toucher. On explore sans engager —
l'instrument laisse regarder le geste avant de le conclure.

## 2. La traduction dans le viewer — cinq principes

**P1 — Sélection toujours visible, jamais captive.** Le noun-verb reste
(c'est l'ordre console, déjà acté) mais la sélection sort des modes :
transverse, visible dans la scène (VI3), révocable d'un geste. Le
marquee et la multi-sélection sont la rangée de boutons-sélect de la
console — puissance disponible, jamais exigée.

**P2 — Le geste porte son niveau d'engagement — c'est le gradient qui
remplace la confirmation.** C'est déjà la grammaire du radar : tap =
léger (désigner), drag = engagé (déplacer), fling = commis (lancer). Le
compromis n'est pas un partage entre deux philosophies, c'est un
*continuum* — le même geste, prolongé, change de nature. CAD et live
ne sont pas deux extrémités qu'on équilibre : ce sont les deux bouts
d'un seul axe d'engagement, et chaque geste le parcourt. Le drag
confirmé du jeu (seuil avant prise) n'est pas une friction CAD —
c'est le même seuil que le press-and-hold des pads, déjà acté dans le
produit (bump ≥350ms).

**P3 — La précision se superpose au geste direct, en cours de geste.**
Pas « mode précision OU manipulation directe » : le drag est direct,
et les contraintes s'y ajoutent *pendant* — touches d'axe en cours de
drag (convention Blender), snap temporaire, scrub fin ensuite dans
l'inspector. Le geste de base reste live-compatible ; la précision CAD
est un étage sur la même fondation, jamais un couloir à emprunter à
la place.

**P4 — La réversibilité par continuité est déjà la doctrine — l'étendre
au viewer.** Une position draggée se re-dragge ; une position manuelle
se release ; une origine reposée se repose. Le seul vrai danger spatial
est la discontinuité — le saut qu'un performer entendrait. D'où : les
gestes du viewer qui peuvent produire des sauts en live sont ceux qui
méritent engagement (P2), pas confirmation.

**P5 — Le feedback précède la conséquence, partout.** Le marquee montre
ses capturés *pendant* le drag ; le throw du radar montre déjà sa
flèche avant le lâcher ; le drag de zone montre son centre en direct.
Généraliser : tout geste engagé prévisualise sa conséquence tant qu'il
n'est pas conclu — c'est le PFL du viewer. C'est aussi ce qui rend le
compromis jouable : on peut explorer sans engager, donc l'engagement
peut rester léger sans devenir dangereux.

## 3. Ce que le compromis tranche dans la revue

**Les modes repensés par P2** — la vraie faute du mode manipulate n'est
pas d'exister : c'est d'être *binaire* (dedans/dehors) alors que la
console est graduelle. Le gradient d'engagement le rend largement
inutile : si le tap désigne et le drag engage, le mode n'a plus de
conflit à arbitrer — le drag-gauche n'est jamais caméra (P-infrastructure)
et le seuil de prise fait le reste. Le modeless de l'atelier n'est plus
une philosophie contre une autre : c'est la console appliquée. (Le draw
reste un mode — mais lumineux : toolbar visible, curseur, commit Done —
déjà conforme au principe des modes superficiels.)

**Les gestes engagés du jeu reconfirmés** — P2 les fonde : le seuil
n'est pas une protection contre l'utilisateur, c'est la grammaire de
l'intention — comme le hold-bump des pads. Une seule logique dans tout
le produit.

**Le gizmo et les layers validés par P5/P1** — le gizmo TransformControls
est la précision-en-cours-de-geste incarnée (P3) ; les layers-verrous
sont la rangée de sélect de la console : ce qui est déverrouillé est
ce qui répond — visible, non-modal, toujours révocable d'un geste.

**Le critère d'acceptation final** — toute interaction proposée au
viewer doit passer trois questions : (1) son niveau d'engagement est-il
dans le continuum tap→drag→fling, ou exige-t-il une rupture (dialogue,
mode caché, confirmation) ? (2) sa conséquence est-elle prévisualisée
avant conclusion ? (3) est-elle réversible par continuité ? Si trois
oui — l'interaction est dans le compromis, qu'elle vienne du monde CAD
ou du monde live.

## 4. En une phrase

Le viewer n'est ni un atelier CAD adapté au live, ni une surface live
limitée par prudence : c'est **la console du plateau** — un instrument
dont chaque geste parcourt un continuum d'engagement, où la sélection
est lumineuse, la précision superposée, la conséquence prévisualisée,
et la réversibilité continue. CAD et live n'y sont pas compromis :
ils y sont le même geste à deux intensités.

---

# PARTIE 7 — Le plan d'implémentation complet (2026-12-03)

Sept chantiers ordonnés. Chaque entrée : scope exact, fichiers touchés,
dépendances, risques, validation. Ordre construit sur une règle :
l'infrastructure avant la grammaire, le feedback avant la structure,
chaque chantier committable et validable séparément. Tailles : S (< 1
session), M (1 session), L (multi-sessions).

## VI1 — Caméra unifiée + compas de navigation · M

**Scope** : la caméra devient infrastructurelle — manœuvrable dans tous
les modes, trois surfaces.

1. **Orbite universelle** : middle-drag ou Alt+left-drag dans TOUS les
   modes (y compris draw — fin du mode-tennis). En mode neutre, le
   drag-gauche OrbitControls historique reste (habitude, pas de conflit
   puisque pas de manipulation dans ce mode).
2. **Pan** : right-drag partout — le tap-droit reste au menu contextuel
   (seuil tap/drag 6px/500ms existant les distingue). Comble le pan
   absent en manipulate.
3. **Zoom** : molette partout — sauf au-dessus des cibles transformables
   (handle/zone — layering déjà existant en manipulate, à généraliser).
4. **Compas** : widget en coin du viewer — axes + marqueur upstage (le
   « nord du plateau », réglage viewerTopOrientation existant). Clic sur
   une face = snap ortho (réutilise la logique de vue fixée de
   useDrawMode — qui sort du draw pour devenir transverse), drag = orbite.

**Fichiers** : `useInteractionModes.ts` (cœur — ne plus désactiver
intégralement OrbitControls), `useManipulateMode.ts` (pan right-drag),
`useDrawMode.ts` (navigation en draw — la réparation majeure),
`Scene3D.tsx`, nouveau `CompassGizmo.tsx`, extraction de la logique de
vue fixée vers un module transverse.

**Risques** : conflits de gestes résiduels (right-drag pan vs tap droit
menu — le seuil existant est éprouvé) ; le draw freehand en vue non-ortho
(dessiner en perspective — déjà possible aujourd'hui, pas de régression).

**Validation** : bridge — orbiter/pan/zoom dans chaque mode sans le
quitter ; draw : dessiner, orbiter en cours de mode, continuer à éditer.
Tests unitaires : logique de seuil tap/drag si extraite.

## VI2 — Handle union live ∪ offline · S/M

**Scope** : le handle suit la même union que la visibilité (décision
trajectory-visibility) — centroïde et ligne depuis les positions live
si le move joue, depuis les samples offline du graphe édité sinon.
L'écriture est déjà contexte-agnostique (`animStore.updateCurrent`) —
seule la lecture change. Le drag d'une trajectoire offline réécrit les
macros du slot édité, visibles en direct sur le tracé offline : la
boucle paramétrage-sans-jouer complète.

**Fichiers** : `useRenderLoop.ts` (positionnement du handle),
`useManipulateMode.ts` (gate `count > 0` — remplacé par l'union),
réutilisation de la source de sampling offline de
`TrajectoryVisualization.tsx` (ne pas dupliquer le calcul).

**Risques** : divergence des deux sources de centroïde pendant la
transition live↔offline (le handle saute quand le move démarre) —
à lisser ou accepter (le changement de contexte est visible par ailleurs).

**Validation** : bridge — slot stoppé sélectionné, manipulate, drag
handle → la trajectoire offline se déplace en direct ; jouer le slot →
continuité. C'est l'incohérence fondatrice, sa réparation se prouve en
30 secondes de manipulation.

## UC1 — « Définir comme origine » · S

**Scope** : entrée dans le menu contextuel de l'objet (qui existe déjà —
Release/Park/Copy/Paste) : écrit la position courante comme `trackpos`
de la track. Le geste « arranger le plateau » devient visuel — trou de
workflow use-case-prouvé (GRID, chaque venue). Conversion obj→track par
la mapping courante (discipline namespace déjà partout).

**Fichiers** : composant du menu contextuel scene, `liveActions.ts` ou
utilitaire dédié — IPC `set_track_position` existe.

**Validation** : drag un objet, « définir comme origine », panic →
l'objet revient à la nouvelle origine. Cas nominal GRID : soundcheck,
arranger 16 tracks, panic de vérification.

## VI3 — Sélection visible + curseurs-verbes · M

**Scope** : dans un instrument silencieux, le feedback est la moitié du
canal sensoriel.

1. **État visuel de sélection** dans la scène — emissive/halo distinct
   du hover (léger) et du focus d'édition (couleur slot). Objets ET
   zones (opacité/teinte — ZoneVisualization a déjà le canal).
2. **Curseurs-verbes** : `default` à vide, `pointer` sur sélectionnable,
   `grab`/`grabbing` sur draggable, `crosshair` en draw. Le curseur
   annonce le verbe avant le geste — affordance zéro-apprentissage.
3. **Multi-sélection visible** — les membres de manipSelection marqués
   ensemble (prépare VI4 : la sélection devient visible avant de devenir
   structurelle — chaque changement suivant est auto-évident).

**Fichiers** : `useRenderLoop.ts` (matériaux objets — le canal emissive
hover existe, y ajouter la sélection), `ZoneVisualization.tsx`, curseur
du conteneur Scene3D (selon hoveredEntity — le store existe déjà).

**Validation** : bridge — tap un objet, l'état de sélection est visible
sans regarder l'inspector ; curseurs distincts selon le survol.

## VI4 — Sélection unifiée + layers-verrous · L

**Scope** — le chantier structural, en trois sous-étapes committables :

**VI4a — Constantes unifiées** : module `interactionConstants.ts` —
dead-zone tap/drag (6px), seuils de hit (proximité objet 40px, CP 24px —
justifier ou unifier), timing tap (500ms). Un seul endroit mesure le
geste humain. S — trivial, pré-requis.

**VI4b — Layers-verrous** : extension des ViewToggles existants — chaque
toggle de visibilité (objets/trajectoires/zones/marqueurs/idle) gagne un
état verrou (œil/cadenas). Types déverrouillés = ce que le tap et le
marquee peuvent capturer. « Dire pourquoi » : tenter de saisir une
entité verrouillée l'affiche. M — pas de panneau layers, juste l'état.

**VI4c — Sélection transverse unifiée** : le modèle `{objects, zones}`
remplace les quatre concepts parallèles pour la désignation (le focus
d'édition `editingSlotId` reste orthogonal). Sélection transverse aux
modes, purge explicite seulement. Marquee dans tous les modes sauf draw
(qui garde son marquee CP interne — cible différente, pas de conflit).
Sélection mixte possible — chaque type répond aux opérations qui le
concernent ; l'inspector à récence ne change pas. La manipulation de
masse (drag groupé) inclut les zones sélectionnées (elles ont un centre).
L — cœur du chantier.

**Fichiers** : slice de sélection (nouveau ou extension
interactionModesSlice), `useSceneGestures.ts`, `useManipulateMode.ts`,
`ViewToggles.tsx`, `useRenderLoop.ts` (visualisation), le radar (sa
sélection est la même — store global).

**Risques** : c'est le chantier qui touche tout — d'où VI3 avant (le
feedback rend chaque régression visible immédiatement) et VI4a/b/c en
commits séparés. Le point le plus délicat : la purge-à-la-sortie-du-mode
de manipSelection disparaît — les boucles qui en dépendent doivent être
relues.

**Validation** : bridge — multi-sélectionner objets+zones au marquee en
mode neutre, drag groupé, verrouiller zones → le marquee les ignore,
feedback visible à chaque étape.

## VI5 — Radar : marquee + drag engagé · S

**Scope** : la case libre découverte par l'audit — drag à vide au radar
= marquee (le throw exige de saisir un objet : zéro conflit). Drag
maintenu sur objet = position manuelle (seuil d'engagement, distinct
du fling-rapide par la vitesse — le gradient tap/drag/fling de la
partie 6). Sélection synchronisée au store global (elle l'est déjà).

**Validation** : radar — marquee multi-objets, drag lent vs fling.

## VI6 — Cohérence clic-droit · S

**Scope** : le clic-droit CP du draw (suppression directe) migre —
delete au clavier (Suppr/Backspace, standard éditeurs) ou dans un menu
contextuel CP ; le tap-droit redevient « interroger » partout. Aligner
aussi : right-drag pan (VI1) cohabite par le seuil tap/drag.

## VI8 — Projection ortho/perspective · M

**Constat utilisateur** : translater la caméra depuis une vue snapée
top/front/side fait apparaître la 3e coordonnée — la projection
perspective garde une parallaxe qui révèle l'axe invisible de la vue.
Dans un vrai pipeline CAD, la vue fixée est ORTHOGRAPHIQUE : le plan
de la vue est le seul visible, la translation dans ce plan ne révèle
rien — cohérence stricte entre ce qu'on voit et ce qu'on édite.

**Scope** :
1. **OrthographicCamera pour les vues fixées** — top/front/side snappées
   (compas ou draw) passent en projection ortho ; la vue free revient en
   perspective. Swap de caméra en préservant pose/target — attention :
   `cameraRef` est partagé par tout le viewer (picking, projection
   marquee, readout, compass sync), le swap doit rester transparent
   pour ces consommateurs.
2. **Zoom ortho** — sémantique différente : `camera.zoom` au lieu du
   dolly. Le zoom caméra unifié (`dollyCamera`) doit dispatcher selon
   le type de projection.
3. **Toggle global perspectiv­­e/ortho** — option de vue (raccourci
   clavier, convention numpad-5 de Blender) indépendante des snaps.
4. **Translation contrainte de la vue** — en vue fixée ortho, le pan
   reste dans le plan de la vue (la 3e coordonnée est non seulement
   invisible mais non éditable — convention CAD). À arbitrer : contrainte
   dure ou simple projection ortho qui la rend invisible de fait.

**Validation** : vue top ortho + translation plane XY — la hauteur ne
se révèle nulle part (pas de parallaxe) ; swap ortho/persp sans saut
de cadrage ; zoom ortho fluide.

## VI7 — Handle TransformControls · M

**Scope** : l'octaèdre nu devient un vrai gizmo — flèches translate,
anneaux rotate, cube scale (TransformControls de three.js, en stock).
La rotation quitte Shift (violation partie 2) — chaque degré de liberté
a sa poignée visible et découvrable. Après VI2 : la sémantique de
données d'abord, la forme ensuite.

## Hors scope acté

- **Dette sensorielle** (UC2 santé tracking, UC4 park spatial, influence
  de zones, UC6 couverture du lieu) — chantier séparé, suite de la
  doctrine readback.
- **UC3 lisibilité par rôle** — couleurs/groupes de patch : chantier
  métier à part entière (le rôle vit dans le .hol).

## L'ordre et ses raisons

```
VI1 caméra+compas ──┐ infrastructure — tout le reste s'y appuie
VI2 handle offline  │ indépendant de VI1, peut suivre immédiatement
UC1 origines        │ trivial, valeur métier maximale
VI3 sélection visible ─┐ feedback avant structure
VI4a constantes     │  VI4b layers-verrous │   sélection — structurel, en commits séparés
VI4c unifiée        │  /
VI5 radar           │ surface jeu — après la grammaire stabilisée
VI6 clic-droit      │ cohérence — petit, casse-partout
VI7 gizmo handle    └ la forme après la sémantique
```

Chaque chantier : tests unitaires de la logique pure, validation live
bridge systématique (doctrine éprouvée — le live a attrapé 4 bugs cette
semaine), entrée au journal. CI verte à chaque commit (fmt+clippy —
la leçon est retenue).

---

## Journal d'implémentation

### VI1 — caméra unifiée + compas — LIVRÉ (branche `viewer-interactions-vi1`)

**Implémenté** :
- `useCameraGestures` — hook partagé : orbite middle/alt+drag, pan right-drag
  (seuil 6px pour préserver le tap-droit menu), zoom molette. Cinématique
  sphérique unique pour tout le viewer.
- `useManipulateMode` — pan right-drag ajouté (était absent), orbite déléguée
  au hook, `orbitRef` interne purgé.
- `useDrawMode` — navigation complète en draw : fin du mode-tennis. La
  suppression de CP migre du clic droit (désormais pan) vers le clavier.
  Orbiter depuis une vue ortho la quitte vers 'free' (convention CAD) ;
  pan/zoom conservent la vue.
- `CompassGizmo` — overlay coin supérieur droit : projection live des axes
  backend (X/Y/Z métier), +Y upstage ringé (le nord du plateau), tap embout
  = snap ortho (signe ± selon l'embout, up-vector adapté aux vues verticales),
  drag = orbite. Rendu SVG muté en rAF, zéro re-render React.
- Sonde e2e `window.__live.viewer` (caméra/controls) pour la validation
  browser — installée seulement si `__live` existe (dev/bridge).
- Durcissement `setPointerCapture` en try/catch (pointeurs inactifs).

**Validation live bridge** — 7/7 PASS (synthèse pointer events + sonde) :
| Test | Résultat |
|------|----------|
| T1 orbite middle-drag en manipulate | pos Δ8.15, target Δ0 — PASS |
| T2 pan right-drag en manipulate | target Δ3.24 suit le curseur — PASS |
| T3 tap droit immobile | target Δ0 — pas de pan sous le seuil — PASS |
| T4 orbite en draw mode | pos Δ8.83 — LA fin du mode-tennis — PASS |
| T5 drag compas | orbite — PASS |
| T6 tap embout axe | snap ortho, ratio vertical 0.97 — PASS |
| T7 orbite depuis vue ortho | drawView → 'free' — PASS |

745/745 tests frontend verts, tsc propre, build propre.

**Suivi / polish identifié** : le hint bas de viewer (« orbit: drag · zoom:
scroll ») est celui du mode neutre — en manipulate/draw les gestes étant
middle/alt+drag et right-drag, un hint mode-aware serait plus juste (petit
chantier cosmétique, à rattacher à VI3 curseurs/feedback).

### VI2 — handle offline vivant — LIVRÉ, validé live (branche `viewer-interactions-vi1`)

**Implémenté et vérifié statique** (commit `cd1c9fa`) :
- Backend : `sample_compiled_trajectories` accepte `moveTransform` —
  scale/yaw/pitch/roll/offset appliqués aux samples raw avant post-process,
  miroir exact du worker live (`move_transform` canonique exposé, origin=0,
  fade=1). La trajectoire d'un move stoppé reflète désormais le transform.
- Frontend : TrajectoryVisualization passe le transform de l'éditeur et
  compute le centroïde offline (`utils/offlineCentroid.ts` — module mutable).
- Render loop : sans positions live, handle positionné sur le centroïde
  offline ; sans référence → masqué (plus de mensonge spatial gelé) ;
  ligne companion masquée offline.
- Drag offline incrémental : `shift += delta` — PAS de forme absolue sur
  centroïde samplé (latence de re-sampling → erreur cumulative, analysé).
- 745/745 tests verts, tsc + clippy + fmt propres des deux crates.

**RESTE À FAIRE à la reprise — validation live bridge du scénario VI2** :
1. Rebuild bridge terminé ? (`cargo test --test dev_bridge --no-run` était
   en cours — vérifier, relancer : `--ignored --nocapture`, bind 127.0.0.1:4173)
2. Scénario : créer un slot via « + Move » + template (circle), NE PAS le
   jouer. Activer manipulate mode. Vérifier :
   - le handle apparaît au centroïde de la trajectoire offline (visible,
     pas gelé) — avant VI2 il était invisible/inerte dans ce cas
   - drag du handle → `useMoveEditorStore.current.offset_x/y` bouge et la
     trajectoire affichée se déplace après re-sample (~200ms debounce)
   - shift+drag → yaw → la trajectoire tourne visuellement
   - molette sur handle → scale → idem
   - jouer le move → le handle repasse en mode live sans saut aberrant
     (transition centroïde offline→live, risque identifié dans le plan)
3. Si la création de slot par UI est laborieuse : `window.__TAURI_INTERNALS__
   .invoke` est disponible dans le bridge — pilotage IPC direct possible.
4. Puis journal + push, et enchaîner sur UC1 « définir comme origine » ou VI3.

**VALIDATION LIVE BRIDGE — 5/5 PASS** (2026-12-04) :
| Test | Résultat |
|------|----------|
| V1 handle visible offline au centroïde | (0.02, 0, 0) — avant : invisible/inerte — PASS |
| V2 drag handle → offsets | magnitude 1.46 pour ~100px — PASS |
| V3 shift+drag → yaw | 45.0° exact (90px × 0.5°/px) — PASS |
| V4 transition offline→live au play | handle vivant, x/z continus — PASS |
| V5 stop → retour centroïde offline | (1.18, −0.01, −0.87) = offsets exactement — PASS |

**Bug trouvé PAR la validation** (et fixé) : le drag incrémental lisait
`animStoreRef.current` — un snapshot zustand du dernier render React.
Dans un drag, les move events se succèdent sans render intermédiaire :
chaque write repartait de la base stale au lieu d'accumuler — seul le
delta du dernier event survivait (~1/10 du geste, mesuré 0.19 au lieu
de 1.6). Fix : lecture fraîche `useMoveEditorStore.getState()` dans la
branche incrémentale. Leçon : le pattern ref-sur-getState() est sûr
pour les actions (stables) pas pour les valeurs dans un calcul
incrémental — la version live échappe au piège par writes absolus.

**Observation notée** : en live avec UNE seule track, le centroïde =
la position de l'objet — le handle suit l'objet sur sa boucle
(comportement live préexistant, hors scope VI2).

### UC1 — « définir comme origine » — DÉJÀ LIVRÉ, chaîne validée

Découverte en cours d'implémentation : l'entrée « Set origin here » du
menu contextuel objet existait déjà (commit `bb721d2` — U11, chaîne
`doSetTrackPosition` → `set_track_position`). La revue la proposait
sans savoir qu'elle avait atterri. Chaîne IPC validée en bridge :
write trackpos → relecture exacte. Le trou métier GRID est comblé —
reste hors scope de cette revue le geste de placement multiple
(pose capture existe déjà par ailleurs).

### VI3 — sélection visible + curseurs — PARTIEL (branche `viewer-interactions-vi1`)

**Constat d'inventaire** : la sélection objet était déjà visible dans la
scène (emissive `VIZ.obj.selected`, parité radar, subordonnée au hover)
— le trou était ailleurs.

**Livré** : curseurs-verbes — grabbing pendant un drag, grab sur objet
en manipulate, pointer en neutre, move sur zone. Consomme la détection
hover existante dans le bloc pointermove de Scene3D.

**Suite — deux pièces livrées** :
- **Sélection de zone visible** — `ZoneVisualization.tsx` : cran sélection
  (×3.7) entre édition (×4.5) et survol (×3) dans la hiérarchie d'opacité.
  Miroir du pattern hover éprouvé ; validation visuelle à la main rapide
  recommandée (créer une zone, la sélectionner).
- **Hint mode-aware** — `ViewerStatusBar` : la caméra unifiée VI1 est
  rappelée dans les hints manipulate/draw/assign (orbit alt/middle-drag,
  pan right-drag).

**RESTE** :
- **Curseur du handle** — non couvert (la détection hover ne raycast pas
  l'octaèdre) — grab/grabbing y serait le plus utile.
- **Validation browser du curseur incomplète** — logique tsc-vérifiée
  consommant hoveredEntity (machinerie éprouvée), mais le hover
  synthétique n'a pas été confirmé en bridge — valider à la main.

### VI4a — constantes unifiées — LIVRÉ (branche `viewer-interactions-vi1`)

`utils/interactionConstants.ts` — chaque seuil du viewer y vit désormais
nommé et justifié : `OBJ_PROXIMITY_PX` (40, cibles grosses éparses),
`CP_HIT_PX` (24, cibles petites denses — la distinction est légitime mais
doit être explicite), `DRAG_THRESHOLD_PX` (6, un seul seuil click-vs-drag).
Changement comportemental assumé : la dead-zone marquee du draw passe
de 4 à 6px — un seul geste humain, un seul seuil. 8 sites migrés.

### VI4c — sélection transverse — PHASE 1 LIVRÉE (branche `viewer-interactions-vi1`)

**Livré** — le cœur structural :
- **Sélection transverse** — manipSelection n'est plus purgée ni à la
  sortie de manipulate ni à cancelInteractionModes. Le même ensemble est
  désigné en neutre, en manipulate, au radar. Purge explicite seulement
  (clic à vide — convention CAD, déjà le comportement du marquee manipulate).
- **Convergence des gestes** — le tap neutre et le tap radar écrivent
  manipSelection (clic = remplacer, shift+clic = toggle) ; selectedObjIndex
  reste le concept orthogonal de récence inspector, comme spécifié.
- Test store : 3 cas de survie/purge (transverseSelection.test.ts).

**RESTE — phase 2** :
- **Marquee en mode neutre** — CONFLIT découvert : en neutre, left-drag =
  orbite OrbitControls stock. Le marquee exige soit la caméra unifiée en
  neutre aussi (orbit middle/alt partout — cohérent avec la doctrine VI1
  mais touche le chemin caméra principal), soit un autre déclencheur.
  Décision à prendre en connaissance — c'est le vrai enjeu phase 2.
- **Zones dans la sélection unifiée** — le modèle {objects, zones} complet :
  zones multi-sélectionnables, drag groupé incluant les zones.
- Migration des readers restants vers le modèle unifié (16 fichiers
  identifiés — selectedObjIndex/manipSelection/selectedZoneId).

### VI4c — phase 2 LIVRÉE : cinématique unifiée partout + marquee neutre

**Décision de design (utilisateur)** : « le plus cohérent et UX/UI
friendly » → la doctrine VI1 complétée. La caméra est infrastructurelle,
elle ne possède pas le bouton primaire — modèle Blender, référence
explicite de la revue.

**Livré** :
- **OrbitControls neutralisé** (`mouseButtons` null) — une seule voie
  cinématique dans toute l'app via useCameraGestures : orbite
  middle/alt+drag, pan right-drag, zoom molette natif. Le left-drag est
  libéré pour la désignation, en neutre aussi.
- **Marquee en mode neutre** — porté dans useSceneGestures (la couche
  transverse) : armé au down à vide, capture sans occlusion à la clôture,
  shift = union (modèle draw CP). Purge explicite au clic à vide.
- Hint neutre mis à jour : « drag: select · orbit: alt/middle-drag ·
  pan: right-drag · zoom: scroll ».

**Validation bridge** :
- orbite middle-drag en neutre : PASS (azimuth 0.644 → 0.068)
- marquee : s'arme et dessine son rectangle (div observé)
- capture : **PASS — 36 objets capturés** au marquee en neutre,
  highlight de sélection visible sur capture d'écran. Leçon de méthode :
  les échecs initiaux venaient de la surface — le bridge ouvre sur JEU
  où Scene3D est montée mais cachée ; les événements synthétiques
  tombaient sur un canvas invisible (rect sans rapport avec la scène).
  Validation correcte = surface ATELIER + screenshots systématiques.

**RESTE phase 3** : zones dans la sélection unifiée (multi-select +
drag groupé), migration des readers restants (16 fichiers).

### Correctifs retour utilisateur — compas unifié (validé)

Retour terrain : le drag du compas était mort en mode manipulate, et il
manquait la translation. Deux corrections :
- **Z-order** — le compas rendait AVANT SceneInteractionLayers (même
  z-overlay, l'ordre DOM décide) : les overlays de mode interceptaient
  ses événements. Re-monté APRÈS les layers — la navigation permanente
  reçoit ses events dans tous les modes. Validé bridge : orbite compas
  en manipulate PASS (azimuth 0.644 → 0.164).
- **Pan au right-drag** — la translation rejoint le gizmo : caméra ET
  target glissent dans le plan écran à l'échelle de la distance, même
  verbe/bouton que la scène. Validé : caméra et target déplacés de 1.156
  ensemble. Leçon de validation : re-naviguer après rebuild — un test
  sur JS périmé avait masqué le succès.

### Compas — planes de translation à la Blender (validé)

Retour utilisateur : le right-drag pan du gizmo était bloqué par le menu
contextuel — remplacé par le modèle Blender canonique : **trois planes
visibles** dans le compas (XY plateau, XZ, YZ), chacune colorée par
l'axe exclu. Left-drag sur une plane = translation contrainte à ce plan.
Itération terrain : planes **ancrées à l'origine** du gizmo (premier
coin au centre, comme le gizmo de Blender) + **highlight au survol**
(fill-opacity 0.22 → 0.55, affordance avant le geste). Validé bridge :
ancrage exact au centre, hover PASS, translation 0.81 conjointe, dérive
verticale nulle sur XY — contrainte plan exacte.

### VI4c — phase 3a : les zones rejoignent la sélection transverse

- **`zoneSelection: Set<string>`** — transverse, même grammaire que
  manipSelection (clic = remplacer, shift = toggle, purge au clic à
  vide sur les DEUX types). `selectedZoneId` reste la récence inspector.
  Pragmatique : set parallèle plutôt que renommage {objects,zones} —
  la migration des 16 fichiers readers reste la phase documentée.
- **Clic zone convergé** dans useSceneGestures.
- **Marquee neutre capture les zones** — projection du centre (sphere
  center / box midpoint, `zoneCenter` exporté de zoneMenuItems).
- **Rendu** — ZoneVisualization : membre de zoneSelection = même cran
  d'opacité que la récence (×3.7) — la sélection transverse est visible.

**RESTE phase 3b** : capture zones dans le marquee manipulate, drag
groupé incluant les zones sélectionnées (elles ont un centre — spec),
migration des readers vers le modèle unifié.

### VI5 — marquee radar — LIVRÉ

Drag à vide au radar = marquee multi-objets dans la sélection transverse
(la case libre de l'audit comblée — zéro conflit avec le throw qui exige
de saisir un objet). Coords viewBox directes — pas de projection caméra,
pas d'occlusion en 2D. Shift = union, tap à vide préservé (menu de vue
différé au relâchement sans drag, même pattern pending que le 3D).
**Validé bridge** : marquee radar capture 35 objets live (3 moves en jeu), du premier coup.

**RESTE VI5b** : drag maintenu sur objet = position manuelle (seuil
d'engagement distinct du fling par la vitesse — le gradient tap/drag/
fling de la partie 6). Non implémenté — le fling couvre le cas live et
la prudence live prime ; à faire si l'usage le demande.

### VI5 — validation visuelle en trois états + correctif rendu

L'analyse par screenshots (méthode exigée par l'utilisateur, à juste
titre — les probes numériques ne voient pas les états visuels) :

1. **Mid-drag** : le rectangle marquee est visible et correct (fill
   translucide, stroke accent) — validé en vue top du radar.
2. **Capture** : 8 objets dans le rectangle partiel — cohérent avec la
   zone couverte.
3. **Enseignement UX réel découvert** : un drag qui démarre dans un
   cluster dense d'objets (positions tenues agglutinées au bord du
   radar) est capturé par le pick de proximité (18 unités) — le marquee
   ne s'arme pas. Comportement correct par design (saisir un objet prime)
   mais à connaître : dans les scènes denses, le marquee s'arme depuis
   les zones vides — ce qui reste l'usage naturel.
4. **Correctif livré** : le radar ne rendait que la récence — les
   membres de manipSelection ont maintenant leur anneau (plus fin, même
   teinte, famille visuelle). Sans ça le marquee radar capturait dans
   l'invisible — violation VI3 trouvée par l'analyse d'écran.


---

## ÉTAT D'AVANCEMENT — point de sync (branche `viewer-interactions-vi1`, 22+ commits)

### Livré et validé

| Chantier | État | Validation |
|----------|------|-----------|
| **VI1** caméra unifiée + compas | ✅ | 7/7 tests bridge + correctifs terrain (z-order compas en modes, couleurs d'axes sémantiques) |
| **VI1b** planes de translation du compas | ✅ | modèle Blender — 3 planes ancrées à l'origine, colorées par l'axe exclu, highlight au survol, contrainte exacte (dérive verticale nulle) |
| **VI2** handle offline vivant | ✅ | 5/5 dont bug stale-zustand trouvé par la validation live |
| **UC1** définir comme origine | ✅ | existait (bb721d2) — chaîne IPC re-validée |
| **VI3** sélection visible + curseurs | ✅ | curseurs-verbes, sélection zone (cran ×3.7), hints mode-aware |
| **VI4a** constantes unifiées | ✅ | `interactionConstants.ts` — 8 sites migrés, dead-zone unifiée 6px |
| **VI4c ph1** sélection transverse | ✅ | survie aux modes, purge explicite seule, convergence tap neutre/radar — 3 tests store |
| **VI4c ph2** cinématique unifiée + marquee neutre | ✅ | OrbitControls neutralisé partout, orbite middle/alt, marquee capture 36 objets validé visuellement |
| **VI4c ph3a** zones dans la sélection | ✅ | zoneSelection transverse, clic convergé, marquee capture zones, rendu visible |
| **VI5** marquee radar | ✅ | capture 35 objets validée + rendu multi-sélection radar corrigé (trouvé par analyse d'écran) |
| **VI6** cohérence clic-droit | ✅ | clos par VI1 (delete CP au clavier) |
| **VI7** gizmo TransformControls | ✅ | validé live : translate→shiftX exact (0.83), rotate→yaw 38.5°, scale 1→0.69, switch W/E/R, marquee non armé pendant drag gizmo, macros visibles dans Move Transform |

### Reste à faire — dans l'ordre arrêté

1. **VI8 — projection ortho/perspective** · M — vraies vues ortho pour
   les snaps top/front/side (constat utilisateur : la parallaxe
   perspective révèle la 3e coordonnée lors d'une translation depuis
   une vue fixée). Zoom `camera.zoom`, toggle global, swap transparent
   pour le cameraRef partagé.
2. **VI4b — layers-verrous** · M — toggles de visibilité + état verrou ;
   le verrou décide ce que tap/marquee capturent. Adossé à la sélection
   transverse désormais existante.
3. **VI4c ph3b** — capture zones dans le marquee manipulate, drag
   groupé incluant les zones (elles ont un centre), migration des 16
   fichiers readers vers le modèle unifié {objects, zones}.
4. **VI5b** — drag maintenu sur objet au radar = position manuelle
   (différé par prudence live — à faire si l'usage le demande).
5. **Trajectoire nominale pour move sans track** · S — décision owner
   (2026-12) : un move à 0 track assigné doit quand même afficher sa
   trajectoire *nominale* — en atelier on règle la forme AVANT de la
   peupler. Le sampler actuel trace les positions des objets assignés ;
   implémenter en échantillonnant un objet virtuel de référence quand
   `trackIndices` est vide (backend `sample_compiled_trajectories` ou
   fallback frontend). À prendre avec le chantier VI8 ou seul.

### Leçons de méthode intégrées

- **Validation = probes numériques + screenshots des états** — l'analyse
  visuelle a trouvé deux bugs invisibles aux probes (sélection radar
  non rendue, inversion couleurs d'axes VI1).
- **Re-naviguer après rebuild** — un test sur JS périmé a masqué un
  succès (pan compas).
- **Surface importe** — le bridge ouvre sur JEU où Scene3D est cachée ;
  valider dans la surface pertinente.
- **Le bridge sert dist** — rebuild frontend obligatoire avant validation.
- **Module map cache les échecs** — si `import()` dynamique échoue une
  fois (race au démarrage du bridge), le navigateur cache l'échec pour
  la session : tout ré-import de la même URL rejette même après
  rétablissement. Contournement validation : cache-buster `?cb=`. Le
  `void import('./dev/e2eHooks')` de main.tsx n'a pas de retry — un
  échec transitoire = hooks absents pour toute la session.
- **Événements synthétiques ≠ vrais pointeurs** — trois pièges
  successifs ont masqué un feature qui marchait : `setPointerCapture`
  throw pour les pointerId synthétiques (aborte onPointerDown de
  TransformControls), `pointermove` exige `button: -1` (spec — le
  drag-move de TC early-return sinon), `pointerType` vide filtre le
  hover. Instrumenter avec les valeurs conformes spec, sinon on
  débugge son instrumentation, pas le produit.


---

## ⚠️ PIVOT OWNER (2026-12, en cours de branche) — la branche est une fausse bonne idée

**Verdict utilisateur** : « toute cette branche est une énorme fausse bonne
idée, il faut encore réfléchir l'UX/UI des viewers à partir de l'état
pré-branche ». L'implémentation VI1–VI7 — même techniquement validée — ne
constitue pas la bonne direction UX. Le point de repère redevient **l'état
pré-branche** (main `10d5f3c` / handover 2d), non le sommet de la branche.

### Ce que le pivot ne jette PAS

L'analyse reste valide et réutilisable : la matrice modes × contextes × types
× opérations, l'épreuve des use cases réels, le compromis console-vs-CAD, et
les leçons de méthode de validation. C'est la *direction d'implémentation*
(empilement modal + gizmo + marquee à la Blender) qui est remise en cause —
pas le diagnostic.

### Questions que la re-conception doit trancher

- Qu'est-ce qui, concrètement, a fait basculer le verdict (complexité
  perçue à l'usage ? modes trop nombreux ? gizmo inadapté au live ?
  perte de lisibilité du viewer ?) — à recueillir auprès de l'owner en
  début de session, verbatim si possible.
- Que garder de l'existant pré-branche (2a/2b/2c/2d étaient validés et
  utiles) vs que remettre en question ?
- Le viewer est-il un outil d'édition spatialisée ou une console de jeu
  avec feedback spatial ? La réponse structure tout le reste.

### État matériel au moment du pivot

- Branche `viewer-interactions-vi1` pushée jusqu'à `57c9fbd` (VI7 validé
  live) — non mergée, aucune pollution de main.
- Un commit supplémentaire non poussé au moment du verdict : fix
  swap-on-ready de TrajectoryVisualization (orthogonalement correct) +
  décision « trajectoire nominale sans track ».
- Ne pas merger la branche. La re-conception part de main.


### Précision owner (même session) — garder les modes

« Rien ne me va. Il faut GARDER les modes — revenir à l'état antérieur et
relancer la réflexion. » Le système de modes Select/Manipulate/Assign/Draw
est confirmé comme socle — il existait AVANT la branche (ViewerToolPalette)
et ne fait donc pas partie de ce qui est rejeté. Ce qui est rejeté : tout
ce que la branche a empilé PAR-DESSUS (gizmo TransformControls, marquee,
compas VI1, layers, curseurs-verbes…). L'état antérieur = **main actuel**
(2a/2b/2c/2d validés inclus) — la branche n'ayant jamais été mergée, il n'y
a rien à défaire, seulement à ne pas merger. La réflexion UX/UI des viewers
repart de là, en gardant les modes comme acquis et en questionnant le reste.
