# Design note CO0 — Chantier CONSOLE : le workflow cue lumière

*Décision owner 1er déc. 2026 — adopter le modèle du workflow console
lumière. Exploration du code complète, D1–D6 arrêtées avec l'owner
(modèle console réel — programmer + trois modes de capture).
Remplace la sémantique `live_only` (voir §3).*

## 1. La décision et ses trois piliers

Le modèle console lumière transposé à la composition spatiale :

1. **Inspection a posteriori** — voir le contenu de ce qui a été
   enregistré dans une cue (aujourd'hui une boîte noire)
2. **Extraction de composants** — copier des parties d'une cue vers
   l'état live, une autre cue, ou comme entités autonomes
3. **Recall partiel** — rappeler un sous-ensemble (catégories affinées
   au composant, tracks sélectionnées)

## 2. Le sort de la déclaration à la création — zéro paperasse

La discussion de design (1er déc.) a établi :

- **L'intention n'est pas inférable** — aucun signal observable (créé
  pendant le jeu, touché récemment, surface d'origine) ne distingue
  fiablement partition vs busking. Une inference qui se trompe est un
  mensonge d'interface — contraire à la doctrine Q1 (WYSIWYG canonique).
- **La question n'est pas auto vs manuel mais OÙ vit la décision dans
  le temps.** La création est le pire moment (on ne sait pas encore).
  Les moments naturels : le recall (protection), la capture (tri).
- **Protection au recall** — le modèle console réel : *toucher = tenir*.
  Un état visible et explicite, relâché par un acte délibéré — jamais
  de fenêtre de récence (invention heuristique abandonnée — un état,
  pas une durée). Déjà à moitié présent : les positions manuelles.
- **Durée par géographie** — la couche Live est un ENDROIT visible
  (section du panneau, teinte viewer), pas une métadonnée cachée.
  Transfert par geste (drag), pas par checkbox. Référence console :
  les playbacks sont physiquement séparés de la cue stack.
- **Intention au moment de la capture** — la capture est déjà un acte
  délibéré : c'est là que le tri se fait (capture-time review CO5).

| Mécanisme | Ancien (`live_only`) | Nouveau (CONSOLE) |
|---|---|---|
| Déclaration à la création | checkbox invisible | — rien |
| Protection au recall | manuelle | toucher = tenir (état, jamais de timer) |
| Tri à la capture | implicite par flag | moment délibéré visible |
| Intervention longue | flag caché | couche Live géographique |

## 3. Les propositions de design (D1–D6 — à valider owner)

### D1 — Le composant extractible = l'entité typée à identité stable

La granularité naturelle existe déjà dans le modèle — pas à inventer :

| Composant | Identité | Note |
|---|---|---|
| un move | `MoveSnapshot.id` (+ nom) | self-contained — graphe, tracks, loop, end/anchor, macros |
| une zone | `Zone.id` + nom (Z1) | adressable `zone:<name>:` — la migration a payé |
| une modulation | id + nom | même dette technique payée |
| les positions d'une track | object_index | composant fin — « juste la position du soliste » |
| les canaux d'une track | object_index | idem |
| le graphe global / signal / macros / osc_mappings | le snapshot entier | indivisibles — ce SONT chacun une seule chose |

Sous-découper une zone (un seul canal) ou un move (un seul paramètre) :
**non-goal** — la valeur ne justifie pas l'explosion combinatoire de l'UI.
Le composant est l'entité qu'un opérateur nommerait en une phrase.

### D2 — Recall partiel : la sélection est un triplet catégories × tracks × composants

L'infrastructure existe déjà dans les DEUX sens — vérifié au code :
- `CueScope` (8 flags) filtre par catégorie au recall Tracking
- `track_indices` filtre par track — à la capture (`scoped()`) et en germe au recall

CO3 = unifier et exposer : depuis l'inspecteur de cue (CO1), sélectionner
des composants → « recall la sélection ». Sémantique proposée :
- recall partiel = recall Tracking dynamique — ne touche que ce qui est
  sélectionné, jamais de kill de moves non concernés
- le crossfade de l'output layer (existant) s'applique tel quel — il
  blende positions/canaux/zones/macros quelle que soit la sélection
- les moves ne sont concernés que si explicitement sélectionnés —
  un recall partiel ne tue jamais

Le scope 8 flags reste le réglage *persisté* de la cue (sa définition en
setlist) ; la sélection composants est l'opération *ponctuelle* de
l'opérateur. Les deux composent sans se concurrencer — exactement comme
une console : la cue a son contenu, l'opérateur a sa sélection au moment T.

### D3 — La couche Live = le programmer généralisé *(corrigé — modèle console réel)*

**Ce que font réellement les consoles (grandMA, ETC, Hog)** : dès que
l'opérateur touche un paramètre, il entre dans le *programmer* / devient
*manual*. Cet état **domine la playback toujours** — une cue go applique
ses valeurs sauf là où le programmer tient. Pas de timer, pas d'heuristique :
un état visible (canaux rouges sur ETC), relâché uniquement par un acte
explicite (`Clear` / `Sneak`). **Il n'existe aucune distinction entre
« entité de la partition en cours d'édition » et « entité live » — toucher
= rendre manuel, point.**

**Ce modèle est déjà à moitié dans STAGESPACE** : les positions manuelles
(objet draggé → `manual`, dominant les moves jusqu'à `clear` explicite)
sont exactement le programmer, et park la version renforcée. Le chantier
généralise ce modèle des positions aux zones et modulations.

**La sémantique arrêtée :**

- **Toucher = tenir** — toute écriture opérateur (slider inspector, drag
  3D, création) met l'entité dans l'état *tenue*. Une entité créée live
  naît tenue.
- **Tenue = domine les recalls** — un recall ne l'écrase pas, quel que
  soit le mode (Full/Tracking). Pas de fenêtre de récence — la récence
  était une invention heuristique, abandonnée : un état, pas une durée.
- **Libération explicite seulement** — release par entité + release-all.
  Libérer ne détruit rien : l'entité reste où elle est mais redevient
  vulnérable au prochain recall (la partition reprend ses droits).
- **Visibilité totale (WYSIWYG)** — section « programmer » du panneau,
  teinte viewer distincte, badge rows. On sait toujours ce qu'on tient.
- **panic** : aucune protection — panic est souverain, tout meurt
  (cohérent avec le bypass end_mode existant).
- **load show** : nouveau document — tout meurt.
- **capture** : entrer dans la partition relâche implicitement — la
  protection devient l'affaire de la cue.

### D4 — Capture et update : la boîte à outils complète *(décision owner)*

Le console-flow bottom-up ET le snapshot documentaire top-down coexistent,
plus le filtre catégories — **et l'update, l'opération de maintenance des
cues existantes, distincte du store qui crée** :

| Opération | Cible | Contenu | Flux |
|---|---|---|---|
| **Store** | cue **nouvelle** | le programmer — les entités **tenues** (ce que l'opérateur a touché), rien d'autre | composition live : « je sculpte puis j'enregistre ce que j'ai sculpté » — le flux console pur |
| **Capture par scope** | cue nouvelle | l'état complet **filtré par catégories** (les 8 flags : moves/channels/positions/zones/graphes/macros/mappings) | capture ciblée — « juste les zones de cet état » |
| **Capture complète** | cue nouvelle | l'état runtime complet (comportement actuel conservé) | snapshot documentaire : « cet état est bon, figeons tout » |
| **Update par scope** | cue **existante** | l'état courant **réinjecté dans la cue, filtré par catégories** — seules les catégories choisies sont rafraîchies | maintenance : « la cue 5 est bonne sauf les positions — je règle les positions, j'update positions » |
| **Update complète** | cue existante | l'état courant réinjecté dans toutes les catégories | « cette cue doit refléter exactement l'état actuel » |

**Sémantique de l'update proposée** : pour chaque catégorie scopée, le
contenu de la cue est **remplacé par l'état courant de cette catégorie** —
rafraîchissement et ajout confondus (les entités nouvelles entrent, les
absentes sortent — la cue reflète l'état, point). C'est la seule sémantique
non bureaucratique : pas de diff interactif, pas de questions. Ce qui n'est
pas scopé n'est pas touché — une mise à jour zones ne change pas les moves.

**Cible de l'update** : la cue courante par défaut (la dernière rappelée/
armée — le flux console : tu es dans la cue, tu l'ajustes, tu updates) ;
sélection explicite d'une autre cue possible.

Le tri capture n'a pas besoin d'une revue bureaucratique — il est
**structurel** : le mode choisi est le tri. Sur console c'est pareil :
Store n'enregistre que le programmer par construction. L'UI devient le
choix de l'opération (store/update) × mode (scope/complète) avec les flags
de catégories, remplaçant le formulaire actuel à taille unique.

### D5 — Migration `live_only`

Phase dev, pas de rétrocompat : au load, les entités `live_only: true`
sont versées dans la couche Live — comportement équivalent (non capturées,
survivent aux recalls) avec la nouvelle visibilité. Le champ est retiré
du modèle une fois la migration écrite.

### D6 — Réconciliation lifecycle avec F3 (vélocités inertielles)

Table unique — les deux chantiers partagent les mêmes événements :

| Événement | Positions (existant) | Vélocités F3 | Couche Live |
|---|---|---|---|
| panic | origines, end_mode bypassé | reset à zéro | meurt — aucune protection |
| recall cue | snapshot restauré | reset — reconstruction déterministe | tenues dominent — jamais écrasées |
| entité tenue au recall | inchangée | **inchangée aussi** — tenue = propriété opérateur totale | — |
| reprise opérateur (manual/park) | effets exclus | reset vélocité (pas d'inertie fantôme) | — |
| end: hold | gel en place | reset — hold = gel pas glisse | — |
| load show | reset total | reset total | meurt |

Point de cohérence majeur : une entité protégée garde position ET
vélocité — la protection est la propriété opérateur complète, pas un
patchwork par canal.

## 4. Inventaire existant — le modèle de données (exploration 1er déc.)

**La cue est déjà un snapshot complet** — `rust-engines/src/cuelist.rs` :

| Champ | Contenu | Composant extractible ? |
|---|---|---|
| `graph` | sub-graph du move principal (legacy — pré-multi-moves) | oui |
| `moves: Vec<MoveSnapshot>` | snapshot complet de chaque move actif (sub-graph, tracks, loop…) — assez pour recréer seul | **oui — le composant move** |
| `zones: Option<Vec<Zone>>` | zones P4 complètes | **oui — par zone (id+nom Z1)** |
| `channel_modulations` | règles P2 | oui — par modulation |
| `object_channels` | object_index → SpatialChannels ; None = ne pas toucher, Some = restaurer exactement | par track |
| `manual_positions` | object_index → xyz | par track |
| `macros` / `spatial_macros` | globales + radius/height | un composant |
| `global_graph` / `signal_graph` | pipelines post-process + modulation | un composant chacun |
| `osc_mappings` | mappings OSC IN | un composant |
| `per_track_depths` | pour node PerTrackDepth | par track |
| `active_move_ids` | ids au store — recall désactive les non-listés | (mécanisme, pas composant) |
| `track_indices` | tracks ciblées (vide = toutes) | le filtre recall partiel existe en germe |

**`CueScope` — 8 flags** : moves, channels, positions, zones, global_graph,
signal_graph, macros, osc_mappings. `scope=false` → catégorie non touchée
au recall — **le recall partiel par catégorie existe déjà** ; CO3 = l'affiner
au composant/track + l'exposer.

**`CueMode`** : Full = snapshot complet ; Tracking = incrémental (moves non
listés tournent encore, merge/no-kill).

**Constat majeur** : les composants existent déjà comme champs typés avec
identités stables (zones id+nom depuis Z1, modulations id+nom, moves).
CO1/CO2/CO3 sont de la lecture/sélection/copie sur une structure riche —
pas de migration de modèle nécessaire. Le chantier est plus léger que prévu.

## 4b. Chemin de capture et recall — l'existant (vérifié au code)

**Capture (`store_cue`)** : vérité runtime backend — object_channels,
modulations, zones, depths, osc_mappings + MoveSnapshot complet par move
(graphe, signal, tracks, loop, end/anchor, animation_state, fades,
macros worker hot-swappées incluses). Filtrage `live_only` actuel aux
lignes zones/modulations — à remplacer par la couche.

**Recall (`recall_cue_inner`)** : sophistiqué — versioning schema,
anti-concurrence (RAII), panic-beat abort, suppression OSC proportionnelle
au fade, **crossfade de l'output layer from→Live déjà implémenté** (le
merge blende pendant le recall — le recall partiel en hérite gratis),
compile fail-fast avant side effects, signal graph reset explicite,
kill moves non listés en Full seulement.

## 5. Plan d'implémentation proposé (rappel roadmap)

| # | Contenu | Base existante |
|---|---|---|
| CO1 | Inspection du contenu des cues — surface de lecture structurée | le modèle est riche et typé — c'est une surface de lecture, pas de l'architecture |
| CO4 | Couche Live — protection auto, géographie visible, migration flag | merge a déjà les filtres ; le sticky editing existe |
| CO3 | Recall partiel composants | scope + track_indices + crossfade — l'infrastructure est là |
| CO2 | Extraction — copier composants entre cues/live | lecture + écriture par les chemins IPC existants |
| CO5 | Capture ×3 + update ×2 — Store/scope/complète + update scope/complète | store_cue existe — update = réinjection scopée dans une cue existante, nouveau chemin |

## 6. Journal d'implémentation

### CO4a–CO4d livrés *(8 déc.)* — le programmer existe, la visibilité reste partielle

**Ce qui est en place et testé :**

- **`held` remplace `live_only`** sur `Zone` et `ChannelModulation`
  (rust-engines). Migration des shows existants par alias serde
  (`#[serde(default, alias = "live_only")]`) — testé
  (`test_live_only_alias_migrates_to_held`) : un .hfg d'avant CO4 voit
  ses interventions migrer vers l'état tenu, comportement équivalent
  à la promesse D5 avec un mécanisme plus simple (pas de conversion
  au load — l'alias fait le travail structurellement).
- **Toucher = tenir** — `ZoneParams`/`ModulationParams` portent
  `hold: Option<bool>` défaut true : toute écriture opérateur IPC
  (création, update inspector) tient l'entité. Les chemins machine
  passent explicitement `hold: false` — le replay au load de show
  (persistenceSlice) est corrigé, sans quoi toutes les zones
  restaurées naîtraient tenues et bloqueraient les recalls suivants.
  L'automation score écrit directement au merge runtime — jamais
  tenue, correct par construction.
- **Dominance au recall** — les ids tenus sont skippés à la
  réinjection (pattern park : `add_zone` empile sans dédupliquer,
  le skip est la seule protection). Testé :
  `test_held_zone_dominates_reinjection_no_stacking` et son pendant
  modulation — la version tenue survit, la version snapshot du même
  id n'est PAS empilée, l'état tenu est préservé.
- **Capture relâche** — `store_cue` strip les flags `held` dans le
  snapshot (la partition ne porte jamais d'état opérateur) puis
  appelle `release_all_held` : entrer dans la partition relâche le
  programmer, exactement le flux Store console.
- **Release explicite** — IPC `release_zone` / `release_modulation` /
  `release_all_held`. Release ≠ destruction : l'entité survit,
  vulnérable au prochain recall.
- **Panic** — souverain, aucune protection (inchangé, cohérent avec
  le bypass end_mode).

**Décision consciente — collision de nom `held` :** le merge runtime a
un `held_positions` préexistant pour les positions end:hold (« l'objet
reste où le move l'a laissé »). Les deux concepts sont distincts —
mémoire éphémère de fin de move vs état programmer — mais le nommage
se chevauche. Accepté comme collision type-scopée tolérable
(`Zone.held` vs `merge.held_positions` ne vivent pas dans le même
scope) plutôt que de renommer un concept end:hold stabilisé et
documenté dans AGENTS.md. Si la confusion devient réelle en usage,
le renommage du côté end:hold (`rest_positions` ou similaire) sera
le chantier d'une heure — pas l'inverse.

### CO4e livrée *(8 déc., même journée)* — la visibilité totale

- **Barre programmer** en tête du panneau Spatial FX — visible
  uniquement quand le programmer n'est pas vide (son absence est
  l'état nominal). Chips par entité tenue avec release unitaire au
  clic + « release all » — le Clear de la console.
- **Badges rows** — puce orange « held » sur les rows zones et
  modulations des listes.
- **Teinte viewer** — les zones tenues se rendent en orange warning
  (`VIZ.zoneHeld`) au lieu du cyan contenu de scène : l'état tenu est
  visible dans la scène elle-même, le « rouge manuel » des consoles
  adapté à la palette.
- **Inspector** — badge + bouton release (livré avec CO4d).
- **Réactivité** — les actions release passent par le slice
  (`releaseZone`/`releaseModulation`/`releaseAllHeld` → invoke +
  refreshSpatialFx) ; `storeCue` rafraîchit le panneau FX après
  capture puisque la capture relâche tout côté backend.
  `store_score_cue` n'en a pas besoin — il capture la partition, pas
  l'état opérateur.

**CO4 est clos.** Le programmer existe, domine, se voit et se relâche —
zéro déclaration, zéro heuristique. Le chantier continue avec CO1
(inspection des cues) qui donnera sa surface à CO2/CO3, puis CO5
(les trois modes de capture + update) où le programmer trouvera son
rôle de source du Store.

**Vérifications :** 614/614 engines, 133/133 backend (dont 4 nouveaux
tests recall/capture/release), 700/700 frontend, clippy/fmt/tsc verts.

### CO1 livré *(1er déc.)* — l'inspection dans l'inspector, « armer = examiner »

*(journal écrit a posteriori — le commit `3f51744` avait manqué la règle
doc-du-repo, réparé ici dans le commit CO3)*

- **`CueContents`** — composant de lecture pure partagé : moves (nom,
  tracks, loop/fades, macros non-défaut), zones (descripteurs du panneau
  FX), modulations, positions (conversion obj→track opérateur), canaux
  objets, présence des graphes, exclusions de scope. Aucune section vide —
  une cue partielle se lit comme telle.
- **`CueInspector`** keyed sur `armedCueId` — la correction de doctrine
  majeure du chantier : la première itération n'avait que l'expansion
  inline dans la cuelist, inventant un *deuxième modèle d'examen* contre
  la doctrine sélection→inspector établie par le chantier zones. La
  question de l'owner (« pourquoi pas dans l'inspector ? ») a révélé la
  divergence et le design correct est apparu : **armer une cue EST le
  geste d'examen console** — il révèle déjà les fantômes d'audition, la
  surface d'inspection complète naturellement le geste dans l'inspector.
- **Hiérarchie de l'inspector** — édition zone > édition slot > **cue
  armée** > transform global. L'édition active gagne toujours sur
  l'examen ; le contexte cue refait surface quand l'édition se ferme.
- **L'expansion inline survit** comme quick-peek — la conduite n'a pas
  d'inspector, et la comparaison côte-à-côte de deux cues n'existe que
  là. Les deux surfaces rendent le même composant, zéro duplication.

### CO3 livré *(1er déc.)* — le recall partiel par composants

**Backend — `recall_cue_partial(cue, selection)`**, chemin dédié (pas une
variante du recall complet — les sémantiques sont structurellement
différentes) :

- **`PartialRecallSelection`** — listes d'identités par catégorie
  (move/zone/modulation ids, objets positions/canaux) + bools pour les
  indivisibles (macros, graphes). Liste vide = catégorie non touchée.
- **Upsert pur, jamais de clear** — la différence structurelle avec le
  recall Tracking, qui reste un remplacement par catégorie
  (`clear_zones_keep_held` puis réinjection). Ici : zone sélectionnée
  existante = update in place par id (`update_zone_by_id`), absente =
  add ; modulation idem via recherche d'index par id (l'upsert est le
  seul chemin correct — `add_*` empile sans déduplication) ; positions/
  canaux écrits par objet sélectionné uniquement. **Une zone live hors
  sélection survit** — testé explicitement, c'est la sémantique D2
  fondatrice.
- **Jamais de kill** — un move sélectionné absent/mort est spawné
  (chemin `spawn_move_for_recall` partagé avec le recall complet) ;
  déjà running il continue. Rien d'autre n'est touché. C'est le
  « dynamic Tracking » de D2, littéralement.
- **La dominance programmer s'applique aussi au partiel** — décision
  de cohérence documentée : même sélectionnée explicitement, une zone/
  modulation tenue n'est PAS écrasée. Pas d'exception invisible au
  modèle console — l'opérateur qui veut la version cue relâche d'abord,
  et les badges tenue lui expliquent pourquoi « rien ne s'est passé ».
- **Mêmes gardes que le recall complet** — anti-concurrence, veto panic,
  suppression OSC IN, crossfade output-layer sur la fade de la cue
  (le fondu gratis annoncé par l'inventaire, confirmé).

**Frontend — la workbench** : le `CueInspector` (CO1) devient la surface
de sélection annoncée — `CueContents` accepte une prop `selection`
(présente = rows cliquables avec checkboxes à clés stables `move:<id>`,
`zone:<id>`, `pos:<obj>`… ; absente = pure lecture pour le quick-peek).
Barre d'action en pied : compteur + « recall selection » + clear. La
sélection est un état d'examen **transitoire et local** — réinitialisée
au changement de cue, jamais persistée : une sélection n'est pas de la
donnée de show. `recallCuePartial` dans le store est un geste
chirurgical, pas une exécution de show : pas de pre_wait/follow/timers,
pas d'avancement de `currentCueIndex`, la cue reste armée — l'examen
continue, on itère composant par composant.

**Vérifications :** 138/138 backend (+5 tests CO3 : upsert-sans-clear,
update-in-place, dominance, positions filtrées, no-op vide), 713/713
frontend (+3 tests mode sélection + 5 CO1 existants), tsc/fmt verts.
Validation live dev-bridge : sélection → recall → seules les entités
choisies appliquées, le reste intact, teintes correctes.

### Migration des contrôles et du radar + champs Blender *(1er déc.)* — la doctrine appliquée partout, un design-system naissant

Suite à deux remarques owner successives : les contrôles d'édition des
paramètres de la cue ET le mini radar d'audition vivaient dans les rows
de la cuelist — la même divergence que CO1 avait corrigée pour l'examen,
appliquée aux *paramètres* et à *l'audition visuelle*. Puis : le layout
dispersait label et input plusieurs par ligne, et les inputs HTML natifs
étaient en-deçà du niveau professionnel visé — direction arrêtée :
**le design des champs de Blender, partout** (décision owner explicite :
« à implémenter partout où on a des sliders et des inputs »).

**La migration.** L'inspector est la surface d'examen ET d'édition de
la cue armée — radar d'audition en tête, puis les propriétés. La row
redevient navigation/exécution pure — les paramètres y restent en
readouts compacts : on lit dans la liste, on édite dans l'inspector.
Aucune perte en conduite (radar propre U3). Réactivité corrigée :
le radar de row lisait les positions émises non-réactivement.

**Le design-system Blender — `ui/NumField`, `ui/TextField`, `ui/SelectField`.**
Le geste fondamental : le champ EST le contrôle, unifié — drag
horizontal = scrub (1px = 1 step ; Shift = ×0.1 fin ; Ctrl = snapping
10×step) avec pointer capture ; clic sans drag (< 3px) = édition ;
◂ ▸ au survol ; fill proportionnel pour les bornés ; flèches clavier
au focus. Nullable : « — », scrub part de 0, saisie vide = null.
Commit au blur/Enter — jamais de re-render par frappe en live.

**Layout : une ligne par contrôle** — label à gauche, champ pleine
largeur, empilement vertical : l'inspecteur se lit comme un panneau de
propriétés Blender.

**Rollout app-wide — exécuté** (décision owner : « partout où on a
des sliders et des inputs ») :

1. **`Slider` réimplémenté sur NumField** — l'API historique survit
   (label/layout/tone/unit/live/decimals), les 8 surfaces consommatrices
   (Inspector, macros, MovesTable, GlobalTransformSurface, ZoneInspector,
   LiveDrawer, ParamInput, AudioModControls) héritent du design Blender
   sans modification. `editable` est déprécié — le champ est toujours
   éditable au clic. Contrat préservé : saisie au-delà du max autorisée
   (soft-bound Blender : le max contraint le scrub, pas la saisie).
2. **Les 4 `type="range"` locaux migrés** — ScoreTransport (hauteur de
   lanes), SettingsModal (reality strength), TrackGrid (depth mini),
   GestureStrip (compresseur spatial — wide strip = grande course de
   scrub, le geste performance par excellence).
3. **Les `type="number"` continus migrés** — ScorePoseEditor (axes xyz
   : drag horizontal = l'objet glisse sur l'axe, geste position
   naturel), PosesPanel/PosePadWall (goto duration), LiveDrawer et
   ScoreClipParams (anchor target, timings s↔ms, vélocités de throw),
   ScoreTransport (durée, bounds in/out), la fade de capture de la
   cuelist, ParamInput non-borné. Les patterns key-reset/blur-commit
   disparaissent — NumField contrôlé rend la valeur externe vérité à
   tout instant.
4. **Décision de design documentée — ce qui ne migre PAS** : les ports
   et identifiants numériques (SettingsModal OSC/PSN) restent des inputs
   texte — ce ne sont pas des grandeurs continues, le scrub n'y a pas
   de sens même dans Blender (qui utilise des champs texte pour les
   identifiants). De même les selects à comportement spécial du canvas
   de nodes (blur-on-enter pour rendre le focus au canvas) gardent leur
   mécanique.

**Vérifications rollout :** suite complète verte (tests uiKit réécrits
pour la sémantique Blender, tests ScorePoseEditor adaptés au modèle
clic→édition — le polyfill PointerEvent jsdom est documenté dans les
deux suites), tsc/lint verts.

### CO2 livré *(1er déc.)* — l'extraction : même sélection, autre verbe

**La découverte architecturale qui a simplifié le chantier** : la cuelist
vit entièrement côté frontend (le recall reçoit la cue complète en
paramètre — le backend n'en garde pas de copie). Deux des trois
destinations d'extraction sont donc de la chirurgie de données frontend
pure, sans aucun IPC nouveau.

**Les trois destinations et leurs sémantiques distinctes** — l'extraction
n'est pas un recall par un autre nom, chaque destination a sa vérité :

- **→ live** (`extract_cue_to_live`, backend) : placement chirurgical
  **instantané** (pas de crossfade — le fondu exécuté est le territoire
  du recall) et **tenu** (toucher = tenir : l'opérateur qui place est
  propriétaire, les entités naissent held). **Pas de dominance** —
  différence fondatrice avec le recall : écraser une entité tenue du
  même id EST l'intention déclarée de l'extraction, l'extraction est
  elle-même le toucher. Couvre zones/modulations/positions/canaux/macros.
- **→ moves library** (frontend pur) : un MoveSnapshot figé dans une cue
  redevient un MoveSlot autonome — graphe complet, macros, loop/fades/
  end/anchor copiés, nom dédupliqué par suffixe. C'est la destination la
  plus précieuse : les moves capturés dans les cues redeviennent
  éditables et rejouables hors de toute cue.
- **→ cue** (frontend pur) : chirurgie de données — merge immutable des
  composants sélectionnés dans une autre cue (`mergeCueComponents`).
  Upsert par id stable (zones/modulations/moves), merge par objet
  (positions/canaux), remplacement en bloc pour les catégories
  (macros/graphes). Copier du contenu entre cues ne demande plus de
  passer par le live.

**Moves exclus du live** — un move live est de l'exécution (spawn), pas
du placement. La destination d'extraction d'un move est la library.
**Graphes exclus du live** — hot-swapper un graphe est une
reconfiguration, territoire du recall ; vers une cue ils se copient
(chirurgie). Les exclusions sont déclarées dans le tooltip de l'action —
pas de drop silencieux.

**UI** — la barre de sélection de la workbench gagne une rangée :
`extract [destination ▾] [extract]` — une ligne, le pattern une-ligne-
par-contrôle. Recall applique (exécution fondue), extract copie (données)
— même sélection, deux verbes.

**Vérifications :** 3 tests backend (placement tenu, écrasement du même
id = le toucher, jamais de spawn), 6 tests frontend (merge immutable,
upsert, déduplication de nom). 141/141 backend, 722/722 frontend.

### Superposition par récence *(2 déc.)* — l'inspector suit le dernier geste délibéré

**Correction de doctrine majeure** — constat utilisateur : slot
sélectionné dans Moves, puis cue armée dans Cues → l'inspector restait
piégé sur le move. La priorité statique initiale (« l'édition gagne
toujours », `!editingSlotId && armedCueId`) protégeait le travail en
cours mais ignorait le geste délibéré d'examen — armer une cue EST une
intention d'inspection, pas un bruit de fond.

**La doctrine arrêtée — superposition par récence** : le DERNIER geste
délibéré (clic zone dans FX, clic move dans Moves, cue armée dans Cues)
gagne l'inspector. Les contextes dessous ne sont JAMAIS détruits —
l'édition du slot, la sélection de la zone survivent intactes ; fermer
le contexte supérieur (× de la zone, désarmement de la cue) fait
refaire surface le contexte actif le plus récent dessous. Une pile de
superposition implicite émerge de l'ordre de récence, sans aucune
machine à états.

**Mécanisme** — un compteur monotone partagé cross-stores
(`utils/inspectSeq.ts`) : chaque geste prend un numéro unique dans son
setter (`setEditingZoneId`, `selectSlotForEditing`, `armCue` — les
trois gestes délibérés). `pickInspectorContext` — fonction pure testée
(6 tests : le scénario utilisateur exact, l'inverse, les refontes de
surface, les restaurations sans geste) — choisit le contexte actif le
plus récent ; à numéros nuls égaux (état restauré, aucun geste), la
priorité fixe zone > cue > slot préserve les surfaces d'édition.
Armer via OSC (`/stagespace/cue/arm`) passe par le même setter — même
geste, même récence, cohérence du modèle.

**Validé en live** — le cycle exact : clic slot (move editor) → armer
cue (CueInspector prend la surface) → désarmer (le move editor refait
surface, édition intacte).

### PoseInspector livré *(2 déc.)* — la pose sort de la boîte noire, quatrième contexte de récence

**Analyse owner-validée** — la doctrine « l'inspector sert les entités,
pas les tabs » départage les surfaces restantes : Poses = le vrai trou
(une pose capturée était exactement la boîte noire qu'était une cue
avant CO1 — positions, goto, morph invisibles et inéditables) ;
modulations dans FX = trou différé (rows en lecture seule — les rendre
éditables demande un nouveau chemin IPC d'update, chantier séparé) ;
Rec/Log = légitimement rien (télécommande de transport / journal
éphémère — pas de la donnée de show, pas d'entités identifiées).

**Livré** — `PoseInspector` : positions par track en NumFields Blender
(édition directe x/y/z par ligne), ajout/retrait de track, pattern
dirty/save-revert exactement comme le ScorePoseEditor — la table
d'édition est d'ailleurs le même composant partagé extrait
(`components/pose/`) consommé par les deux surfaces, zéro duplication.
Les actions d'exécution (snap/goto/morph) et les paramètres goto restent
dans les rows et la barre du panel — doctrine tranchée dans le code :
l'inspector est examen et édition, pas exécution. Le mécanisme de récence était générique par construction :
la pose devient le quatrième contexte (`selectPose` prend son numéro,
`pickInspectorContext` à quatre entrées, 14 tests).

**Validé en live** — le cycle complet honnête : positions placées
(`/stagespace/trackpos` via le bridge), capture par l'UI (« Pose
'test-inspect' captured — 3 tracks »), clic sur la row → l'inspector
affiche la pose avec ses positions exactes en champs éditables, les
fantômes cibles apparaissent dans le viewer ; armer une cue reprend la
surface (récence croisée cross-stores — la compétition testée en
unitaire confirmée en réel).

### ZoneInspector aligné *(2 déc.)* — le design Blender atteint le dernier inspecteur

**Constat owner** — le ZoneInspector était resté au design d'avant le
rollout : il portait son propre `NumField` local (input brut à commit,
sans scrub ni fill), des `<select>` natifs chromés, des vec3 empilés —
le wrapper Slider repensé n'y suffisait pas parce que le composant
n'utilisait pas que des sliders.

**Réécriture de la couche visuelle** — la logique write-through
(patch optimiste + push debouncé 100ms) est inchangée ; seule la couche
de présentation migre : une ligne par contrôle (label uppercase 9px à
gauche, champ pleine largeur), `NumField`/`SelectField`/`TextField` du
design-system partout — center/min/max et directions en triples x/y/z
scrubbables sur une ligne (drag horizontal = translation sur l'axe),
radius/falloff/strength/drag en champs bornés à fill proportionnel,
canaux une ligne par canal. Le scrub émettant en continu emprunte
exactement le chemin des anciens drags de slider — le debounce existant
absorbe sans adaptation.

**Validé en live** — sphere wind-hall : shape/center/radius/falloff en
rows Blender, sélection de l'effet wind committe end-to-end (badge de
section, champs conditionnels, la row du panel reflète `wind=1` — le
write-through round-trippe), et l'édition marque la zone held dans le
programmer, conforme à la doctrine toucher = tenir.

### Headers d'inspectors unifiés *(2 déc.)* — type, nom cliquable, ×

**Décision owner** — uniformisation des en-têtes en reprenant les
bonnes idées de chacun : `[TYPE] [nom — clic pour renommer] [meta]
[badges…] [×]`. Le composant partagé `ui/InspectorHeader` :

- type uppercase coloré par famille (cue=conduite, zone=modulation,
  pose=accent, move=live)
- le nom est le texte du header — le CLIC passe en édition inline
  (Enter/blur commit, Esc annule) : plus aucun champ « name » dans le
  corps des inspectors, le header EST le champ de nom
- badges spécifiques en slot (armed de la cue, on/off de la zone,
  LIVE/PREVIEW du move — déplacé depuis la row du sélecteur, il décrit
  l'objet pas le sélecteur)
- × à droite partout — nouveau geste pour le move (désélection →
  Global), homogène avec zone/cue/pose

**Renommage des poses** — le nom est la clé backend : `renamePose`
composite save-nouveau + delete-ancien (jamais l'inverse : une
interruption laisse une copie, pas une perte), collision refusée. Move
et zone renommaient déjà, la cue aussi — l'uniformisation n'a exigé
aucun nouveau chemin IPC.

**Validé en live** — clic sur le nom de la zone → édition inline,
Enter committe end-to-end. 730/730 tests.

### CO5 en cours *(2 déc.)* — décisions de mise en œuvre

**Store — lecture B retenue (arbitrage owner)** : le programmer contient
les entités à flag `held` (zones, modulations) + les positions manuelles
(touchées par nature) + **les moves en jeu** — sur une console réelle le
move en jeu EST dans le programmer par construction, le tweak live ou
pas. Les catégories sans sémantique tenue (channels, macros globales,
graphes, mappings) n'entrent pas dans un Store. Lecture A (strict flag)
écartée comme inutilisable en pratique, C (held sur moves) écartée comme
surcoût sans gain réel.

**Architecture** — même découverte qu'à CO2 : la cuelist vit au frontend,
`store_cue` retourne le snapshot. Donc : capture-scope = filtrage de la
capture par les flags (le scope existe dans la requête, jamais appliqué
hors Tracking — extension) ; update = capture + merge par catégorie
FRONTEND dans la cue existante (precedent `mergeCueComponents`). Le
piège : `store_cue` relâche le programmer (`release_all_held` — correct
pour Store, faux pour les captures d'update) → extraction d'un chemin de
capture paramétré (`release` flag).

### CO5 livré *(2 déc.)* — la boîte à outils capture/update complète

**Backend** (`d944a83`) — la capture paramétrée : `capture_scoped` étend
le filtrage catégories à tous les modes (avant : Tracking seul) ;
`held_only` implémente le Store lecture B ; `release` paramétré — la
capture d'update ne relâche pas le programmer. `store_cue` extrait en
`_inner` testable. 5 tests backend (146/146).

**Frontend** — la barre de capture de la cuelist devient le choix de
l'opération (D4 : « le mode choisi est le tri ») : un SelectField à 5
entrées — capture complète / capture par scope / ★ store (programmer)
/ update / update full — puis name/fade/bouton contextuel. Les flags
de catégories n'apparaissent que pour les opérations scopées, en
checkboxes compactes. Release=true pour toute création de cue (flux
historique inchangé), false pour l'update.

**Update — frontend pur** comme anticipé (même découverte qu'à CO2) :
`store_cue` est en réalité capture_state — il retourne le snapshot sans
le persister ; l'update récolte les catégories et jette l'enveloppe.
`mergeCaptureIntoCue` — pour chaque catégorie scopée le contenu est
remplacé par l'état courant (ajout et rafraîchissement confondus, pas
de diff interactif) ; l'identité de la cue (id, nom, n°, fade, mode,
timing) intégralement préservée — l'update rafraîchit du contenu,
jamais de la métadonnée opérateur. Cible par défaut : la cue armée,
sinon la courante — « tu es dans la cue, tu l'ajustes, tu updates ».
Toast de retour avec les catégories rafraîchies. 5 tests purs (735/735).

### Validation e2e live *(2 déc., soir)* — en cours, un bug attrapé

Validation end-to-end dans le navigateur-bridge, méthode : pilotage de
l'UI réelle (SelectField, checkboxes, boutons) + inspection du
localStorage `stagespace-cuelist` + vérification des flags `held`
backend via `/invoke list_zones`.

**TEST 1 — Store : validé intégralement.** Terrain : zone tenue +
zone libre. Le Store capture UNIQUEMENT la zone tenue (strippée de son
flag), exclut la libre, exclut channels/mappings (pas de sémantique
tenue), et **relâche le programmer** — les deux zones ressortent
`held=false` du backend.

**TEST 2 — capture par scope : validé, après correction d'un vrai
bug.** Premier essai : les catégories décochées étaient PRÉSENTES dans
la cue — les checkboxes de scope n'avaient jamais été branchées dans
la requête (le scope hardcodé all-true d'origine survivait dans
`CuelistPanel`). Les tests unitaires ne pouvaient pas le voir — le
wiring n'existe pas dans les fonctions pures. **Troisième fois de la
session que la validation live attrape ce que les tests ne voient
pas** (après l'enregistrement du handler CO2 et le strip des
positions) — la doctrine est confirmée une fois de plus. Fix : les
flags cochés deviennent le scope de la requête. Re-test : cue zones-
seul correcte — les deux zones présentes (la capture scopée n'est pas
filtrée tenue, contrairement au Store), toutes catégories décochées
null, scope enregistré cohérent avec le contenu.

**TEST 3 — update : partiellement validé, anomalie ouverte.** Le merge
est correct — la cue cible voit ses zones remplacées par l'état courant
(3 zones dont la nouvelle `e2e-third`), identité intégralement
préservée (nom, fade 0.5, id), catégories hors scope intactes, toast
confirmé. MAIS : la zone sonde `e2e-third` a DISPARU du backend après
l'update — la propriété « update ne relâche pas le programmer » n'a
donc pas pu être confirmée. Élimination en l'état :
- la capture backend directe `store_cue release=false` est INNOCENTE
  (sonde `e2e-probe` créée puis capturée : survit, `held=true`)
- arm/disarm de la cue est innocent (sonde survit)
- le frontend update (capture + merge local + `updateCue`) ne contient
  aucun appel destructeur

**Suspect non exploré** — le rafraîchissement des ghosts de la cue
armée : si l'aperçu des zones passe par une injection backend avec
nettoyage, le cleanup pourrait emporter des zones live. À investiguer
en priorité — si confirmé, c'est un bug majeur (les ghosts détruisent
l'état live). Sinon : reproduire la disparition pas à pas (créer la
zone, puis vérifier `list_zones` après CHAQUE geste de la séquence).

### Validation e2e — complétée *(3 déc.)* — CO5 entièrement validé

Reprise de la matrice dans le navigateur-bridge, sonde tenue
(`e2e-sonde`, `held=true`) comme témoin du programmer :

**TEST 3 — update : validé intégralement.** Reproduction propre :
arm + update scopé zones — la sonde survit et **reste `held=true`
pendant tout le cycle** : la propriété « update ne relâche pas le
programmer » est confirmée en vrai. Merge correct : les zones de la
cue sont REMPLACÉES par l'état courant (preuve de remplacement, pas
d'union — les anciennes zones absentes du live disparaissent de la
cue), fade/id/nom préservés.

**Anomalie de la veille : NON REPRODUCTIBLE — close en watch item.**
Reproduction avec terrain fidèle (deux zones libres + sonde tenue,
overlap cue/backend comme hier) : toutes les zones survivent à
l'update, surveillance à t+0/2/5/10s. Élimination exhaustive :
- la capture backend directe `release=false` est innocente (prouvé)
- l'arm/disarm est innocent (prouvé)
- les ghosts de cue armée sont du rendu SVG pur — zéro injection
  backend, et ne rendent même pas les zones (éliminé statiquement)
- tous les chemins backend de suppression de zones sont des IPC
  explicites (`remove_zone`, `clear_zones`, recall, chargement de
  show) — aucun nettoyage automatique n'existe
L'hypothèse résiduelle : une interaction avec l'état multiplement
rechargé de la page d'hier (plusieurs builds successifs), ou un
geste de la séquence originale non reproduit. Si la disparition se
reproduit un jour, instrumenter alors — les chemins destructeurs
sont peu nombreux et fermés.

**TEST 4 — upd full : validé.** Le toast énumère les 8 catégories
rafraîchies (« moves, channels, positions, zones, global_graph,
signal_graph, macros, osc_mappings ») — la différence avec l'update
scopé (« zones ») est visible dans la surface produit. La sonde
reste tenue : release=false pour les deux opérations d'update.

**TEST 5 — capture simple : validé, release confirmé dans l'autre
sens.** Après la capture, la sonde passe **`held=false`** — la
création relâche le programmer (flux console historique), jamais
l'update. Le paramètre release est validé dans les deux directions
end-to-end. La cue créée porte le nom saisi, capture complète.

**Matrice finale CO5 : Store ✓ / capture scope ✓ / update ✓ /
upd full ✓ / capture simple ✓** — la boîte à outils D4 est validée
de bout en bout. **Le chantier CONSOLE est clos, validation
comprise.** Reste le stock normal : ModulationInspector.

### ModulationInspector *(3 déc.)* — le dernier trou de l'inspector comblé

Les rows modulation du panneau FX étaient en lecture seule — le seul
type d'entité sélectionnable sans surface d'édition. Le trou était
transverse : aucun chemin IPC d'update n'existait côté backend.

**Backend** — `update_channel_modulation`, calqué sur `update_zone` :
édition par identité stable (`update_modulation_by_id` nouveau dans le
runtime — édition en place, les autres règles ne dérivent pas),
identité imposée par l'adresse, builder `build_modulation` extrait et
partagé add/update (un seul endroit connaît la validation). Toucher =
tenir : l'édition marque la modulation tenue sauf `hold: false`
explicite — doctrine console inchangée.

**Frontend** — `ModulationInspector`, clone disciplinaire du
ZoneInspector : write-through optimiste + push debouncé 100ms, une
ligne par contrôle (source/channel en SelectField, scale/offset/min/
max en NumField scrubbables, min/max nullable = borne absente),
listener x/y/z visible seulement pour la source angvel (conditionnel
comme le formulaire de création), badge held en header, warning « no
name — no score » (les courbes adressent les modulations par nom).
Namespace boundary respectée : le champ track parle track_id, la
conversion vers obj_index passe par la mapping courante — jamais
d'arithmétique ±1.

**La modulation = 5e contexte de récence** — zone et modulation (deux
entités du même tab FX) en compétition par récence pure, sans
exclusion mutuelle : fermer l'une fait refaire surface l'autre. Rows
cliquables dans le panneau, × remove en stopPropagation.

**Validé en live end-to-end** — modulation créée libre par IPC, clic
row → inspector ouvert, édition du scale 0.5 → 0.85 → 0.62 : la row du
panneau suit en temps réel (round-trip re-list), le backend porte la
valeur. Et la validation a attrapé un **quatrième bug** de la session
que les tests ne voyaient pas : le helper `modulationToParamsFull`
re-transmettait `hold: mod.held` — l'édition d'une modulation née
libre la laissait libre, neutralisant « toucher = tenir ». Le même
geste sur une zone tenait correctement parce que `zoneToParamsFull`
omet `hold` — le défaut backend (`unwrap_or(true)`) applique la
doctrine. Alignement : le helper n'envoie plus `hold` — l'édition
opérateur tient toujours, le release reste un geste explicite séparé.
Re-validation : scale propagé ET `held=true` au backend.

**Dette déclarée** — pas de test unitaire backend pour
`update_modulation_by_id` (clone positionnel de chemins testés) ;
la validation live a couvert le chemin complet et attrapé le bug
doctrinal que le test unitaire n'aurait de toute façon pas vu (le
défaut était dans le helper frontend, pas le runtime).

### Panneau FX modulations calqué sur les zones *(3 déc., suite)*

**Décision owner** — la section modulations du panneau FX adopte le
pattern des zones : création instantanée « + New modulation » (défauts
speed → spread ×0.1, tous objets — sélectionnée immédiatement pour
édition), le formulaire de création tué, tout le raffinage dans
l'inspector. Rows en toggle (reclic = fermeture), comme les zones.

**Distinction de domaine actée** — ces règles cinématiques (mesure de
mouvement → canal spatial) n'ont RIEN à voir avec les modulateurs des
graphes per-move/globaux malgré la parenté de nom ; le commentaire de
la section le dit dans le code. La question du renommage produit
(kinematic ?) reste ouverte — le fil (IPC, adressage score
`mod:<name>:<field>`) rend le renommage profond coûteux.

**Smoothing** — paramètre GLOBAL du moteur de mesure, pas d'une règle :
conservé en ligne compacte au bas de la section, hors du chemin de
création. `addModulation` retourne l'id créé (pattern addZone) pour la
sélection immédiate. Validé en live : création instantanée + inspector
ouvert, formulaire tué, smoothing conservé.

### Renommage « kinematic » *(3 déc., suite)* — la collision de nom résolue en surface

**Décision owner** — les règles cinématiques ne s'appellent plus
« modulation » dans la surface produit : section FX « Kinematics »,
création « + New rule », type d'inspector « kinematic », section
« kinematics » dans le contenu des cues, tooltips et confirmations
alignés. La collision avec les modulateurs des graphes per-move/
globaux disparaît pour l'opérateur.

**Le fil est inchangé** — IPC (`add_channel_modulation`…), adressage
score `mod:<name>:<field>`, types générés, cues persistées : aucune
migration, le renommage est de surface pure (décision actée dans la
réponse owner). Si un jour le fil suit, ce sera un chantier séparé
avec rétrocompat des shows.

### PROCHAIN CHANTIER — object channels : identité stable + full pattern *(décision owner 3 déc.)*

**Décision actée** — les object channels (paires `(objet, canal) →
valeur` du panneau FX) passent au pattern complet comme les zones et
règles cinématiques, PAS à l'édition inline minimaliste. Implications :

1. **Backend — identité stable** : chantier type Z1 pour les object
   channels (id stable généré, migration transparente au funnel,
   adressage par id dans remove/update — le remove actuel est
   vraisemblablement par paire objet+canal). Points d'attention :
   l'unicité est sur la PAIRE (un canal par objet), l'id est une
   identité technique de row ; vérifier l'adressage score éventuel
   (`chan:` ?) et la capture/recall des cues.
2. **IPC d'update** — le chemin write-through n'existe pas, à créer
   comme `update_zone`/`update_channel_modulation` (builder partagé).
3. **Frontend** — création instantanée « + New channel » aux défauts
   (track 1, gain, 1.0 ?) sélectionnée immédiatement, rows cliquables
   toggle, ObjectChannelInspector (6e contexte de récence — le
   mécanisme est générique), formulaire tué. Champs : track (namespace
   boundary), channel (SelectField), value (NumField scrubbable).
4. **Doctrine « toucher = tenir »** — vérifier si les object channels
   ont un état held (les zones/kinematics oui) ; sinon, décider si le
   programmer les inclut — à trancher à l'implémentation.

Session précédente épuisée avant implémentation — tout le contexte
est ici.

**Livraison partielle (3 déc., fin de session)** — la découverte clé a
cassé la spec initiale : le stockage backend est `HashMap<objet,
channels>`, donc la paire (objet, canal) EST déjà une clé stable (pas
de décalage d'index comme les zones) et `set_spatial_channel` EST le
chemin d'update — le chantier backend s'est évaporé. Livré en
frontend : `ObjectChannelInspector` (6e contexte de récence) — les
canaux épinglés de l'objet en NumFields scrubbables write-through
direct (pas de dirty state : la valeur éditée EST la valeur appliquée),
vider un champ dé-épingle le canal ; rows cliquables toggle dans le
panneau, clear en stopPropagation. 737/737 tests, tsc propre.

**Validé en live (3 déc.)** — canal spread épinglé à 0.4 par IPC, clic
row → inspector CHANNEL track 1 ouvert avec les 7 canaux, édition
0.4 → 0.75 : triple round-trip visible — champ inspector, row du
panneau ET readback « live — computed by merge » tous à 0.75. Le
write-through direct (sans dirty state) est confirmé end-to-end.

**Reste pour la prochaine session** : la question du formulaire de
création — contrairement aux zones/kinematics, créer ici n'est pas une
naissance d'entité mais une écriture clé-valeur : « instant creation »
ne se transpose pas naturellement, le formulaire a peut-être sa
raison d'être (choix track+canal+valeur en une passe) — à trancher ;
la question held/programmer pour les channels.

### État du chantier au 3 déc.

CONSOLE CO1–CO5 : livré, validé e2e, poussé — **clos**. Blender
design-system, récence inspector, PoseInspector, headers unifiés,
ZoneInspector, ModulationInspector : livrés. L'inspector couvre
désormais toutes les entités sélectionnables du produit.
