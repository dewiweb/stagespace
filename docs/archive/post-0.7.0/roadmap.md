# Roadmap post-0.7.0

> ⚠️ **ARCHIVÉ le 1er déc. 2026** — les roadmaps ont été fusionnées dans
> [`ROADMAP.md`](../../ROADMAP.md), seul document vivant. Ce fichier est conservé
> comme archive de design / historique — **ne plus mettre à jour**.
Élaborée à partir de `owner-audit.md` (réflexions owner,
numérotées A1–A6 ci-dessous), du backlog technique reporté de 0.7.0 et
de l'analyse du code au 28 nov. 2026. Document vivant — chaque item
indique sa source, sa taille estimée (S/M/L/XL) et ses dépendances.

---

## A1 — Moteurs physiques avancés (inspiration Blender)

**Constat** : le chantier swarm a déjà produit de vraies sims — `swarm`
(boids Reynolds complets : wander, leader, virage incliné), `avoidance`
(répulsion 1/d² + rebonds), `spring`, `bouncing`, `pendulum` — avec le
pattern déterministe résolu (intégration incrémentale de fenêtre,
rewind déterministe au seek arrière). Toute sim future doit respecter
ce contrat : c'est la vraie frontière technique, pas la physique.

**Direction** : les *champs de force environnementaux* (vortex,
turbulence, attracteur, vent) — le concept Blender clé qui nous manque.
Le champ affecte ce qui entre dans sa zone, contrairement aux sims
fermées par objet. Parallèle exact avec les zones spatial FX existantes
(gain/spread) transposé au mouvement.

**Limite connue** : les plugins WASM sont stateless — les sims physiques
restent natives (ou extension ABI d'état, chantier séparé non requis
à court terme).

| # | Item | Taille | Notes |
|---|------|--------|-------|
| ~~A1.1~~ | ~~Design note « champs de force »~~ — **écrite 30 nov.** : `design-note-champs-de-force.md` — spectre à 3 niveaux (memoryless / force dépendant de la vitesse mesurée / intégré), champs = extension du substrate zone, couches design/performance, révision d'A1.2-A1.3 (F1-F5) | ~~S~~ | fait |
| ~~F1~~ | ~~Champs niveau 1 : wind, rail, turbulence~~ — **fait 30 nov.** (`460fb55`) : `ZoneEffect` étendu, cinématique mesurée passée au déplacement, éditeur de zone complet. Validé live (fit de cercle de Kasa) : wind exact à la précision machine, turbulence buffet sans biais + fix rendu 3D `1d1b16e` (callback positions jamais installé depuis f07a903) | ~~M~~ | fait |
| F2 | Couches design/performance : attribution readback (design vs live), lifecycle éphémère/épinglé des zones+modulations du panneau | M | chantier C — voir ci-dessous |
| F3 | État vélocité au merge + lifecycle (panic/recall/reprise) + vortex inertiel — premier champ niveau 2 | L | dépend F2 conceptuellement |
| ~~C~~ | ~~Chantier couches~~ — **tranché 30 nov. (direction C)** : les nodes Zone/Velocity étaient une erreur de catégorie (entités déclaratives déguisées en transforms, ignorées par le pipeline). Les fausses pistes initiales étaient des artefacts d'un load rejeté — correction dans `chantier-c-investigation.md`. C6/C4/C2 fixés, F2 partiellement livré (live_only zones+modulations) | ~~M~~ | fait |
| Z | **Chantier zones first-class** — `design-note-zones-first-class.md` : Z1 identité stable (id+nom), Z2 migration au load, Z3 retrait des nodes, Z4 UX manipulation directe, Z5 readback par couche | L | après F2 lifecycle |
| A1.4 | **Audit + régénération des shows exemples** — `full-feature-show.hfg` périmé (zones résiduelles sans effet, nodes zombie, format fossilisé dans 7 cues). Cible : script de génération depuis les APIs actuelles (CLI) plutôt que maintenance manuelle — les exemples deviennent des artefacts reproductibles, vérifiables en CI | M | après C (le sort des nodes tranche le contenu) |

## A2 — Modulation de paramètres : le fossé UX, pas architectural

**Constat majeur** : la capacité existe déjà de bout en bout. Le domaine
signal (onglet Modulation de l'éditeur) — `SignalLfo → SignalMap →
SignalOut` — cible macros **et** `param:<NodeType>:<key>` de tout param
modulable du move édité. Le dropdown se peuple dynamiquement, les
params portent un flag `modulable` (spec ts-rs), les slots sont stables
à travers recompiles et relus live. Le LFO positionnel (x/y/z/all) que
l'audit mentionne est un *modificateur de position* sans rapport.

**Les deux scopes existent, câblés end-to-end** (vérifié au code,
28 nov.) : per-move (`update_signal_graph` avec `movement_id` — graphe
du move recompilé avec le signal, table de slots partagée, swap
atomique ; persisté dans le document de chaque slot) **et** global
(`movement_id` null — MergeRuntime, cibles macros uniquement, `param:`
rejeté à la compile par construction ; persisté dans la section
top-level du show + localStorage). Le chemin d'édition principal est
même per-move : l'onglet signal édite la modulation **du slot ouvert
dans l'éditeur**.

**Le vrai problème : découvrabilité — et invisibilité du modèle de
scope.** Le modèle mental attendu (Max/MSP : tirer un câble vers le
param) n'est pas celui d'un graphe séparé dans un onglet. Et le
scope lui-même est invisible : rien dans l'onglet n'indique si l'on
édite la modulation *de ce move* ou la modulation *globale* ; l'accès
au global est enfoui derrière le bouton « All » du drawer live
(`editingSlotId = null`) ; les ModChips ne distinguent pas l'origine
(macro globale vs param per-move). Conséquence : même un utilisateur
qui trouve l'onglet ne peut pas construire le bon modèle mental.
Corollaire technique : la confusion de scope a déjà produit un bug
de sérialisation — voir **B6**.

**À vérifier d'abord** (bloquant la suite) : l'owner teste l'onglet
Modulation existant et confirme/infirme qu'il fait le job fonctionnellement.

| # | Item | Taille | Notes |
|---|------|--------|-------|
| ~~A2.1~~ | ~~Validation owner~~ — **validé 28 nov.** : dropdown peuplé (preuve visuelle), persistence per-move OK, macros+params ciblables en per-move ; le fossé confirmé = invisibilité du scope (+ un bug trouvé et corrigé : B8) | — | fait |
| ~~A2.2~~ | ~~Clic-droit sur param modulable → « Modulate » créant un SignalOut pré-câblé~~ — **traité** : chaîne minimale LFO→Out, réutilisation sans doublon si la cible existe | ~~M~~ | lot 6, 28 nov. |
| ~~A2.3~~ | ~~Dot-modulation cliquable~~ — **traité** : navigation vers l'onglet Modulation + focus de la chaîne source | ~~S~~ | lot 6 |
| ~~A2.4~~ | ~~Section manuel + capture dédiée~~ — **traité** : annexe A.10 réécrite + `screenshots/23-modulation.png` régénérable par script | ~~S~~ | lot 6 |
| ~~A2.5~~ | ~~Limite by design documentée~~ — params structurels compile-baked explicitement exclus dans A.10 | — | lot 6 |
| ~~A2.6~~ | ~~Badge de scope~~ — **traité** : sélecteur segmenté `Move: <slot> / Global` dans la barre de tabs de l'onglet Modulation, validé en live | ~~S~~ | lot 1, 29 nov. |
| ~~A2.7~~ | ~~Accès global~~ — **traité** : unifié avec A2.6, le sélecteur bascule `setContext` localement | ~~S~~ | lot 1 |
| ~~A2.8~~ | ~~ModChips~~ — **traité** : globales lues depuis la copie canonique (visibles en tout contexte) + chips per-move préfixées du slot pour les slots en lecture | ~~S~~ | lot 1 |
| ~~A2.9~~ | ~~Labeling + précision~~ — **traité** : fallback friendly (`signalTargetLabel` — type-wide affiché `All Circular · Radius`), saisie libre `editable` câblée sur tous les sliders de params | ~~S~~ | lot 1 |

## A3 — Toggles de visibilité multi-accès

Toggles `viewerTrajectories`/`viewerShowIdle` (menu View seul) → accès
au niveau des viewers, raccourcis, menus contextuels. Décision de
design prise à l'analyse : rester **global** (pas de granularité
par-viewer) sauf retour d'usage contraire.

| # | Item | Taille |
|---|------|--------|
| ~~A3.1~~ | ~~Icônes toggle overlay~~ — **traité** (lot 4, 28 nov.) : composant `ViewToggles` partagé — toolbar 3D (famille vue) + overlay coin radar | ~~S~~ |
| ~~A3.2~~ | ~~Clic-droit canvas~~ — **traité** : `buildViewMenuItems` partagé — clic-droit loin de tout objet (radar) ou sans hit raycast (3D) → menu Trajectories/Idle | ~~S~~ |
| ~~A3.3~~ | ~~Raccourcis `T`/`I`~~ — **traité** : T = trajectoires, I = idle (aucun conflit — ni ctrl ni shift, inactifs en saisie), cheatsheet sync | ~~S~~ |

## A4 — Infrastructure documentaire

Objectif : doc complète et structurée (exemples, cas d'usage), en ligne
**et** dans l'app, qui reste à jour avec l'app.

**Analyse des options** :

1. **Docs-as-code dans le repo (recommandé)** — markdown déjà versionné
   avec le code (la source unique existe déjà : `docs/user-manual.md`).
   Une seule source → pas de divergence.
2. **Rendu en ligne** : GitHub Pages + générateur statique. Candidats :
   - **mdBook** (Rust, léger, une commande) — bon fit culturel
   - **VitePress** (la toolchain front est déjà là, markdown+Vue)
   - Docusaurus — plus lourd, surdimensionné
   Déploiement CI automatique à chaque push sur main.
3. **Dans l'app** : le même markdown servi dans un panneau d'aide
   embarqué (l'app embarque déjà ses assets ; un viewer markdown léger
   suffit) — zéro duplication.
4. **Fraîcheur garantie par outillage, pas par discipline** :
   - captures d'écran **régénérables** (déjà fait : `scripts/capture-screenshots.mjs`)
   - lint CI : référence image cassée = fail
   - idéalement à terme : job CI qui détecte une capture visuellement
     divergente (pixel-diff) et ouvre une issue
   - le wiki reste la porte d'entrée communautaire, la doc structurée
     devient la référence canonique

| # | Item | Taille |
|---|------|--------|
| ~~A4.1~~ | ~~Choix du générateur + skeleton GitHub Pages~~ — **traité** : mdBook (`docs/book`), build scripté, workflow Pages (lot 9, 28 nov.) | ~~M~~ |
| ~~A4.2~~ | ~~Restructuration du contenu existant en chapitres~~ — **traité** (29 nov.) : manuel splité en 22 chapitres + 9 annexes dans `docs/book/src/` (sources canoniques, l'arbre du repo = la découpe du livre), numérotation déléguée à mdBook, renvois textuels convertis en liens, use-cases/console-integration/osc-api/screenshots déplacés dans le book, `user-manual.md` supprimé, build sans staging | ~~M~~ |
| ~~A4.3~~ | ~~Rédaction cas d'usage concrets~~ — **traité** (30 nov.) : les 4 conduites A–D intégrées au livre (`book/src/use-cases/`, suffix chapters à plat — mdBook refuse la niche en zone suffixe), intro réécrite avec clés de lecture transversales | ~~M~~ |
| ~~A4.4~~ | ~~Panneau d'aide in-app~~ — **traité autrement** (29 nov., décision owner) : entrée Help → Documentation ouvrant la GitHub Pages dans le navigateur système (`open_documentation` — constante compilée, pas d'URL injectable ; `window.open` en contexte navigateur). La dérive de version — le vrai piège du lien simple — est neutralisée par le stamp de révision injecté au build (tag ou branche@commit + date sur chaque page) + la note « tracks main » dans l'intro ; les release notes restent canoniques sur GitHub releases, liées depuis l'intro. L'embarqué offline reste un plus futur si l'usage le réclame | ~~M~~ → S |
| ~~A4.5~~ | ~~Lint CI des références d'images + recette captures~~ — **traité** : `scripts/check_docs_links.mjs` en CI + recette dans `docs/README.md` (lot 9) | ~~S~~ |

## A5 — Transform per-move : la fiction de l'inspecteur

**Constat confirmé par le code** : l'audit a raison. Les sliders
« Transform » (scope annoncé per-move) et « Global transform » écrivent
dans **les mêmes stores** et poussent vers le même `pushMacrosToRuntime`
→ `set_global_macro` (`Inspector.tsx:130-146`). Au runtime, les macros
spatiales sont **globales** (MergeRuntime) — seul `speed` est per-move
(workers). La seule chose réellement per-move : les valeurs sont
stockées dans le document du move et **ré-appliquées au global au
lancement/GO** (modèle console « preset appliqué à l'activation » — le
dernier move lancé écrase).

**Deux voies, décision owner requise** :

1. **Assumer le global** (S) — supprimer la duplication d'UI : une seule
   section transform, clairement globale ; le stockage per-move devient
   explicite (« valeurs appliquées au lancement », déjà annoncé dans
   l'UI macros des slots). Honnête, cheap, mais perd l'ambition per-move.
2. **Vraie transform per-move** (XL) — pipeline de transform dans chaque
   worker avant le merge. Changement architectural profond (ordre des
   ops, interaction avec anchor/hold, modulation, merge multi-moves).
   Le vrai pouvoir (chaque move sa propre échelle/rotation live) mais
   le merge multi-moves devient sémantiquement épineux : que signifient
   deux moves avec des transforms contradictoires sur les mêmes objets ?

Recommandation : **voie 1 à court terme** (0.8.x), voie 2 seulement si
un cas d'usage concret la justifie — à re-discuter après usage réel.

**Résolution (28 nov.) — les deux scopes, clarifiés** : l'exploration a
révélé que l'architecture per-move existait déjà dans le backend (audit
T2 — `MacroScope`, `SpatialMacroInit`, `move_transform` worker en espace
local) mais que le chemin slot la désactivait (`spatial_macros: None`).
La voie 2 était donc M et non XL — retenue avec exigence UX de
clarification. Traitée en lot 2 :

| # | Item | Taille |
|---|------|--------|
| ~~A5.1~~ | ~~Unification UI transform~~ — **traité autrement** : vraie transform per-move câblée (seeding spawn, `set_move_macro`, hot-swap réel, cues capturant/restaurant la transform) + sections distinctes « Move transform » (ce move, pivot propre centre) / « Global transform » (toute la scène, pivot origin) dans l'Inspector | M |
| ~~A5.2~~ | ~~Documentation~~ — **traité** : modèle deux scopes documenté (README + AGENTS.md) — composition worker local → merge monde | S |

## A6 — Ergonomie des track IDs

Format actuel : string de nombres séparés par virgules (node Objects,
settings). Le CLI sait déjà parser `1-5` — la syntaxe range existe dans
l'outil CLI mais pas dans l'UI. La TrackGrid du picker de capture de
pose est un composant de sélection visuelle déjà disponible.

| # | Item | Taille |
|---|------|--------|
| ~~A6.1~~ | ~~Syntaxe ranges~~ — **traité** (lot 3, 28 nov.) : `utils/trackIds.ts` parse/format partagés (miroir du parseur CLI — ranges inclusives, mixité, ranges inversées acceptées, cap anti-typo), 12 tests. Le node Objects accepte `1-4, 7, 9-12` | ~~S~~ |
| ~~A6.2~~ | ~~Picker visuel~~ — **traité** : bouton grille dans le champ Linked Tracks du node Objects → modal TrackGrid (même composant que le picker de la table) | ~~M~~ |
| ~~A6.3~~ | ~~Affichage compact~~ — **traité** : format condensé partagé (`1-4, 7` au lieu de `1,2,3,4+3`) dans la table des moves ; SlotTile dédupliqué vers l'util | ~~S~~ |

---

## Backlog technique reporté de 0.7.0

| # | Item | Taille | Origine |
|---|------|--------|---------|
| ~~B1~~ Poseramp endpoint — **traité** : frame finale exacte à t=T avant la sortie du worker (+ fade-out clampé à 0), test de régression dédié | ~~M~~ | sessions 0.7.0 |
| ~~B2~~ | ~~Findings F1–F5~~ — **traité** : F1 cue armée en Jeu, F2 scroll initial Conduite, F3 floats compacts dans le log OSC, F4 compteur ×N réel ; F5 déjà corrigé dans le merge runtime (manual positions émettent sans move) | ~~S/M~~ | lot 8, 28 nov. |
| ~~B3~~ plugin-examples — **traité** : clés `ports` obsolètes retirées des 3 manifests, chemin packer lemniscate corrigé | ~~S~~ | audit 0.7.0 |
| ~~B4~~ Exemple enrichi — **traité** : 3 poses canoniques dans le .hfg, round-trip live vérifié, 10/10 tests gardiens | ~~S~~ | captures |
| B5 | Question sémantique du geste/axe `front` — contradiction gelée, à trancher | — | gelé en 0.6.x |
| ~~B8~~ Faux positif « missing required node signalout » — **traité** : le validateur exigeait SignalOut même sur graphe vide, alors que vide = « pas de modulation » (état par défaut, accepté comme reset à la compile). Tout utilisateur ouvrant l'onglet Modulation d'un move sans modulation voyait « 1 error ». Fix : exigence seulement si le graphe est non-vide + test de régression | ~~S~~ | validation owner A2.1, 28 nov. |
| ~~B7~~ **traité** (lot 5, 28 nov.) : fallback web = modale de saisie d'un chemin serveur (`LoadPathModal` — le backend lit le fichier lui-même via `load_graph_from_file`, aucun upload requis) + « stop & load ? » (`StopLoadConfirmModal` — le refus playback propose stopper les moves puis charger au lieu du toast sec, partagé dialog natif/récents/fallback via `loadPathWithStopOffer`) | ~~M~~ | session owner 28 nov. |
| ~~B9~~ | ~~Resync d'état d'une page fraîchement connectée~~ — **traité** : `initShowSync` tire `get_show_snapshot` au boot, avec garde playback + retry de convergence déjà existants | ~~M~~ | lot 7, 28 nov. |
| ~~B6~~ **traité** (29 nov.) : copie canonique `global` dans le store — `buildShowEnvelope` et le cue store la lisent au lieu du buffer d'édition. Bug cousin corrigé au passage : capture de cue en contexte slot (même corruption) + `resetToDefault` qui écrivait le localStorage global en contexte slot. 6 tests de régression | ~~S~~ | lot 1 |

---

## Phasage proposé

**0.7.x (patchs)** — ~~B1, B3, B4~~ **traités** (28 nov.) · ~~B8~~ faux positif validation signal **traité** (28 nov., session A2.1) — la voie est libre pour 0.8.0

**0.8.0 « ergonomie & vérité »** — le lot cohérent UX+doc, faisable sans
changement architectural.

**État au 28-29 nov. — 9 lots livrés :**
- **lot 1** `bb87b18` — ~~A2.6+A2.7+A2.8+A2.9~~ clarification scope modulation + ~~B6~~ sérialisation : sélecteur Move/Global dans la barre de tabs, chips par origine, copie canonique `global` dans le store, labels friendly, saisie libre des params
- **lot 2** `5aeb34e` — ~~A5~~ transform : vraie transform per-move (spawn seede le spatial, `set_move_macro` live, cues capturent/restaurent) × global clarifié — composition validée live au bridge (3 × 1.5 = 4.5 exact)
- **lot 3** `102b40b` — ~~A6~~ track IDs : syntaxe ranges `1-4, 7, 9-12` (miroir CLI), picker visuel TrackGrid dans le node Objects, affichage condensé partagé
- **lot 4** `b70c50f` — ~~A3~~ toggles viewers : T/I clavier, ViewToggles overlay toolbar 3D + radar, menus contextuels vue au clic-droit canvas
- **lot 5** `e278ea1` — ~~B7~~ console web : fallback chemin serveur (`LoadPathModal`) + « stop & load ? » (`StopLoadConfirmModal`)
- **lot 6** `0748d40` — ~~A2.2–A2.5~~ accès modulation : clic-droit « Modulate », dot cliquable, focus de chaîne, manuel + capture dédiée
- **lot 7** `9bb067d` — ~~B9~~ resync page fraîche : pull initial du snapshot host au boot, gardé pendant playback
- **lot 8** `983d53e` — ~~B2~~ findings e2e F1–F4 traités, F5 confirmé déjà corrigé dans le runtime
- **lot 9** `9268211` — ~~A4.1+A4.5~~ infra doc minimale : skeleton mdBook/Pages + lint CI images + recette captures

**0.8.0 est fonctionnellement complète** — restent la version/release metadata et la vérification complète avant tag.

**0.8.1 (hotfix, 29 nov.)** — correctifs post-release validés au bridge réel :
- `a1cb6fa` modulation préservée lors des edits playback/transform (`update_animation_state` ne clear plus le graphe live absent de la projection frontend)
- `9250b4b` Settings accepte les ranges de track IDs documentées (`1-8`)
- `6d78ecf`+`e905d2e` analyse audio musicalement exploitable : bandes bass/mid/high en Hertz, RMS perceptuel dB, FFT adaptative, spectromètre de bandes log lissé
- `702a702` artefacts spectromètre supprimés (résolution BF, pente de bruit HF)
- `7c0a914` détection BPM réécrite : flux spectral + autocorrélation + gestion octave, verrouillage stable

**0.9.0 « documentation structurée »** — A4.2+A4.3+A4.4 : le livre
complet en ligne et in-app, cas d'usage.

**1.0.0 « champs de force »** — A1.1 (design note en amont, dès que du
temps de réflexion est disponible) puis A1.2+A1.3. Le jalon physique
majeur.

**Pistes de recherche parallèles** (sans engagement de release) :
contradiction `front` (B5), ABI plugins stateful (pré-requis éventuel
de physics-in-plugins), granularité par-viewer des prefs si l'usage
la réclame.

---

*Owner : compléter `owner_audit` au fil de l'eau — ce document sera
révisé à chaque nouvelle réflexion. Les items passent en plan détaillé
(doc dédiée) avant d'entrer en production, comme le veut l'usage du repo.*
