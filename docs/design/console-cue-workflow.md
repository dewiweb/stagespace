# Design note CO0 — Chantier CONSOLE : le workflow cue lumière

*Décision owner 1er déc. 2026 — adopter le modèle du workflow console
lumière. Document de design en cours de rédaction — exploration du code
en parallèle. Remplace la sémantique `live_only` (voir §3).*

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
- **Protection automatique au recall** — signaux intrinsèques : entité
  ouverte dans l'inspector (édition sticky — livrée dans la semaine)
  + touchées dans les N dernières secondes. Couvre la douleur aiguë
  sans aucune déclaration.
- **Durée par géographie** — la couche Live est un ENDROIT visible
  (section du panneau, teinte viewer), pas une métadonnée cachée.
  Transfert par geste (drag), pas par checkbox. Référence console :
  les playbacks sont physiquement séparés de la cue stack.
- **Intention au moment de la capture** — la capture est déjà un acte
  délibéré : c'est là que le tri se fait (capture-time review CO5).

| Mécanisme | Ancien (`live_only`) | Nouveau (CONSOLE) |
|---|---|---|
| Déclaration à la création | checkbox invisible | — rien |
| Protection au recall | manuelle | automatique (édition + récence) |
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

### D3 — La couche Live : sémantique arrêtée proposée

**Définition** : est « live » toute entité runtime absente de la partition
(jamais capturée) ou explicitement versée dans la couche. Le système le
SAIT en comparant runtime et cues — pas de déclaration upfront.

**Protection automatique au recall** (tous modes) :
1. l'entité ouverte dans l'inspector (édition sticky — signal certain,
   livré en déc.) ;
2. toute entité modifiée dans les N dernières secondes (N ~30 s —
   couvre le sculptage actif sans protéger l'oubli).

**Survie de la couche** :
- recall Full/Tracking : la couche survit — acté owner (le busking
  n'est pas reproductible par nature, et le destruction du geste live
  est la douleur à éliminer). La protection renforce : même une entité
  « scène » en cours d'édition n'est pas écrasée par le recall — elle
  est re-sculptée après, l'opérateur est souverain.
- **panic** : la protection NE s'applique PAS — panic est souverain,
  tout s'arrête, positions aux origines. La couche Live meurt avec le
  reste (cohérent avec le bypass end_mode existant). Un panic qui
  épargne des zones actives serait un danger.
- **load show** : nouveau document — tout meurt, aucune protection.
- park reste l'extrême explicite : survit même au panic — les deux
  mécanismes ne se concurrencent pas (park = positions, couche = zones/
  modulations).

**Visibilité (WYSIWYG)** : section « Live » propre dans le panneau FX,
teinte distincte dans le viewer (les couvertures existent — variante
de couleur), badge dans les rows. L'appartenance à la couche est une
géographie visible, jamais une métadonnée cachée.

### D4 — Capture-time review (CO5)

La capture d'une cue est le moment de tri délibéré : l'UI montre ce qui
va entrer dans la partition (entités scène + couche Live versable) avec
la possibilité d'exclure ponctuellement. Pas un wizard bloquant — un
panneau de confirmation léger, désactivable pour les captures rapides en
flux (option settings). Les entités de la couche Live ne sont PAS
capturées par défaut — « verser au design » est un geste explicite
(drag vers la section scène, ou inclusion à la capture).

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
| recall cue | snapshot restauré | reset — reconstruction déterministe | survit + protection édition/récence |
| entité protégée au recall | inchangée | **inchangée aussi** — protection = propriété opérateur totale | — |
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
| CO5 | Capture-time review | store_cue existe — c'est une UI + un paramètre d'exclusion |

