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

## 3. Questions ouvertes à trancher dans cette note

- **Modèle de données** — que contient réellement une cue aujourd'hui
  (MoveSnapshot, zones, modulations, positions, macros — structuré
  comment ? migration nécessaire ou simple lecture ?) — *exploration
  en cours*
- **Qu'est-ce qu'un « composant » extractible** dans notre monde —
  granularité : la zone entière ? le move ? la position d'une track ?
  un canal d'une zone ?
- **Interaction Full/Tracking** — le mode Tracking est déjà un recall
  partiel structurel ; CO3 l'affine au composant. Le scope 8 flags
  existe — affinage ou refonte ?
- **La couche Live survit-elle au recall Full ?** — trade-off owner
  acté en principe (oui — le busking n'est pas reproductible par
  nature) mais les cas limites restent à écrire (panic ? load show ?)
- **Réconciliation lifecycle avec F3** — les vélocités inertielles des
  champs niveau 2 partagent les mêmes questions panic/recall/reprise.
  Le tableau lifecycle unique doit couvrir les deux chantiers.
- **Rétention du flag `live_only`** — migration : le flag existe dans
  les .hfg sauvegardés (phase dev, pas de contrainte rétrocompat —
  mais il faut une décision propre : absorber dans la couche Live ?)

## 4. Inventaire existant (à compléter — exploration en cours)

- `Cue.mode` Full|Tracking — recall partiel structurel existant
- `Cue.scope` — 8 flags de catégories (channels/positions/…) déjà
  câblés au recall (cue_commands.rs — restriction par track du scope)
- Cue fields : `pre_wait`, `follow`, `timecode`
- `/stagespace/cue/recall <n> [fade]` — recall par OSC
- Scope flags : `scope=false → None/vide` — le recall ne touche pas
  ces catégories (base CO3)

*(suite de l'inventaire : struct Cue/MoveSnapshot dans rust-engines,
snapshot au capture, rendu CuelistPanel — exploration interrompue,
à reprendre)*
