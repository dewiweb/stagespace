# Sync multi-clients section-aware — design arrêté (tranche B)

Date : 2026-12-17. Arbitrage utilisateur : tranche B directe (ni omission
généralisée préalable, ni flag de load — les deux restent des suites
possibles, indépendantes). Compagnon de la dette documentée en acte 13
du ROADTRIP (« stop all écrase le score »).

## Le problème, posé exactement

La sync show est monolithique last-writer-wins : l'enveloppe porte ~15
sections (slots, graphes ×3, setlist, cues, zones/modulations/channels,
kinematics, holProject, config OSC, poses, oscMappings, macros, venue de
référence, score). Le pull est bloqué pendant tout le playback parce que
`loadShowEnvelope` — le seul chemin d'apply — remplace tout en bloc,
y compris ce qui ne peut pas être remplacé en musique.

Conséquence structurante : **la staleness est la norme, pas l'exception**.
En show, le jeu dure des heures ; tout client joignant après le début de
la musique est stale de facto jusqu'au prochain silence complet. Un client
stale qui pousse — pour n'importe quelle édition — régresse TOUTES les
sections non-score du snapshot à sa version périmée (acte 13 n'a fermé
que la section score). Le travail authored d'un pair — cues capturées,
prises write-through, slots retravaillés — s'évapore silencieusement.

## Le fait qui débloque — la disruption n'est pas uniforme

`loadShowEnvelope` traite toutes les sections comme disruptives parce
qu'il est né pour le load fichier explicite (idle, vérité totale). Mais
l'examen section par section montre que la plupart s'appliquent sans
danger en cours de jeu — plusieurs passent par les **mêmes chemins que
l'édition live opérateur**, qui est une feature première de l'instrument.

## La classification — le cœur de l'arrêté

### Famille LIVE-SAFE — apply immédiat, même pendant le jeu

| Section | Pourquoi c'est sûr |
|---|---|
| **cues** | Donnée passive — une cue ne fait rien tant qu'on ne la recall pas. Remplacer la liste ne touche ni moves ni backend. |
| **poses** | `pose_replace_all` — donnée passive jusqu'au snap. Aucun effet live. |
| **slots + setlist** | Les moves en cours portent leur propre copie de graphe (`activate_move` embedde `graph_json`) — remplacer les définitions ne touche que les tirages FUTURS, exactement comme une édition live de slot. L'index setlist est un état d'affichage opérateur. |
| **score** | Le hot-swap existe déjà pour l'édition locale (`score_timeline_update` — les clips inchangés gardent leurs moves, les morts sont tués). L'apply en lecture emprunte ce chemin au lieu du stop+replace du load fichier. |
| **macros** | Pousser des macros EST le geste live par excellence — le runtime est conçu pour. |
| **globalGraph / signalGraph** | Le recall de cue remplace ces graphes en plein show depuis toujours — la compilation+push est le même chemin que l'édition live dans le tab FX. |
| **spatialFx** (zones/modulations/channels) | Les zones sont des objets live de première classe — ajout/retrait en cours de show est un geste documenté. Le clear+replay crée un trou de quelques frames dans les effets de zone — glitch audible mineur, jamais destructif ; les channels se rejouent avec `hold: false` (toucher=tenir reste un geste opérateur). |
| **oscMappings** | Clear+replay des bindings d'entrée — perte de quelques messages de contrôle pendant les millisecondes du replay. Glitch bénin, rollback existant. |
| **referenceVenue** | Re-dérive le scale — ajustement paramétrique, ni moves tués ni sockets interrompus. |
| **nodes/edges** (graphe édité atelier) | État d'éditeur purement frontend — zéro impact playback. (Le conflit d'authoring — un pair écrase l'édition en cours — est la sémantique LWW elle-même, hors scope de cette tranche.) |

### Famille IDLE-ONLY — différées au retour au silence

| Section | Pourquoi c'est dangereux en jeu |
|---|---|
| **tracks** (holProject / manualOscIds) | La venue définit quels objets existent — la remplacer en jeu rebinde tous les objets vivants d'un coup. |
| **osc config** (address/port/profile/inPort) | Rebind des sockets — interruption de sortie et d'entrée. Le verrou OSC live existe déjà par ce même raisonnement (`setOscAddress/Port` refusés pendant le jeu). |

Pendant la déferral, la copie locale de ces sections est stale **par
construction** — elles sont donc **omises des pushes** jusqu'à leur
application (même sémantique d'omission que la section score : absence
d'opinion, le merge backend conserve l'autoritaire). Sans ça la tranche
créerait son propre vecteur de poison. Le cas est rare en pratique — on
ne change ni la venue ni la config OSC en pleine musique — mais la
cohérence ne dépend pas de la rareté.

### Sous-champs volatils — jamais appliqués depuis un pull, jeu ou pas

`manualPositions` (vérité runtime backend, converge par poll),
`selectedTrackIds` (vue opérateur locale). Ils restent dans l'enveloppe
pour le save/load fichier mais un pull ne les écrit jamais — aujourd'hui
l'apply monolithique les écrase avec des valeurs périmées jusqu'au
prochain poll ; c'est un petit bug latent corrigé au passage.

## La mécanique

1. **Le load fichier explicite (Ctrl+O) ne change pas** — monolithique,
   idle-only, vérité totale. C'est un acte délibéré de remplacement.
2. **Le pull devient section-aware** :
   - diff par section (pipeline canonique existante, appliquée par clé —
     une section identique n'est pas ré-appliquée : pas de recompile
     inutile des graphes à chaque cue capturée par un pair) ;
   - en jeu : les sections LIVE-SAFE modifiées s'appliquent immédiatement,
     les IDLE-ONLY modifiées sont consignées `pendingSyncSections` ;
   - à l'idle (transition movements→0, ou pull alors que déjà idle) :
     les sections différées s'appliquent — chemin monolithique existant
     pour ces sections-là.
3. **Le score en lecture** : `setScoreDoc` + `_hotSwap()` (résolution
   fraîche + `score_timeline_update`) au lieu de stop+replace. Les
   curseurs additionnels (`restoreScoreCursors`) restent un apply
   idle-only — arrangement poly-temporel, jamais un geste de jeu.
4. **Pendant la déferral** : omission des sections idle-only des pushes
   (extension d'`envelopeForSyncPush` à une liste de sections).
5. **Signal** : toast discret à l'apply différé (« show updated — venue
   and OSC config will apply when the music stops »), parce qu'un état
   partiellement convergé ne doit pas être invisible.

## Ce qui ne change pas

- last-writer-wins reste la doctrine — pas de CRDT, pas de fusion. La
  tranche réduit la fenêtre de conflit à des secondes ; elle ne prétend
  pas résoudre les conflits simultanés (deux opérateurs éditant la même
  cue dans la même seconde — le dernier gagne, c'est assumé).
- Le read-before-write de la section score (acte 13) reste en place —
  filet de sécurité qui redevient rare au lieu d'être le mode de
  fonctionnement.
- Les triggers d'enregistrement write-through et de capture — aucune
  sémantique d'édition ne change, seule la convergence accélère.

## Résidu honnête, hors tranche

- Les sections idle-only gardent une fenêtre de staleness pendant le jeu
  — bornée à la venue et la config OSC, quasi jamais éditées en show, et
  la seconde est déjà verrouillée en live. Le filet A (read-before-write
  généralisé) reste disponible si la réalité terrain dément cette
  rareté.
- Le corner case load-explicite-pendant-sync (flag « force-include »)
  est indépendant — petite couture différée.
- Deux opérateurs capturant des cues dans la même seconde : la fenêtre
  read→write du push n'est pas atomique — le dernier gagne, une capture
  peut être perdue. Fusion additive par id pour les sections-listes =
  conversation ultérieure.

## Verrous et validation

- Tests-first par famille : apply en jeu des live-safe (les sections
  arrivent), non-apply des idle-only (différées + appliquées au retour
  idle), omission des sections différées au push, volatils jamais
  écrits par un pull, score hot-swappé sans stop en lecture.
- Validation live deux-clients (bridge + deux pages) : en cours de jeu,
  une capture de cue et une prise write-through sur le client A
  convergent sur B sans arrêt de la musique ; édition de slot convergée
  ; la convergence post-stop ne régresse rien.

## État d'implémentation — tranche 1 livrée (2026-12-17)

La tranche 1 livre le **mécanisme complet** sur un sous-ensemble
conservateur de la famille live-safe. La classification ci-dessus reste
la cible — les sections non promues en tranche 1 sont différées, ce qui
est exactement le comportement d'avant la tranche (aucune régression,
convergence au silence) :

- **live-safe implémentées** : cues, slots+setlist, editor (nodes/edges),
  score, poses ;
- **différées en tranche 1, candidates documentées pour tranche 2** :
  macros, globalGraph, signalGraph, spatialFx, oscMappings,
  referenceVenue — l'analyse ci-dessus tient (chemins live éprouvés),
  mais leur apply wholesale n'est pas encore validé en jeu ; chaque
  promotion est une ligne dans `LIVE_SAFE_SECTIONS` + validation live ;
- **idle-only confirmées** : tracks, osc.

Décisions d'implémentation qui amendent le mécanisme décrit plus bas :

1. **Le merge backend est devenu générique** — point mécanique découvert
   à l'implémentation : la préservation n'était score-only, donc omettre
   `osc` d'un push faisait DISPARAÎTRE la section du snapshot pour tout
   le monde. `merge_snapshot_preserving_score` préserve désormais toute
   clé top-level omise (clé présente, même vide = effacement délibéré,
   jamais préservée). Verrou : `snapshot_merge_preserves_any_omitted_key`.
2. **Le score ne hot-swap PAS à la réception** — inutile : le backend est
   partagé et le client ÉDITEUR a déjà hot-swappé à l'édition. L'apply
   distant en jeu est un `setScoreDoc` nu — le document pour la vue et la
   lecture future. Jamais `stopScore`, jamais `restoreScoreCursors` en jeu
   (l'arrangement converge au silence).
3. **cues : `currentCueIndex` n'est pas touché en jeu** — c'est l'état
   d'exécution de l'opérateur local (cue armée) ; le monolithique le
   réinitialise au silence comme avant.
4. **slots : pas de projection éditeur (`setCurrent`) en jeu** — le
   focus d'édition d'un pair ne doit pas arracher le travail local. Si
   seules des sections live-safe changent, la projection ne survient pas
   non plus au silence (pas de déferral → pas de re-pull) — cas mineur,
   l'ouverture du slot dans l'atelier re-projette.
5. **tracks confirmé différé malgré l'auto-gating backend** —
   `set_global_osc_ids` est rejeté backend en jeu (le push d'ids ne
   rebinde rien), donc la promotion est techniquement sûre côté backend ;
   mais la venue irrigue trop d'affichage opérateur pour être promue sans
   validation dédiée. Candidate tranche 2 avec la validation qui va avec.
6. **La garde de `pullNow` a disparu** — elle rendait la tranche
   inatteignable depuis le chemin de sync : la sélection vit entièrement
   dans `pullShowFromHost`. Le retry filet s'arme tant qu'une déferral
   est pendante — convergence garantie même si la transition de fin de
   jeu est ratée, et cheap en jeu grâce au diff par section.
