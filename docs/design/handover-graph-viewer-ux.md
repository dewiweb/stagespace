# Handover — questions graph editor & viewer + état du chantier channels

Document de reprise pour la prochaine session. Deux chantiers :

## 1. EN COURS NON COMMITÉ — object channels dans le programmer

**État de l'arbre** : l'implémentation complète du chantier « object
channels tenus » (décision owner, cf. console-cue-workflow.md) est dans
l'arbre de travail NON COMMITÉE au moment de l'écriture de ce document :

- **Backend livré** — sidecar `held_channels` dans le merge runtime
  (`HashSet<(objet, canal)>`), `mark_channel_held` / `release_channel` /
  `held_channel_keys` / `is_channel_held`, `clear_object_channels_keep_held`
  pour la dominance recall, `release_all_held` étendu, destruction de
  l'entité emporte sa marque. `SpatialChannel::ALL` + `channels()`/`get`
  sur `SpatialChannels`. IPC : `set_spatial_channel` gagne `hold`
  (défaut true — toucher = tenir), `release_channel`, `list_held_channels`
  (enregistrés dans lib.rs — le bridge réutilise le même handler).
- **Capture/recall intégrés** — Store (`held_only`) inclut les paires
  tenues filtrées PAR PAIRE (pas par objet) ; dominance au recall : une
  paire tenue n'est jamais écrasée par la version cue.
- **Frontend livré** — replay au load passe `hold: false` (sinon tout
  show chargé corromprait le programmer) ; `heldChannels` dans le slice
  + `releaseChannel` ; panneau : forme compacte une ligne (décision
  owner — la clé-valeur n'est pas une naissance d'entité), badges
  « N held » sur les rows, chips de release dans le strip programmer.
- **Tests** — 3 nouveaux tests backend dans recall_tests.rs (Store
  inclut les paires tenues, dominance recall, release) + mise à jour
  doctrinale du test CO5 existant. **740/740 frontend verts.**
  Les tests backend compilent mais le run était EN COURS quand la
  session s'est arrêtée — vérifier avant commit.
- **AVANT DE COMMITTER** : `cargo test --lib` (tauri), clippy
  `--all-targets -D warnings` des deux crates, fmt — la CI l'a déjà
  rappelé une fois cette semaine.
- **Reste après commit** : validation live (touch→hold→badge→release→
  capture Store) — le bridge doit être rebuild ; journal
  console-cue-workflow.md à compléter avec l'entrée du chantier.

## 2. Questions graph editor (régressions suspectées — à investiguer)

a. **Modulateur par menu contextuel** — pendant un moment il était
   possible d'ajouter un modulateur à un paramètre numérique d'un move
   par clic droit sur l'input du paramètre. Ça n'a plus l'air possible.
   → Retrouver quand/comment ce chemin a disparu (git log sur le
   composant de paramètre / NodeInspector), décider restauration.

b. **Highlight du node sélectionné** — avant, le cadre du node
   sélectionné était highlighté ; ce n'est plus le cas.
   → Probable régression CSS/styling dans le composant node du graph
   editor — investiguer et restaurer.

## 3. Questions viewer 3D (vérifier aussi le radar 2D)

c. **Trajectoires visibles seulement en play** — le toggle « traj »
   n'affiche la trajectoire que quand le move sélectionné est en play.
   Mieux : l'afficher aussi quand le move est STOPPED, pour paramétrer
   la trajectoire sans devoir jouer. → changer la condition d'affichage
   (selected && (playing || stopped)) — vérifier le coût rendu.

d. **Sélection multiple par drag** — le geste naturel (clic gauche sur
   une zone vide + drag = rectangle de sélection) est-il implémenté ?
   Problème de design à résoudre : comment le viewer sait-il CE qu'il
   doit sélectionner (zones, tracks/objets, trajectoires) ?
   Pistes à évaluer :
   - sélection contextuelle selon le mode/outil actif du viewer
     (comme Blender : le mode détermine la cible) ;
   - sélection unifiée : le rectangle capture tout ce qui est
     sélectionnable, la récence Inspector tranche l'affichage ;
   - modificateur (shift/alt) par type de cible.
   → trancher avec l'owner, puis implémenter.
