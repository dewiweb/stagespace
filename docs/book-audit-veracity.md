# Audit de véracité du livre — chantier en cours

> **REPRISE DE SESSION** — commencer ici. Ordre des prochaines actions :
> 1. Confirmer l'écart `files-persistence` localStorage (lire
>    `persistenceSlice.ts` + `showSync.ts` — qu'est-ce qui persiste où)
>    puis corriger le tableau du chapitre.
> 2. Corriger la taxonomie de l'annexe A — aligner sur les catégories du
>    catalogue `nodeSpecs.json` (= la palette UI), décision actée sauf
>    objection de l'owner.
> 3. Chapitres narratifs par ordre de risque : `cues` (sémantique
>    arm/go/tracking), `continuous-semantics` (end:hold/anchor:current),
>    `gestures`, `interactive-controls`, puis les annexes B–I.
> 4. Pour chaque tableau du livre qui mirror une structure engine
>    (settings annexe I, clés d'enveloppe, ports des nodes) — écrire le
>    script de comparaison mécanique dans `.scratch/` AVANT la lecture
>    narrative ; ces scripts sont candidats à finir en CI.
> 5. Pièges machine : voir section « Windows machine quirks » dans
>    `../AGENTS.md` (node path, mdbook, dev_bridge, captures).
> 6. Committer l'audit doc mis à jour au fil de l'eau — ne pas attendre
>    la fin.


Vérification point par point de ce que le livre affirme et montre, avant
A4.4 (le panneau d'aide in-app servira ce contenu — il doit être exact).
Chaque chapitre doit être vérifié sur trois plans :

1. **Faits** — commandes, labels UI, noms de nodes, comportements décrits
   vs implémentation réelle (`rust-engines`, `tauri-app`, `frontend`)
2. **Illustrations existantes** — les captures montrent-elles l'UI
   courante (v0.8.x) et ce que le texte prétend ?
3. **Illustrations manquantes** — captures, schémas, tableaux qui
   rendraient le propos plus clair (candidats listés par chapitre)

## Résultats transversaux déjà établis

### ✅ Surface OSC show-control — vérifiée à 100%

Comparaison bidirectionnelle entre les match arms de
`rust-engines/src/osc_receiver/show_control.rs` (source faisant autorité)
et `osc-api.md` + `manual/osc-show-control.md` :

- **Tout ce qui est documenté est implémenté** — les seuls littéraux
  absents des match arms (`ack`, `nack`, `pos/state`, `pose/state`,
  `cue/current`, `cue/next` feedback) sont des messages **sortants**
  correctement documentés comme feedback, pas des commandes.
- **Tout ce qui est implémenté est documenté** — aucune commande orpheline.

Script de vérification : `.scratch/audit-osc.mjs` (reproductible).

### ⚠️ Captures périmées — EN CORRECTION

Constat (30 nov.) : toutes les captures sauf `22-score.png` dataient du
29 nov. 13h16, produites contre un `dist/` frontend v0.6.7 périmé —
l'UI montrée ne reflète pas les lots 0.7/0.8.x (track pickers, toggles
viewers, poses en onglet, modulation rescopée, mur de pose-pads…).
Contre-mesure en cours : recapture complète via
`scripts/capture-screenshots.mjs` sur dist v0.8.1+ — **et vérification
visuelle de chaque capture** (la génération est mécanique, pas la
pertinence du contenu montré).

**Leçon pérenne** : les captures doivent être régénérées après tout
changement d'UI — ajouter un rappel dans la recette de release ?

### ⚠️ Annexe A (node-reference) — taxonomie divergente du catalogue

Vérifié mécaniquement (`.scratch/audit-nodes2/3.mjs`, catalogue
`nodeSpecs.json` exporté ts-rs — 82 nodes) :

- **Couverture complète** : les 82 nodes réels sont tous cités ✓
- **Mais la classification par sections ne correspond pas aux
  catégories du catalogue** — or ces catégories sont celles de la
  palette de l'éditeur, donc l'utilisateur cherche au mauvais endroit :
  - `Group`/`Mix`/`Sequence`/`Crossfade` — livre : « Structural »,
    catalogue : **Composite**
  - `AudioFalloff` — livre : « Envelopes », catalogue : **PostProcess**
  - `Switch` — livre : « Modifiers », catalogue : **Composite** ;
    `RadiusScale`/`HeightOffset`/`PerTrackDepth`/`Barycenter` — livre :
    « Modifiers », catalogue : **PostProcess**
- **CORRIGÉ (session 2)** : annexe réalignée sur la taxonomie palette
  (labels CATEGORY_META du frontend — Flow / Motion·Geometric /
  Motion·Simulated / Drawn Paths / Transform / Combine / Spatial Fades /
  Inputs / Stage FX / Plugins / Signals). Alignement vérifié
  mécaniquement = parfait. Bonus : 4 descriptions de nodes corrigées
  contre le catalogue (Switch = A/B pas « plusieurs », Barycenter =
  origine depuis .hol, Zone/Velocity = pass-through kinematic/channel,
  MoveRef = source alternative à Merge filtrée par move) ; une
  affirmation spéculative supprimée (RadiusScale « behind
  /stagespace/spatial » — spatial passe par set_spatial_compression).

### ✅ files-persistence — CORRIGÉ (session 2)

Le tableau était faux et incomplet. Carte réelle vérifiée dans le code :
localStorage = slots, setlist, **cues** (`stagespace-cuelist` — le claim
initial sous-estimait), **graphe global** (`stagespace-global-graph-v4`),
osc-config, bibliothèque de graphes, prefs UI. Sans miroir localStorage :
**score, poses, mappings OSC-IN, spatial FX** — perdus au quit sans
`Ctrl+S`. Chapitre réécrit avec les clés exactes + l'asymétrie qui
compte + le non-split-brain au chargement.

### ✅ Chapitres narratifs — cues / continuous-semantics / gestures / interactive-controls (session 2)

**cues** — vérifié dans `useCuelistStore` + `cue_commands.rs` : les 8
catégories de scope confirmées (moves, channels, positions, zones,
global_graph, signal_graph, macros, osc_mappings), « Tracking ne tue
jamais un move non listé » verbatim dans le code. Chapitre enrichi des
nuances vérifiées : l'arm est **consommé** au fire (sinon le GO suivant
re-tirerait la cue courante), tout timer pre_wait/follow est annulé par
toute nouvelle action, TC-fired skippe le pre_wait, warning si follow
sans cue suivante. Terminologie « by object index » supprimée
(imprécise — le merge est aligné sur la liste des tracks).

**continuous-semantics** — déjà exact (modes end/anchor confirmés).
Enrichi de la distinction vérifiée dans les tests engine : **held =
mémoire éphémère consommée par le prochain move**, manual opérateur =
jamais consommée et prioritaire — c'est ce qui rend le chaînage sûr à
improviser.

**gestures** — ⚠ un vrai écart corrigé : le throw « drifts and comes
back » était **faux** — l'intégration est `pos += v·dt` amortie ~2/s,
l'objet s'immobilise où l'amortissement le laisse en position manuelle
(`integrate_thrown` dans frame_helpers.rs). Vérifiés ✓ : pos-tape ~30Hz,
tab Rec dans la SHOW column, soundcheck cyclique.

**interactive-controls** — vérifiés ✓ : OVERRIDE chip, Ctrl+click release
(confirmé dans ShortcutsModal), radar drag = grab & throw, projections
top/front/side.

### ✅ Session 2 (suite) — surfaces, annexes, petits chapitres

**Corrigés** : noms de profils renderer alignés sur l'UI (« Generic
Cartesian / Generic Polar » au lieu de « generic XYZ / AED ») dans
settings + getting-started · casse réelle « Waiting for main window… ».

**Vérifiés exacts** : compteurs des conduites exemples (epilogue 19
cues/14 moves, orbe 24/8/6 — comptés mécaniquement dans les .hfg) ·
seuil TC lost 1s (`lastTimecodeAt < 1000`) · LEARN timeout 10s ·
syntaxe mappings `handler:/macro:/channel:/position:` verbatim dans
oscSlice.ts · hold pads ≥350ms · catégories templates (orbits, gestures,
shaped, transitions, layers) · tabs SHOW column (Moves/Cues/Poses/FX/
Rec/Log) · CONSOLE ● <5s · UNSOLO · commandes advanced-config
(set_venue_config/distance_reality/media_sync/presets) toutes présentes ·
`/stagespace/pose/morph` existe bien en OSC (l'annexe poses avait raison —
c'est la table AGENTS.md qui l'omet) · ordre d'évaluation des zones
(graph_zones puis extend des zones dessinées, loop_core.rs) · effets
positionnels Repel/Attract/Dampen/Vortex dans zones.rs.

**Note méthodologique** : la passe mécanique sur les labels UI en gras
sature en faux positifs (150/151) — les labels du livre sont des phrases,
pas des littéraux. La vérification narrative ciblée reste nécessaire.

## Checklist par chapitre (à cocher au fil de l'audit)

Légende : ☐ non audité · ◐ partiel · ✅ vérifié · ⚠ écarts trouvés

### Manuel

| Chapitre | Faits | Illustrations | Notes |
|---|---|---|---|
| getting-started | ✅ | ☐ | profils corrigés — session 2 | |
| surfaces (+ 9 sous-chapitres) | ☐ | ☐ | captures 01-03, 11-20 concernées — revérifier post-recapture |
| ways-of-working | ✅ | ☐ | vérifié — session 2 | réécrit 29 nov. (3e voie C) — vérifier cohérence avec score.md |
| cues | ✅ | ☐ | vérifié + enrichi — session 2 | sémantique arm/go — code vérifié en 0.6.8 e2e, mais relire le texte |
| gestures | ✅ | ☐ | throw corrigé — session 2 | `/stagespace/record` — alias confirmé dans les match arms ✓ |
| interactive-controls | ✅ | ☐ | vérifié — session 2 | |
| continuous-semantics | ✅ | ☐ | exact + enrichi held/manual — session 2 | end:hold / anchor:current — doctrine confirmée par conduites A–D |
| score | ◐ | ◐ | écrit depuis l'implémentation (29 nov.) — reste à vérifier les affirmations de détail (60Hz, recorder, flatten) |
| osc-show-control | ✅ | ☐ | surface commandes 100% vérifiée (voir ci-dessus) |
| osc-in-mappings | ✅ | ☐ | syntaxe verbatim — session 2 | LEARN, handlers→signal |
| live-safety | ✅ | ☐ | vérifié — session 2 | |
| troubleshooting | ✅ | ☐ | seuils vérifiés — session 2 | |
| files-persistence | ✅ | ☐ | corrigé session 2 — voir ci-dessus | format .hfg — vérifier les clés d'enveloppe listées |
| example-conduite | ✅ | ☐ | compteurs exacts — session 2 | liens vers examples/*.hfg — vérifier que les fichiers existent ✓ (ls examples/) |

### Annexes

| Annexe | Faits | Illustrations | Notes |
|---|---|---|---|
| A. node-reference | ✅ | ☐ | taxonomie alignée palette + descriptions corrigées — session 2 | inventaire des nodes vs compiler — gros candidat d'écarts |
| B. draw-mode | ☐ | ☐ | |
| C. global-fx-graph | ☐ | ☐ | |
| D. spatial-fx | ☐ | ☐ | |
| E. trackers-psn | ☐ | ☐ | |
| F. plugins | ☐ | ☐ | |
| G. advanced-config | ☐ | ☐ | |
| H. monitoring | ◐ | ☐ | réécrit 29 nov. — allégé vers le chapitre score |
| I. settings | ☐ | ☐ | |

### Références

| Doc | État | Notes |
|---|---|---|
| use-cases.md + 4 conduites | ◐ | sources de production véridiques par construction — vérifier que les commandes citées existent (déjà couvert par l'audit OSC ✓) |
| console-integration.md | ☐ | |
| osc-api.md | ✅ | surface commandes 100% vérifiée |

## Illustrations manquantes — candidats identifiés

(à compléter au fil de l'audit)

- **Schéma de la composition des scopes de transform** (move-local →
  global-world) — le modèle à deux scopes de la 0.8.0 est conceptuel,
  un diagramme vaudrait mille mots (chapitre continuous-semantics ou
  annexe C)
- **Tableau des sources de positions par priorité** (manual > park >
  move > hold > origin) — doctrine « qui gagne » dispersée dans
  plusieurs chapitres
- **Schéma du cycle recorder → courbes → arrangement** (score.md) —
  le round-trip impro→partition est la killer feature mal saisissable
  en texte seul
- **Capture du dopesheet aligné** — la recapture 22-score la couvre ✓
- **Schéma du flux PSN → position → merge** (annexe E)
