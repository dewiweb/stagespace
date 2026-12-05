# Viewer interaction reboot — plan d'implémentation

Plan de travail vivant, compagnon de `viewer-interaction-reboot.md`
(le design arrêté). Chaque tranche y sera journalée au fil de
l'avancement. La méthodologie : `.devin/rules/ux-ui-methodologie.md`.

## La méthodologie arrêtée — quatre principes

1. **L'unité atomique est la tranche verticale cohérente** — chaque
   commit laisse le viewer dans un état auto-cohérent. Jamais de
   grammaire à moitié migrée *au sein d'un même contexte* (la
   coexistence transitoire spine-neutre / vieux-manipulate est
   assumée et bornée — voir ci-dessous).
2. **L'épine d'abord** — l'arbitrage par cible est le seul morceau
   qui doit remplacer l'ancien routage d'un coup ; tout le reste est
   additif par-dessus.
3. **Trois couches de validation honnêtes** — tests unitaires (la
   logique), événements synthétiques + bridge (le câblage),
   validation owner live (le ressenti — seul juge final). Jamais de
   « ça marche » sur les deux premières seules.
4. **Analyse d'erreur avant chaque tranche** — « quels slips cette
   mécanique permet-elle une fois branchée sur le réel ? »

## L'architecture réelle sur main — le diagnostic de départ

Le routage d'entrée actuel est **mode-routé** et binaire :

- `interactionModesSlice` — manipulate/assign/draw en exclusion
  mutuelle ; aucun mode actif = « neutre ».
- `useInteractionModes` — un interrupteur tout-ou-rien : mode actif →
  `OrbitControls.enabled = false` + canvas en `pointer-events: none`
  (l'overlay du mode capture tout) ; neutre → OrbitControls possède
  TOUT l'input. **Le neutre n'a aucune interaction contenu** — ni
  sélection, ni manipulation.
- `useManipulateMode` (555 lignes) — drag objets/handle/zones,
  marquee sur drag-à-vide, Shift+drag rotation, molette scale sur
  handle, orbite caméra par middle/alt — tout y est mélangé.
- `useScenePicking` — helpers raycast partagés (NDC→raycaster,
  pick avec fallback proximité, zoneIdAt) — réutilisables tels quels.

Le nouvel ordre est **cible-routé** : chaque pointer event est arbitré
par ce qu'il vise, dans tous les contextes. C'est exactement ce que
l'interrupteur binaire ne peut pas faire — d'où :

## Décision d'architecture — la caméra réimplémentée dans l'épine

`OrbitControls` est une porte binaire (activé il mange tout, désactivé
rien) — incompatible avec l'arbitrage par cible geste par geste. Les
hacks d'acheminement d'événements (mutation de `mouseButtons` en
capture-phase, resynthèse d'événements) sont fragiles et illisibles.
Les maths caméra sont petites et déjà à moitié présentes
(`dollyCamera` dans `utils/three`) : orbite sphérique autour de
`controls.target`, pan dans le plan écran, zoom en dolly.

**Décision : l'épine possède l'input entièrement** — picking au press,
arbitrage cible, dispatch contenu/caméra. OrbitControls est retiré du
neutre (la caméra manuelle le remplace). Risque assumé : perte du
damping (inertie) — le ressenti caméra est précisément ce que la
validation owner de la tranche 1 doit juger ; un damping maison est
ajoutable après coup.

Draw mode reste modal (studio spline — légitime) : l'épine ne s'y
substitue pas, mais le neutre/assign passent par elle.

## La coexistence transitoire, assumée et bornée

Pendant la migration : neutre = nouvelle grammaire (épine) ;
manipulate = vieille grammaire (marquee, zones, handle, rotation).
C'est une incohérence *entre contextes*, bornée dans le temps, et
strictement meilleure que l'existant (où le neutre est vide). Chaque
tranche transfère une capacité de manipulate vers l'épine ; la tranche
5 supprime le mode. Règle : **jamais deux arbitres pour le même
contexte** — l'épine ne partage le neutre avec rien.

## Les tranches

### Tranche 1 — l'épine + le noyau irréductible

Scope : machine d'arbitrage par cible + les gestes du noyau dans le
neutre : tap-objet sélectionne · Shift+tap toggle · tap-vide
désélectionne · drag-objet déplace (membre = groupe) · drag-vide
orbite · molette zoom. Explicitement PAS : marquee, pan, rotation,
échelle, zones, handle, refus-dit, press-and-hold.

Fichiers : nouveau `hooks/useInputSpine.ts` (wiring React) +
`utils/gestureSpine.ts` (machine à états pure — testable) +
`utils/cameraControl.ts` (orbite/pan/zoom manuels) +
`utils/__tests__/gestureSpine.test.ts` ; modifié `Scene3D.tsx` /
`SceneInteractionLayers.tsx` (wiring neutre), retrait OrbitControls du
neutre.

Tests : machine pure — transitions press/move/up × cible
(objet/vide) × seuil mort ; tap vs drag distingués ; groupe-membre.
Couverture des slips identifiés ci-dessous.

Analyse d'erreur préalable : (a) capture inverse — drag-vide devenu
drag-objet par accident de picking : le fallback proximité existant
doit être borné petit, sinon le vide n'existe plus ; (b) objets en
mouvement visés à la position d'affichage — viser une sphère qui
bouge : même réponse que l'existant (proximité bornée) ; (c) seuil
mort trop grand = taps perdus, trop petit = drags fantômes — la
constante existe déjà dans l'existant, la reprendre.

Gate : tests verts + build + bridge — puis validation owner live du
ressenti (caméra manuelle ! picking ! drag direct). **C'est le moment
décisif du projet** : si l'arbitrage par cible tient au ressenti, le
design est confirmé ; sinon on l'apprend avant d'avoir rien construit
dessus.

### Tranche 2 — le refus-dit

Curseur interdit au survol de park/freeze/psn + message transitoire à
la tentative + provenance lue dans objectStates. Petit, éprouve le
canal de feedback. Analyse d'erreur : le survol ne doit pas flicker
sur objets en mouvement rapide — throttle existant du hoveredEntity.

### Tranche 3 — marquee Shift+drag + algèbre de sélection complète

Marquee union depuis vide, accumulation Shift, capture selon les
règles arrêtées. Migration du rectangle existant hors de manipulate.
Analyse d'erreur : Shift lâché en cours de drag — le geste né sous
Shift reste marquee jusqu'au bout (l'identité du geste est figée au
seuil, pas re-arbitrée en vol).

### Tranche 4 — verbes à étendue + migration handle/zones

Ctrl+drag rotation (yaw, pivot centroïde/centre-trajectoire),
Alt+drag échelle, sur constellations d'objets et handle ; migration
du drag handle et du drag zone dans l'épine. Maths : rotation/échelle
de constellation = écriture coordonnée de positions manuelles ;
handle = macros move-transform existantes. Analyse d'erreur :
rotation live d'une formation audible — le feedback visuel en temps
réel est la protection (P5), pas de snap.

### Tranche 5 — palette réduite

Suppression de manipulate (plus rien n'en dépend), nettoyage
`interactionModesSlice`, overlays, wiring. Suppression nette de code —
la tranche la plus satisfaisante.

### Tranche 6 — press-and-hold en Jeu — LIVRÉE (6936f52)

Machine : `holdMs` au press (300 en Jeu, 0 ailleurs — surface lue dans
`useMoveEditorStore`). Les mouvements avant échéance sont absorbés ; à
l'armement la baseline se pose sur la position courante — jamais de
rattrapage brutal. Un geste absorbé relâché dans la fenêtre s'évapore
sans conséquence (ni drag ni tap). Presser longtemps puis bouger peu
arme d'emblée. Caméra/marquee/sélection jamais protégés. Feedback de
prise immédiat (P5) : `pressHoldObject` store + emissive drag — la
désignation précède la conséquence.

Validation live (browser intégré, timing réel) :
- drag rapide Jeu (~130ms) → absorbé, position intacte, pas de tap ✓
- pression 400ms + drag → armé, l'objet suit ✓
- tap Jeu → sélectionne ✓ · drag rapide atelier (~190ms) → immédiat ✓
- feedback visuel présent mais subtil — calibration owner à faire
  (emissive #446688, probablement trop faible pour le rôle : une prise
  accidentelle doit SAUTER AUX YEUX)

Écarts de harnais découverts (méthode) : les handlers sont React —
les événements synthétiques doivent être dispatchés sur le CANVAS
(dispatch sur window ne les atteint pas) ; le premier move après un
begin ne pose que la baseline (pas de déplacement) — un drag de test
exige ≥3 moves ; `setManualPosition` store est local-only (balayé à la
réconciliation ~2s) — le seeding passe par `__TAURI_INTERNALS__.invoke`.

**Reste validation owner** : ressenti des 300ms en conditions réelles
(objets en mouvement), force du feedback visuel.

### Tranche 6 — press-and-hold en Jeu

Armement ~300 ms du drag-objet sur la surface Jeu uniquement, feedback
de prise immédiat (P5). Surface lue dans le store. Analyse d'erreur :
press-and-hold + drag très rapide — le mouvement pendant la fenêtre
d'armement ne doit pas sauter au curseur à l'armement (l'objet suit à
partir de l'armement, sans rattrapage brutal : la position est
ré-échantillonnée, pas interpolée en arrière).

### Backend — chantiers indépendants (ordre libre)

- **fade-poursuite** : release d'override sur objet animé → fade vers
  la position live du mouvement, réévaluée par frame. Rust,
  merge/runtime — spécification dans le reboot doc partie 3.
- **handle offline (VI2)** : centroïde échantillonné offline quand le
  move est stoppé-édité — bugfix toujours pertinent.
- **trajectoire nominale sans tracks** : sampler un objet de référence
  virtuel quand le move n'a aucune track assignée (décision owner
  ancienne, non implémentée).
- **vérification swap-on-ready** : statut du fix de visibilité des
  trajectoires pendant drag — à vérifier dans l'historique puis en
  live.

## Journal des tranches

| Tranche | État | Notes |
|---|---|---|
| 1 — épine | **livrée — attend validation owner live** | machine 20/20 tests ; bridge : tap-select exclusif, shift+tap accumulation, invariant tap-vide, drag objet/vide, gestes morts confirmés morts |
| 2 — refus-dit | **livrée — attend validation owner live** | curseur not-allowed + drag refusé sans mouvement validés au bridge |
| 3 — marquee | **livrée — attend validation owner live** | union + accumulation validées au bridge |
| 4 — verbes à étendue | **livrée (4a/4b/4c/4d) — attend validation owner live** | validation numérique exacte 4c au bridge ; drag zone et proxy 4d non éprouvés en live |
| 5 — palette | **livrée** | manipulate supprimé, palette Select/Assign/Draw validée live |
| 6 — press-and-hold | **livrée** | validée live au timing réel — calibration feedback owner à faire |

## Journal — tranche 2 livrée (refus-dit)

- machine : cible objet porte `locked` — drag verrouillé → geste mort +
  effet `refused-object-drag` émis une fois au seuil ; taps inchangés
  (désigner n'est pas manipuler). 4 tests nouveaux (24/24 machine,
  769/769 frontend).
- hook : lock résolu au press depuis `objectStates` (park/freeze/psn),
  toast `#<track> parked — unpark first (right-click menu)` — dit la
  cause ET le chemin.
- curseur au survol (Scene3D, impératif — pas de re-render) :
  not-allowed sur verrouillé, grab sur manipulable/zone.
- validation bridge : curseur not-allowed confirmé au survol d'un objet
  parké · drag refusé sans mouvement (positions inchangées avant/pendant/
  après) · toast exact trouvé dans le DOM · tap sur objet parké sélectionne
  toujours. Nettoyage unpark+clearall après validation.
- limite honnête : curseur grabbing pendant le drag non implémenté
  (polish, pas requis par l'arrêté).

## Journal — tranche 3 livrée (marquee shift+drag, union)

- machine : void+shift (sans ctrl) → begin-marquee portant l'origine du
  press ; identité figée au seuil (shift lâché en vol ne re-arbitre pas
  — structurel, la machine ne lit jamais les modificateurs en vol).
  ctrl+shift+vide reste une case vide. 5 tests nouveaux (28/28 machine,
  773/773 frontend) — le test tranche-1 « shift+drag vide → mort »
  retiré comme obsolète, remplacé par la couverture marquee.
- hook : rectangle en div impérative (reprise exacte du pattern
  manipulate — zéro re-render), capture par projection écran des
  centres, sans occlusion (convention DCC), UNION dans manipSelection
  — la circularité est résolue par la famille accumulation (arrêté) ;
  cancel = jamais de capture.
- validation bridge : marquee large capture [5,6,7] · capture vide
  préserve la sélection (union avec vide) · marquee large suivant
  accumule [1,4] aux [5,6,7] existants — union confirmée · invariant
  tap-vide intact. Note : la capture teste le CENTRE projeté — un
  objet dont le centre est hors-rectangle mais la sphère de picking
  dedans n'est pas capturé (comportement correct, pas un bug).
- limite honnête : le marquee de manipulate coexiste encore (il mourra
  avec le mode en tranche 5) ; layers-filtre de capture = futur.

## Journal — tranche 4b livrée (drag handle translation + centroïde union)

- machine : nouvelle cible `{ kind: 'handle' }` — priorité de picking sur
  les objets, tap inerte (le handle est un instrument, pas un noun ;
  surtout pas de désélection de la formation), drag plain →
  `begin-handle-drag`. `alt` entre dans la capture des modificateurs :
  ctrl/shift/alt+drag handle et alt+drag objet sont des cases vides en
  4b, jamais des translations accidentelles. 4 tests nouveaux/adaptés
  (32/32 machine).
- hook (`useInputSpine`) : drag handle sur plan horizontal à la hauteur
  courante, delta incrémental — reprendre le handle ne ramène pas la
  formation à l'origine. Le `slotId` est figé au début du geste. Écriture
  par `applyFormationShiftDelta` : `setSlotMacros` per-move (live push
  `set_move_macro` throttlé + persistance) puis re-sync de la projection
  `current` de l'inspector — pas de double `update_animation_state`.
  Helper couvert par 4 tests unitaires (accumulation, slot inconnu,
  NaN refusé).
- manipulate legacy : le shift+drag rotation est retiré (conflit direct
  avec la nouvelle grammaire) et la translation handle y est branchée
  sur le même helper per-move — les anciennes macros GLOBALES ne sont
  plus réécrites par ce geste. Le scroll-scale legacy reste en place
  jusqu'à 4c (coexistence transitoire assumée).
- **VI2 corrigé** — centroïde du handle = même union que la visibilité :
  positions live filtrées aux tracks du slot désigné quand il joue (plus
  le centroïde de TOUS les moves mergés), sampling offline du graphe
  édité quand il est stoppé. Le sampling reste actif même trajectoires
  masquées : le centroïde est une donnée de la formation, pas un ornement.
- backend : `TrajectorySampler::offline_with_macros` (rust-engines) +
  paramètre `moveTransform` de `sample_compiled_trajectories` — la forme
  offline porte scale/shift/rotation per-move du slot (le slot est la
  source de vérité, pas la projection inspector). Test rust de régression
  sur la chaîne scale+shift.
- validation bridge (vite dev + dev-bridge headless, 2026-12-04) :
  drag handle offline écrit `shiftX/shiftY` et sync l'inspector · second
  drag accumule sans reset · IPC direct : même graphe samplé avec
  shift(2,3,4) → delta exact [2,3,4] sur tous les points · avec deux
  formations live écartées, le handle reste centré sur la formation
  désignée (filtrage live confirmé visuellement) · drag live écrit et
  translate la formation en jeu · trajectoires masquées + move stoppé :
  le handle reste positionné et suit encore le drag.
- vérifications : rust-engines 615/615 (+1 ignored) · tauri 148/148 ·
  frontend 781/781 · clippy/fmt/tsc/build verts.
- limite honnête : le resampling offline est debouncé — pendant un drag
  offline continu le chemin dessiné se resynchronise après la fin du
  geste (le handle suit dès le sample ; pas de feedback à 60fps du
  tracé). 4c (ctrl/alt rotation/échelle) et 4d/e restent à faire.

## Journal — tranche 4d livrée (proxy trajectoire au tap)

- machine : nouvelle cible `{ kind: 'trajectory'; owner }` — owner brut
  (`slot:<id>` offline, `movement:<id>` live), la machine ne connaît pas
  le store. Tap → `designate-formation` quel que soit le modificateur
  (comme le tap-zone) ; drag = case vide — la manipulation passe par le
  handle une fois la formation désignée (la trajectoire n'est pas un
  noun, taxonomie arrêtée). 4 tests nouveaux (53/53 machine).
- hook : picking ligne avec `raycaster.params.Line.threshold = 0.15`
  (unités monde, borné petit — même discipline que la proximité objet
  pour que le vide existe). Priorité : handle > objet > trajectoire >
  zone > vide — la trajectoire passe AVANT la zone parce qu'une zone
  englobante la masquerait sinon (l'arrêté « objet, trajectoire, vide »
  du dossier datait d'avant la migration des zones ; la place exacte de
  la zone est un jugement de mise en œuvre, à trancher au ressenti).
  Résolution `movement:` → le slot qui possède le movement, `slot:` →
  direct ; orphelin = no-op. `selectSlotForEditing` — même verbe que
  la désignation setlist, aucune divergence possible.
- au passage : test 4b `formationDrag` adapté à la signature 3 axes de
  afaec5c (le commit amont avait laissé la suite rouge — shiftZ entré
  dans le retour du helper ; couverture de la hauteur ajoutée).
- limite honnête : **pas de validation bridge** — le picking d'une ligne
  fine au seuil monde 0.15 est une question de ressenti (zoom avant/
  arrière change la densité écran du seuil) ; validation owner requise,
  seuil à calibrer. Ligne en mouvement : le raycast vise la position
  affichée de la frame courante, comme pour les objets.

## Dossier d'implémentation — tranche 4 (cartographie faite, à exploiter)

Constats de la fouille (session tranches 1-3) — points d'ancrage réels :

- **`editingSlotId` existe déjà** dans useGraphStore — la désignation
  de formation a une base store. Vérifier qui l'écrit aujourd'hui
  (clic setlist ?) et le brancher comme désignation-noun du neutre :
  slot désigné = formation saisie, handle visible. Désignation par
  proxy trajectoire (acté owner) = écrire editingSlotId au tap sur la
  ligne de trajectoire.
- **handle = THREE.Mesh** créé par `useManipulateHandle({ sceneRef,
  manipulateMode })` (components/viewer3d/Scene3D.tsx ligne ~122) —
  visibilité actuellement gatée sur manipulateMode : découpler, gater
  sur editingSlotId != null à la place.
- **position du handle mise à jour dans le render loop** ligne ~698-710
  de useRenderLoop.ts — le gate manipulateMode y est aussi à migrer.
  ATTENTION au chantier VI2 toujours ouvert : centroïde offline cassé
  quand le move est stoppé — le fix est dans le périmètre de cette
  tranche, ne pas le zapper.
- **drag handle existant** dans useManipulateMode.ts (draggingHandle,
  intersectObject(handleRef) au press, maths de translation vers les
  macros) — À MIGRER tel quel dans l'épine, ne pas réinventer. Voir
  aussi : rotation = shift+drag et scale = scroll dans l'ANCIENNE
  grammaire — ne pas survivre, remplacées par Ctrl+drag/Alt+drag
  (arrêté). Note : dans la nouvelle grammaire shift+drag = marquee,
  l'ancien shift+drag rotation est en conflit direct — migration
  obligatoire, pas optionnelle.
- **machine** : nouveau kind de cible `{ kind: 'handle' }` — le picking
  du handle prime sur les objets (il est un instrument, saisir la
  formation passe par lui). Drag handle → translation (macros
  move-transform shift, backend existant depuis 0.8.0). Ctrl+drag
  handle → rotation (yaw, pivot centre-trajectoire). Alt+drag handle
  → échelle. Constellations d'objets : même couple Ctrl/Alt avec
  pivot centroïde — écriture coordonnée de positions manuelles.
- **ordre de sous-tranches proposé** (chacune committable verte) :
  4a désignation + handle visible/positionné en neutre (sans drag) →
  4b drag handle translation → 4c Ctrl/Alt+drag rotation/échelle
  (handle puis constellations) → 4d proxy trajectoire au tap →
  4e drag zone migré. La tranche 5 (mort de manipulate) devient
  possible après 4e.
- **picking trajectoire** : raycaster.params.Line.threshold pour les
  lignes three.js — priorité de recouvrement actée : objet d'abord,
  trajectoire ensuite, vide après.

## Journal — cartographie tranche 4c/5 (reprise)

**Constat bloquant pour la tranche 5** : le préalable « plus rien ne
dépend de manipulate » n'est PAS rempli — la tranche 4c n'existe pas.
`useManipulateMode.ts` (511 lignes) possède encore :

1. **Zone drag** — translation du centre sur plan face caméra à hauteur
   de zone, throttle 30Hz, `updateZone` (même géométrie que l'ancien
   zoneEditMode).
2. **Zone scroll-resize** — molette au-dessus d'une zone = resize
   (deltaY < 0 = agrandir).
3. **Scroll-scale legacy du handle** — conservé « jusqu'à 4c »
   (journal 4b, coexistence transitoire).

Déjà migré dans l'épine (4a/4b) : drag objets, handle translation
formation (`applyFormationShiftDelta` + centroïde union VI2 corrigé),
shift+drag rotation legacy retiré. La machine a déjà la cible
`{ kind: 'zone' }` (tap-select unitaire) — le drag zone n'y est pas.

**Tranche 4c à faire** : migrer zone drag + zone scroll-resize +
handle scroll-scale dans l'épine (verbs à étendue du plan tranche 4 :
ctrl+drag rotation, alt+drag échelle — à vérifier si déjà couverts par
les verbes à étendue livrés ou si c'est ça 4c). Analyse d'erreur requise
avant implémentation (méthodologie). Ensuite seulement la tranche 5
(suppression manipulate) est débloquée.

**Validation propriétaire en attente** (seul juge final, méthodologie) :
T2 refus-dit et T4 rotation/échelle formation + drag handle — mécanique
testée (781/781 tests) mais ressenti live non validé. Validé en live
par ailleurs : tap sélectionne, drag-vide orbite, tap-vide désélectionne,
drag-objet déplace, marquee shift+drag (29 objets capturés).

## Journal — tranche 4c livrée (verbes à étendue + drag zone)

- machine : ctrl+drag = rotation yaw, alt+drag = échelle — polymorphes
  formation/constellation. objet seul = case vide (pas de pivot).
  drag zone = translation (grammaire partagée). resize/rotation zone
  à la souris = question gelée, non migrée — mourra avec manipulate.
  inMultiSelection résolu au press. 41/41 tests machine.
- écriture formation : helpers rotation/échelle — slot source de vérité,
  clamp échelle [0.1, 4] comme l'Inspector. Constellation : baseline
  figée, écriture absolue — pas de dérive. Capture en positions
  manuelles (sémantique arrêtée).
- validation live numérique exacte : rotation constellation 37.5°
  uniforme (8 membres, spread 0), échelle constellation ×1.284 =
  exp(50px×0.005) au millième, rotation formation Δyaw +37.5° exact,
  échelle formation ×1.221 exact. Visuel : le cercle vertical pivote
  comme une porte, handle visible sous désignation.
- mapping retenu (à juger au ressenti owner) : rotation = horizontal
  0.5°/px, échelle = vertical exponentiel 0.005/px (haut = grandir).
  PAS d'angulation autour du pivot projeté — linéaire simple, le
  signe de la rotation reste à confirmer au ressenti.
- NON validé live : drag zone (création de zone indisponible dans le
  bridge headless — validation owner requise), alt+drag sur objet
  hors-multi = mort (couvert machine).
- molette : zoom uniforme déjà en place dans l'épine — le scroll-scale
  legacy et le resize-zone-au-scroll meurent avec manipulate (tranche 5).

## Journal — tranche 5 livrée (suppression de manipulate)

- Préalable vérifié et comblé par 4c : zones migrées, verbes à étendue
  dans l'épine. Scroll-scale et resize-zone-scroll NON migrés par
  décision de grammaire (molette = zoom uniforme ; échelle = alt+drag ;
  resize zone = Inspector, question gelée).
- Découverte en chemin : la toolbar gatiait Transform/LIVE/Clear
  overrides sur le mode — migration au neutre (hors draw) plutôt que
  suppression, le neutre étant le contexte de manipulation.
- draggingSetRef : Scene3D propriétaire, épine unique écrivain.
- Zéro référence test au mode — suppression sans toucher aux tests.
- Validé live : palette 3 outils, gestes du neutre en régime,
  affordances migrées. Reste la validation owner au ressenti — en
  particulier le signe de rotation (0.5°/px horizontal) et le mapping
  vertical de l'échelle, jamais encore éprouvés à la main.
### Backend — fade-poursuite — LIVRÉ (tests 52/52 merge_runtime)

Chantier de sémantique backend du reboot (spec doc part. 3) : au release
d'un override sur objet animé, l'objet rejoignait le mouvement **en snap**
— discontinuité de position instantanée (P4 violé : le danger n'est
jamais l'action, c'est la discontinuité).

Implémentation (`merge_runtime`) :
- `release_fades` — état transitoire de transition, PAS un override :
  invisible de la vérité backend `manual_positions` (le frontend ne le
  voit jamais comme reprise), injecté dans la copie frame-locale seule
- seed au `clear_manual_position` **uniquement si un move actif couvre
  l'objet** — sur objet idle pas de cible mouvante, comportement inchangé
- interpolation vers la position LIVE réévaluée chaque frame (le nageur
  rejoint le courant), easing smoothstep — vélocité nulle aux deux bords
- convergence exacte : à p=1 l'objet coïncide avec la cible live, la
  reprise du mouvement est continue
- durée `RELEASE_FADE_SECS = 1.0` — curseur unique, tuning owner possible
- annulations : re-saisie (`set_manual_position`) tue le fade
  instantanément ; une position manuelle réelle prime le fade à chaque
  frame (park/throw/regrab couverts structurellement) ; clear-all/panic
  = instantané, pas de fade (sémantique d'urgence préservée) ; cible
  morte mi-fade (move arrêté) → sémantiques normales (revert/hold)

Tests d'intégration (writer à cible mouvante 1 m/s, sampling 60 ms) :
- continuité prouvée — jump max borné là où le snap ferait ~3 m/frame
- départ doux : à +100 ms l'objet est encore près de la position relâchée
- convergence vers la cible qui a continué d'avancer pendant le fade
- pas de seed sans move couvrant · re-saisie annule le fade

**Validation owner à faire** : le ressenti du 1 s en conditions réelles
(release bouton / Ctrl+tap) — trop long = objet en roue libre, trop court
= on sent le rappel. Le bridge doit être reconstruit (changement Rust).
### Backend — vérification swap-on-ready — fix IMPLÉMENTÉ (absent avant)

L'archéologie a tranché : le fix n'existait pas. La passe de sampling
purgeait les lignes AVANT l'invoke async — pendant un drag de handle
continu, les trajectoires clignotaient et ne revenaient qu'après le
geste (limite honnête du journal 4b, maintenant levée). Swap-on-ready :
construction locale puis purge de l'ancienne génération uniquement
quand la nouvelle est complète. 806/806 tests. **Validation owner** :
drag continu du handle — le chemin suit en léger retard au lieu de
clignoter.

### Bilan des chantiers backend du plan

| Chantier | État |
|---|---|
| fade-poursuite | ✅ livré + validé live (la glisse frame par frame) |
| handle offline (VI2) | ✅ corrigé en 4b — validation owner du ressenti |
| swap-on-ready | ✅ implémenté — validation owner du non-clignotement |
| trajectoire nominale sans tracks | ✅ livré — validation owner (pointillés gris, move sans assignation) |

### Backend — trajectoire nominale — LIVRÉE

Objet de référence virtuel (track 0) au sampling offline quand le move
n'a aucune track assignée — la forme existe avant l'assignation. Rendu
en pointillés blanc désaturé pour la distinguer des corps réels. Les 4
chantiers backend du plan sont maintenant tous livrés — reste la
validation owner de chacun au ressenti.

## Arrêté owner 5 déc. (soir) — D2 rouvert puis tranché : handle à facettes (option A)

L'éprouvé live a tué l'armement ctrl/alt de la tranche 4c : alt+drag est
mangé par le window manager Linux, ctrl+drag est le pan caméra. La palette
de boutons radio a été rejetée comme « un système de modes en costume ».
Analyse exhaustive des six sources d'arbitrage du verbe (A cible géométrique,
B armement clavier momentané, C canal souris — mort loi 1, D indirect
Inspector, E forme du geste, F séquence). **Arrêté : option A — handle à
facettes** (corps=translation, anneau=rotation, extrémités=échelle) ; B jugé
trop complexe ; D filet de précision acquis. Ce n'est pas le gizmo permanent
rejeté : le handle n'existe que lorsqu'une étendue est désignée.
**Unification** : toute étendue saisissable expose son isobarycentre — le
marquee fait apparaître l'octaèdre au barycentre de la sélection ; formation
et constellation partagent la même grammaire. Machine/maths de 4c réutilisées,
seul l'armement migre (picking corps/anneau/extrémités à venir).

### Journal 5 déc. (soir) — centroïde de constellation livré (745ef9c)

Première étape de l'unification arrêtée : le marquee (≥2 membres) expose
l'octaèdre cyan au barycentre de la sélection — positionné chaque frame à
la moyenne des meshes membres, visible seulement tant que la sélection
vit. Drag = translation rigide de la constellation (plan face caméra,
delta uniforme, positions manuelles — géométrie éprouvée du drag objet).
Machine : cible centroid, tap instrument stérile (comme le handle).
813/813 tests. Reste : facettes rotation/échelle (arrêté option A),
validation live du drag zone, curseurs press-hold/fade à l'usage.

### Journal 5 déc. (nuit) — handle à facettes CONFIRMÉ + analyse comparative Holophonix

Éprouvé owner : « gardons ce que nous avons » — la voie handle-à-facettes
est confirmée comme grammaire définitive des verbes à étendue. Itération
livrée : géométrie agrandie (anneau blanc cassé neutre r0.5, boutons ±0.68)
+ mesure POLAIRE (rotation = angle du pointeur autour du pivot projeté,
échelle = ratio radial borné) — une seule géométrie mentale référée au pivot.

Analyse Holophonix (docs officielles) — convergences : gizmo conditionnel
non-permanent, barycentre de sélection recalculé live comme référence par
défaut, marquee+shift. Divergences assumées : eux = modes Move/Rotate/Scale
par clic-droit (géométrie riche par verbe, un seul visible à la fois) ;
nous = facettes simultanées (zéro roundtrip, géométrie minimale par verbe).
Différence structurelle majeure : leurs objets sont statiques — press-hold,
fade-poursuite et manipulation dans le flux n'existent pas chez eux ; notre
grammaire live est sans précédent, les principes seuls gouvernent. Leur
cercle jaune plan-de-vue et leurs arrangements (ligne/arc/sphère avec
preview-avant-commit) notés comme territoires futurs possibles.

Reste : retrait des règles ctrl/alt transitoires de la machine (cases
mortes sous Linux), calibration éprouvé (signe rotation, sensibilités),
validation drag zone + tap trajectoire.
