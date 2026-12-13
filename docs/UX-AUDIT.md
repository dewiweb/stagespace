# UX-AUDIT.md — registre expectation-first de toutes les interfaces

Document vivant. Complément de ROADTRIP.md (qui éprouve la mécanique :
« ce qui est implémenté fonctionne-t-il ») — ici on éprouve l'**attente** :
« ce qu'un utilisateur s'attend à trouver existe-t-il, et sinon, est-ce
guidé ». Doctrine rappelée : les gestes intuitifs doivent fonctionner ;
ce qui ne l'est pas doit être guidé/découvrable.

## Méthode (non négociable — acte 10 a prouvé pourquoi)

1. **Attentes listées AVANT toute lecture de code** — depuis les
   conventions du domaine (DAW, consoles lumière, éditeurs nodaux,
   visualiseurs 3D). Les listes ci-dessous ont été écrites « vierges » :
   ne pas les modifier après les tests pour se donner raison.
2. **Preuve visuelle obligatoire** — screenshot avant/après chaque
   verdict. Les sondes DOM/heuristiques de classes produisent des faux
   positifs (menu portal invisible, démarrage async trop lent pour la
   fenêtre d'observation — deux cas réels à l'acte 10).
3. **Vérification croisée code APRÈS le test aveugle** — jamais avant.
   Elle tranche les limites du harness (scroll natif, pointer capture)
   et documente l'intention.
4. **Un trou n'est un trou que s'il est reproduit** et sa sévérité
   estimée du point de vue de l'utilisateur en show, pas du développeur.

Sévérités : **P1** trou doctrine majeur (perte de données, réflexe
universel brisé, danger en show) — **P2** attente forte absente sans
alternative guidée — **P3** friction/micro-découvrabilité.

Statuts : ⬜ non testé · 🔍 testé, verdict rendu · 🩹 réparation en
cours · ✅ résolu · ⏸️ accepté/différé (décision documentée).

## Registre central des trous

| ID | sév | surface | trou | statut | acte |
|----|-----|---------|------|--------|------|
| UX-001 | P1 | Score | ~~pas d'undo pour les éditions de clips~~ — pile snapshot interceptant le `set` zustand, coalescence par signature+rythme (drag = un pas), ctrl+Z/Y routés dans la surface score. 9 tests + preuve visuelle delete→ctrl+Z→clip restauré | ✅ | 11 |
| UX-002 | P2 | Score | ~~marquee absente~~ — RÉSOLU test-first : lasso temps×lanes hybride (fenêtre temps du modèle + lanes DOM — les copies liées multi-lanes d'un clip comptent une fois), géométrie pure `marqueeGeometry` 11/11 + store `setClipSelection` 9/9. Machine à états sur window, seuil anti-clic, lasso vide = désélection, click parasite de fin de drag supprimé. **Validé live avec captures** : rectangle bleu visible à mi-geste, lasso positif ×2 clips (rings sur copies liées), dimension lane prouvée (même fenêtre temps sur lanes GLOBALES = zéro clip — les clips n'y vivent pas), lasso vide désélectionne, sélection survit au click de fin de geste | ✅ | 14 |
| UX-003 | P3 | Score | ~~double-clic lane inerte~~ — RÉSOLU : ouvre le picker au ms cliqué, garde lanes-courbes. Validé live natif (picker positionné + insertion au ms exact) | ✅ | 10 |
| UX-004 | P3 | Score | ~~ctrl+molette inerte~~ — RÉSOLU : listener non-passif sur la timeline, pinch trackpad inclus, ×1.25 par cran. Validé live : 60→75px/s | ✅ | 10 |
| UX-005 | P3 | Score | ~~démarrage async muet~~ — RÉSOLU : flag `playPending` (réentrance no-op, 4/4 tests) + bouton « ⏵ … » disabled/pulsant pendant le vol. Validé live : pending visible ~300ms, STOP stable au contrôle | ✅ | 10 |
| UX-006 | P1 | Score | ~~surface Score invisible au panneau `?`~~ | ✅ | 9 |
| UX-007 | P3 | Score | ~~ctrl+D absent~~ — RÉSOLU : multi-aware (même pattern que ctrl+C), chaque copie décalée de sa durée. Validé live natif : 1→2 clips | ✅ | 12 |
| UX-008 | P3 | Score | ~~glue absent~~ — RÉSOLU test-first : `glueClips` (même ref slot seulement — la fenêtre s'étend, union des spans ; repeat/couverture divergents → refus guidé explicite ; cues/events instantanés refusés). Ctrl+J + menu Edit + cheatsheet. 11/11 tests clipGlue. **Validé live** : refus guidé toasté, multi-select shift+pointerdown, merge exact dans le modèle (span union 1650→37850ms sur clips à repeat 30s, repeat/couverture préservés), undo atomique en un ctrl+z — captures ×4. Note : le rendu label-width des lanes globales (préexistant, sans rapport) masque la largeur réelle — le modèle fait foi | ✅ | 14 |
| UX-009 | P3 | Score | ~~zoom sans ancre~~ — RÉSOLU : molette centrée souris (écart 0px mesuré), boutons centrés curseur visible sinon centre viewport (écart 2ms). Géométrie pure scoreZoom 6/6 | ✅ | 12 |
| UX-010 | P1 | Atelier | ~~undo graphe cassé à double titre~~ — baseline posée en fin de load + invariant corrigé (recyclage de l'entrée quittée pour le redo, restauration `hist[idx]` sans décalage). 5 verrous graphUndoModel + test undoRedo réaligné sur la sémantique capture-avant de production. 1015/1015. **Validé live en production** : 2 ajouts → ctrl+z retire exactement 1 node par coup (plus de saut double), borne baseline respectée (undo inerte au graphe chargé), redo symétrique — preuves visuelles ×4 | ✅ | 12 |
| UX-011 | P3 | Atelier | box-select shift+drag : **fonctionnel** (confirmé par geste humain réel — le rectangle apparaît). Le trou résiduel était la découvrabilité : geste désormais documenté dans le cheatsheet (« Shift+drag on empty canvas ») | ✅ | 12 |
| UX-012 | P3 | Atelier | delete d'un node mid-chain : **le heal existait et marchait** (arity-1 compatible — l'audit testait Objects→Circular, non healable par construction ObjectSet≠Positions — conforme à la décision « les deux selon arité »). Le vrai bug, plus grave : delete+heal produisait 2 entrées d'historique — le 1er ctrl+z restaurait un état brisé qui n'a jamais existé. Réparé : `onNodesChangeWithHeal` fusionne removes+heals en une mutation atomique (Delete/Backspace et ctrl+X), validé live — un ctrl+z restaure tout | ✅ | 13 |
| UX-013 | P3 | Jeu | ~~pads figés~~ — RÉSOLU : mode « ⇄ arrange » dédié (décision : mur = espace spatial console, indépendant de la setlist — l'ordre des pads n'a jamais été la setlist). Drag pointer avec barre d'insertion non-déplaçante (la cellule-placeholder initiale déplaçait les cellules mesurées — feedback loop, off-by-one fin de ligne, corrigé), firing suspendu pendant le mode, Esc sort/annule. `moveSlotToIndex` store — insertion, clamp, no-op stable ; oscIndex identité stable préservée (#14 reste #14). 8+8 tests. **Validé live** : captures ×6 — mode, suspension tir, barre mi-geste, drop exact index 0 et fin de ligne, persistence reload | ✅ | 14 |
| UX-014 | P2 | Conduite | ~~Enter piégé~~ — RÉSOLU test-first : Enter contextuel (Conduite = cueGo armée/suivante, ailleurs = setlist inchangé), 3 verrous useLiveShortcuts, tooltip CUE GO + cheatsheet documentés. 1018/1018. **Validé live en 3 dimensions** : Conduite+Enter tire la cue armée sans avancer le setlist, Jeu+Enter reste setlist GO, Shift+Enter inchangé | ✅ | 13 |
| UX-015 | P3 | Conduite | ~~fade non éditable inline~~ — RÉSOLU : chip fade en bout de rangée (méta débarrassée de la fade pour éviter la duplication), clic → input inline — Enter/blur committent (clamp 0-30s, arrondi 0.1, invalide = annulation), Esc annule, stopPropagation complet (ni armement ni drag). Câblé sur les DEUX adapters : surface interne directe + fenêtre détachée via commande `cutfade:<id>:<sec>`. **Validé live** : captures ×3 — chip rendu, input ouvert sans armement parasite, commit 8→3.5s confirmé dans le modèle (`fade_duration: 3.5` au snapshot), restauration 8s par le même chemin | ✅ | 14 |
| UX-016 | P3 | Conduite | ~~réordonnement par drag absent~~ — RÉSOLU test-first : `moveCueToIndex` store (insertion ≠ swap adjacent de `moveCue` ; `currentCueIndex` suit la cue courante **par id**, invariant préservé ; 8/8 tests). Drag pointer avec seuil 6px (le clic arme / dbl-clic recall survivent), barre d'insertion horizontale non-déplaçante (leçon UX-013), rangée source estompée, suppress-click post-drop, drop à la source = no-op. Commande `cuemove:<id>:<idx>` pour la fenêtre détachée. cue_number = identité stable (le « 4 » suit la cue, pas la position — modèle console). Cheatsheet section « Cue list (Conduite) » ajoutée. **Validé live** : captures ×3 — barre mi-geste entre Calme et Transition avec source estompée, insertion exacte `1,2,3,5,6,4,7` confirmée modèle+DOM, drag ascendant inverse exact, persistence localStorage exacte, aucun armement parasite au drop | ✅ | 14 |
| UX-017 | P3 | Viewer 3D | ~~cadrer la sélection absent~~ — RÉSOLU test-first : touche **F** (réflexe Blender/Unity). Géométrie pure `frameSelection.ts` (13/13 tests) : sphère englobante AABB+rayon-max, distance = rayon/sin(min(vfov,hfov)/2) × marge 1.15, clamp aux bornes OrbitControls (2-30m), rayon plancher 1.5m pour un point unique, direction de vue **préservée** (orbite — recadrer ne désoriente pas). Priorité de sélection : multi-sélection manipulate > objet inspecté > tous les objets visibles (frame-all de repli). Vérité visuelle : positions des meshes, pas le pipeline. Gardes : pas de modifier, pas de champ texte/bouton, pas de modal, viewer visible (offsetParent). Cheatsheet documenté. **Validé live avec captures ×3** : vue large avant, gros plan centré exact sur l'objet #20 sélectionné au radar (objets #16-#25 en ligne), frame-all après désélection — direction de vue conservée dans les deux sens. Bonus session : persistence UX-015 re-validée par le chemin natif (fade 8s + ordre survivent au reload complet — l'échec de restauration initial était un artifact du harness synthétique) | ✅ | 14 |
| UX-018 | P2 | Transversal | ~~la GUI ne dit jamais sur quel fichier/show on travaille~~ — RÉSOLU test-first : `DocumentTitle` dans la barre de titre (zone centrale du chrome frameless) — basename du `currentShowPath` ou « untitled » honnête, bullet `•` warning quand dirty (même marqueur que le « Save • » du menu File — mécanisme unique), tooltip = chemin complet + état, troncature ellipsis. **Bonus cohérent** : synchro `document.title` (« • epilogue.hfg — STAGESPACE ») — l'onglet navigateur est le seul titre OS du remote UI (la fenêtre desktop frameless n'a pas de titre OS visible). Verrous `documentTitle.test.tsx` ×6 : basename seul rendu (pas le chemin), backslash Windows, untitled, bullet dirty/clean, tooltip chemin complet, titre d'onglet avec/sans marqueur. **Validé live** : captures — « show-score-test.hfg » centré en barre de titre, dirty propagé dans la barre (`•` orange visible) ET l'onglet en même temps | ✅ | 15 |
| UX-019 | P2 | Viewer 3D | ~~outils du mode draw indiscernables des sélecteurs de mode~~ — RÉSOLU test-first : dans la palette, modes (Select/Assign/Draw — structurel : ce que le viewer ENTIER fait) et outils draw (freehand/place/edit/primitives — subordonné : verbe dans le studio) étaient les mêmes boutons carrés w-7 h-7 avec le même remplissage accent à l'état actif — deux pilules bleues adjacentes (le crayon-mode et le crayon-outil !) strictement impossibles à hiérarchiser. Deux langages distincts désormais : **mode actif = plein** (`bg-accent text-gray-950`, inchangé — un seul bouton plein à la fois dans la colonne) ; **outil actif = outline** (`border-accent/60 bg-accent/10 text-accent` — pattern déjà présent dans PosesPanel) ; **les outils vivent dans une boîte en retrait** (`data-draw-toolbox`, bg-black/40 + border) visuellement subordonnée dans la colonne. Verrous `drawPaletteHierarchy.test.tsx` ×3 : mode plein / outil jamais plein + marque accentuée, outils dans la boîte et modes dehors, inactif sans marque. **Validé live** : styles calculés — modeDraw fond `rgb(59,130,246)` opaque hors boîte, freehand actif fond `rgba(59,130,246,0.1)` + bordure `rgba(59,130,246,0.6)` dans la boîte, place inactif gris transparent ; capture palette en draw mode | ✅ | 15 |
| UX-020 | P2 | Atelier / Jeu | ~~les lignes de la MovesTable portent 10+ contrôles inline — la ligne est trop large, le nom est comprimé~~ — RÉSOLU test-first, refonte complète en deux niveaux après analyse des redondances. **Constat de départ** : la table en `<table>` demandait ~500px (commentaire `overflow-x` dans le code) — colonne SET `▲ n ▼ ×` (4 contrôles) + colonne ACTIONS (6-8 boutons : preview, play/stops, edit, hot-swap, transform, duplicate, delete) + nom comprimé à ~90px. **Clé de l'analyse** : le modal « transform » de la ligne éditait `slot.macros` — les MÊMES données que la section « Move transform » de l'inspecteur (projection `slotToAnimation` + write-through, vérif code) — duplicate divergent, pas simple redondance ; template/tracks étaient déjà éditables à l'inspecteur aussi. **Design retenu avec l'utilisateur** : ligne 1 = identité + verbes primaires (transport, édition graphe, overflow ⋯) ; ligne 2 = chips compactes (template, tracks `Ntr · plage`) qui ouvrent les pickers — l'édition détaillée vit à l'inspecteur. **Découpage setlist arbitré** : l'ordre se construit/édite dans les DEUX surfaces — Atelier sans DnD (un seul contrôle par ligne : ★ ajout hors-setlist, badge `★n` cliquable → menu Move up/down/top/end/remove — le cluster `▲▼×` supprimé) ; Jeu avec **drag-reorder** des rows setlist (mécanique cues UX-016 : seuil 6px préserve tap=select, barre d'insertion non-déplaçante, pas de mode arrange — la row n'est pas une surface de tir). Verbes secondaires (preview, duplicate, hot-swap, ±setlist, delete) dans le menu ⋯ **partagé avec le clic-droit** (même builder `slotMenuItems` — pattern MEN). Le fade GO (`fadeDuration`) relocalisé dans l'inspecteur Playback en « GO crossfade » — il n'avait rien à faire dans un modal « transform ». `moveSetlistItemTo` ajouté au store (insertion directe, sert les deux surfaces). Verrous : MovesTable.test ×34 dont ×15 nouveaux (verbes primaires inline / secondaires absents, ⋯ complet, partage clic-droit, badge position + top/end/remove, chips pickers, modal transform absent) + moveSlotsSlice ×6 (moveSetlistItemTo). **Validé live** : captures rows allégées + menus ouverts, Move down/up fonctionnel avec disabled dynamiques corrects (grisé en position 1), drag Jeu `Duo + Halo` #3→#1 prouvé par re-sondage des noms + barre teal et rangée estompée visibles mid-drag, tap préservé sans reorder, drop-à-l'origine = no-op, Esc ferme sans panic | ✅ | 16 |
| UX-021 | P2 | Transversal | ~~les tab strips des panneaux gauches Atelier et Jeu parlent deux langages sans logique~~ — RÉSOLU acte 18 : **un seul composant** — le strip custom du Jeu (simples boutons, ni ARIA ni clavier) supprimé au profit du `TabPanel` partagé, qui gagne le langage de chrome unifié aligné sur les en-têtes de section de toute l'app : `uppercase font-bold tracking-wider`, actif = texte blanc + barre accent + tinte `accent/10` (union des deux marqueurs historiques), compteurs dans les labels des tabs de collections **dans les deux surfaces** (`Moves 14`, `Cues 19` en atelier comme en jeu). Padding px-3→px-1.5 + leading-tight pour que « SETLIST 14 » tienne en une ligne dans les 106px/tab du jeu et que le wrap éventuel (atelier très étroit) reste un empilement compact. Verrous `TabPanel.test.tsx` ×4 (langage uppercase bold, marqueur actif unique, compteurs passthrough, ARIA + navigation flèches). **Validé live** : captures — strip jeu one-liner propre, atelier compact, même grammaire aux deux surfaces | ✅ | 18 |
| UX-022 | P2 | Atelier | ~~les cibles d'action des rows moves font 10-15px de haut~~ — RÉSOLU acte 18 : hitbox `min-w-6 min-h-6` (24×24 — le minimum WCAG) sur les 7 verbes de ligne 1 (★/★badge/play/stops/edit/⋯) et les chips template/tracks de ligne 2, compensée visuellement par **marge négative verticale** (`-my-1`/`-my-0.5`) — le glyphe reste compact, la densité UX-020 est préservée. **Validé live par mesure** : cibles 24×24 exactes (25x24, 24x24…), hauteur de row 53px contre 52 avant — quasi inchangée. Verrous `MovesTable.test` ×2 (classes de hitbox sur play/edit/overflow + étoile setlist). Leçon retenue : hitbox et glyphe sont deux tailles indépendantes — on peut compresser le visuel sans compresser la cible | ✅ | 18 |
| UX-023 | P3 | Jeu | ~~PosesPanel se dégrade dans la colonne étroite~~ — RÉSOLU acte 18 : titre rendu insécable (`whitespace-nowrap`) + contrôles goto/easing regroupés en un seul bloc `ml-auto` dans un conteneur `flex-wrap` — en colonne 320px le titre tient entier sur la ligne 1 et les contrôles passent proprement en ligne 2 alignés à droite, au lieu de casser le titre mot par mot sur 3 lignes avec « goto » collé. Verrou structurel dans `PosesPanel.test` ×1. **Validé live** : capture du rendu deux-lignes propre dans la colonne jeu | ✅ | 18 |
| UX-024 | P3 | Atelier | ~~le langage carte vs flat n'a pas de sémantique stable~~ — **résolu (acte 19, arbitrage utilisateur : option 1)** : la règle de facto est écrite, rien à changer au code. **Règle** : rows flat = items d'une collection ordonnée (moves, cues, setlist — identité + verbes inline) ; cartes = entités de configuration autonomes (zones, règles kinematics — contenu multi-lignes, édition structurée). Les ornements d'en-tête (badge icône + compteur pour Moves/FX, rien pour Cues/Poses/Rec/Log) restent une instabilité mineure non bloquante — le compteur de tab strip unifié (UX-021) porte déjà l'information | ✅ | 17→19 |
| UX-025 | P2 | Atelier+Jeu | ~~les rows de poses répètent la maladie pré-UX-020~~ — acte 19, mesuré avec contenu réel (4 poses capturées live) : le nom n'a que 105px (37% de la row 283px) contre 123px de 4 boutons inline (A morph, goto, snap, ×) — « Ouverture cercle » tronque en « Ouverture cer… ». Même doctrine deux-niveaux que les rows moves : ligne 1 = identité + verbes de tir primaires (goto/snap — le point de la surface live), ligne 2 = métadonnée tracks + verbes secondaires (morph A, delete ×) — hitbox et glyphe restent indépendants | ✅ | 19 |

---

## Surfaces et attentes à éprouver

Légende actes : quand un roadtrip éprouve une surface, il coche les
attentes (remplies ✅ / absentes ❌ / partielles ≈) avec renvoi screenshot
et verse les trous au registre central.

### 1. Score (timeline) — domaine : DAW (Reaper, Live, Logic)

Acte 10 — premiers verdicts rendus (voir ROADTRIP). Reste à éprouver :

| attente | verdict | preuve |
|---------|---------|--------|
| drag clip avec preview live du drop (snapping visible) | ✅ acte 12 | screenshot mid-drag : clip suit à 4.0s AVANT pointerup, snap 50ms exact, ligne d'insertion verticale orange |
| trim des bords avec aperçu du contenu | ≈ acte 12 | resize live même mécanique que move (vérif code — poignées câblées) ; pas d'aperçu du contenu sous le bord |
| glue/merge de clips adjacents | ✅ acte 14 | UX-008 résolu — ctrl+J, refus guidés, merge exact validé live, undo atomique |
| ripple delete (fermer le trou) | ✅ acte 12 | move ripplé exact au pixel (+120px/4 clips, delta net 2.0s) ; implémentation removeClip présente |
| duplication ctrl+D | ✅ acte 12→14 | UX-007 résolu — validé live |
| zoom suit le curseur de lecture / la souris | ✅ acte 14 | UX-009 résolu — curseur si visible, centre sinon |
| scroll horizontal automatique en lecture (follow) | ✅ acte 12 | défaut ON persisté, page-flip ré-ancre à 20% — vue scrollée 00:32-50 en lecture (screenshot) |
| pinch trackpad zoom | ⏸️ acte 12 | non testable en harness — ctrl+wheel absent de toute façon (UX-004) |
| muting lane évident visuellement sur les clips couverts | ✅ acte 12 | opacity 0.4 lane entière + nom barré + carré orange — screenshot T1/T2 vs T3+ |
| undo couvre TOUTES les mutations (UX-001) | ❌ acte 10 | |
| marquee multi-select (UX-002) | ✅ acte 14 | résolu — lasso temps×lanes validé live, lane-dimension prouvée |

### 2. Atelier (éditeur nodal) — domaine : Blender, Max/MSP, TouchDesigner

Attentes vierges — aucune n'a été éprouvée expectation-first :

| attente | verdict | preuve |
|---------|---------|--------|
| drag fond → pan ; molette → zoom au pointeur | ✅ acte 12 | pan visuel confirmé ; zoom scale 1.5→2.0 avec compensation translate (signature pointeur) |
| drag fond → box-select multi-nodes | ✅ acte 12 | shift+drag fonctionnel (geste humain) — documenté cheatsheet (UX-011) |
| delete chaîne → reconnexion auto | ✅ acte 13 | heal plugdata live validé (arity-1 compatible) + undo atomique réparé (UX-012) — les cas non univoques restent du delete simple, par design |
| ctrl+Z undo édition graphe | ✅ acte 12 | UX-010 résolu — pas-à-pas exact, borne baseline, redo symétrique, preuves visuelles |
| double-clic fond → palette rapide | ✅ acte 12 | ctrl+K validé visuellement (modal Add node riche, navigation documentée) ; dblclick câblé (vérif code) |
| drop fil sur fil → insertion | ✅ acte 12 | mieux : double-clic fil → QuickAdd filtré aux types des 2 bouts (vérif code) |
| copier/coller cross-tabs | ✅ acte 13 | ctrl+C/V natifs live : copie offsetée + sélectionnée ; cross-tab REFUSÉ avec toast explicite « 1 node skipped — not valid in the Global FX graph » — mieux que le paste aveugle ; ctrl+X/D câblés (même hook) |
| zoom-to-fit | ✅ acte 13 | bouton Fit View (scale 1.96→1.24 recadré) + fit AUTO au switch de tab + zoom-sur-coupables au clic d'issue ; pas de touche dédiée (nit) |
| renommage instance simple | ✅ acte 13 | double-clic titre → édition inline, Escape annule (preuves visuelles) ; nit : pas de select-all à l'ouverture |
| feedback visuel de l'activité | ✅ acte 13 | edges Positions/Signal animées SEULEMENT quand le graphe édité joue (1live→animées, idle→statiques) — design véridique documenté ; validation live « dead nodes » nommés |
| grille / rangement | ❌ acte 13 | position libre sans snap (grille de points décorative), aucune commande align/arrange — cosmétique, graphes petits |

### 3. Jeu (pads live) — domaine : Launchpad, Ableton Session, ailes de régie

| attente | verdict | preuve |
|---------|---------|--------|
| tap pad → play/stop, état visible immédiat | ✅ acte 13 | vert « fade in » dans la frame du clic, chip LIVE en barre, « 1 LIVE » — preuve visuelle |
| feedback positions/objets temps réel | ✅ acte 13 | radar : deltas massifs entre 2 sondes à 1,2s (dot1 1191,392→1294,252) — positions live |
| PANIC toujours visible et atteignable | ✅ acte 13 | double présence permanente (top-right + bottom-left, rouge, tous screenshots) + Escape |
| drag pour réorganiser les pads | ✅ actes 13-16 | UX-013 résolu (mode arrange pads) + UX-020 — drag-reorder des rows setlist validé live (seuil 6px, barre teal, tap préservé) |
| hold momentary découvrable | ✅ acte 13 | tooltip exact « tap = play, hold ≥350ms = momentary » ; comportement validé live (joue au maintien, stoppe au relâche) |
| réponse tactile <100ms | ✅ acte 13 | transition visuelle mesurée à +27ms après le clic (sondage 8ms) |
| objets tenus/override évidents | ✅ acte 13 | badge « 1 OVERRIDE » orange permanent + « 2-manual » + légende radar move/manual/hold/park/freeze |
| gestes (explode/converge/orbit) guidés | ✅ acte 13 | tooltips physiques explicites avec force et amorti (« Radial burst — 3 m/s force — damped to rest ») |

### 4. Conduite (cue list) — domaine : QLab, grandMA, ETC Eos

| attente | verdict | preuve |
|---------|---------|--------|
| GO énorme, toujours visible, Enter/Espace | ✅ acte 13 | bouton CUE GO géant ✅ + UX-014 résolu : Enter contextuel documenté (cheatsheet + tooltip bouton) |
| cue armée distincte de la courante | ✅ acte 13 | rangée orange armée + NEXT bascule ; courante = zone NOW séparée + « busked — no current cue » honnête |
| prochaine cue lisible sans scroll | ✅ acte 13 | NEXT en grand au centre, permanent |
| fade time éditable inline | ✅ acte 14 | UX-015 résolu — chip éditable inline, commit confirmé modèle en live |
| réordonner par drag | ✅ acte 14 | UX-016 résolu — drag insertion + barre, ordre exact validé live dans les deux sens |
| double-clic ne tue pas la scène par accident | ✅ acte 13 | click=arm sans effet scène, recall exige le double-clic, tooltip « replaces the whole scene » — protection délibérée documentée |
| état timecode/chase visible | ✅ acte 13 | badge « TC lost » orange honnête sans signal + badges TC par cue + LOG « TC chase » |
| feedback post-recall | ✅ acte 13 | LOG timestampé avec coalescence (« TC chase ×2 »), « 1 move live », NOW/NEXT véridiques |

### 5. Viewer 3D / radar — domaine : Blender, visualiseurs (L-ISA, SPAT)

| attente | verdict | preuve |
|---------|---------|--------|
| orbite au drag, pan, zoom | ✅ acte 13 | orbite validée visuellement (grille pivotée en perspective) — instruction intégrée « empty drag = orbit » ; « drag object/zone = move » documenté dans la vue |
| clic objet → sélection + inspecteur | ✅ acte 13 | carte inline « #19 move actif + positions live + park » synchronisée viewer ET radar, xyz temps réel |
| clic vide → désélection | ✅ acte 13 | carte disparue des deux vues au clic vide |
| cadrer la sélection | ✅ acte 14 | UX-017 résolu — touche F, frame sélection/all validé live, direction orbitale préservée |
| hiérarchie visuelle modes / outils (niveaux distincts) | ✅ acte 15 | UX-019 résolu — mode plein / outil outline + boîte en retrait, preuve styles calculés |
| vues ortho dessus/face/côté | ✅ acte 13 | Free/Top/Front/Side — bascule orthographique véridique (bouton actif confirmé, projection uniforme) |
| repère d'échelle/grille | ✅ acte 13 | grille au sol + xyz live permanents + radar « FRONT - 6m » |
| release/park découvrable depuis le viewer | ✅ acte 13 | bouton park dans la carte de sélection + « Clear overrides » global en toolbar |

### 6. Transversal — toutes surfaces

| attente | verdict | preuve |
|---------|---------|--------|
| indicateur dirty | ✅ acte 13 | bullet « Save •Ctrl+S » dans le menu File — preuve visuelle |
| confirmation avant destruction | ✅ acte 13 | modal New Show exemplaire — périmètre exact « Clear everything… The venue is kept: tracks, OSC config survive » |
| Esc cohérent (dépile avant panic) | ✅ acte 13 | modal fermé au Escape sans panic ni destruction — preuve visuelle |
| undo cohérent entre surfaces | ✅ acte 13 | périmètre explicite dans le cheatsheet : « Undo graph edit » + « score edits — clips, markers, curves » — deux domaines documentés |
| erreurs backend visibles | ✅ actes 9-13 | toasts tout au long : drops invalides guidés, « 1 node skipped », validation live, OSC errors |
| raccourcis inactifs en saisie texte | ✅ acte 13 | garde centrale isTextField + BUTTON-focus + modal + anti-repeat (vérif code — harness input non concluant) |
| premier lancement guide | ✅ acte 13 | WelcomeModal propose les example shows ; guidance permanente in-vide (« Click or drag onto canvas · Ctrl+K quick-add », tooltips partout) |
| document courant visible (nom du fichier + dirty) | ✅ acte 15 | UX-018 résolu — titlebar + onglet navigateur, validé live |

---

## Journal des actes

- **acte 9** (ROADTRIP) — mécaniques Score validées + découvrabilité `?`
  réparée (UX-006 fermé)
- **acte 10** (ROADTRIP) — premier audit expectation-first, Score :
  méthode forgée, UX-001..005 versés, 2 faux positifs harness démasqués
- **acte 11** — recon transversale undo (périmètre par domaine,
  graphe seul couvert) + UX-001 RÉSOLU : pile snapshot centralisée,
  modal `?` synchronisé. Leçon design : la coalescence par temps
  seul fusionne des ops distinctes — signature de clés + fenêtre
  courte depuis la dernière mutation (pas la dernière capture)
- **actes 12-14** — cartographies complètes des 6 surfaces + résolutions
  UX-007..017 (voir tables et registre — tous ✅)
- **acte 20** — la pose système virtuelle `origins` : les positions de
  repos deviennent un citoyen de première classe du langage poses.
  Intuition utilisateur : les origines vivent dans le système
  (track_positions — le design doc des poses les décrivait déjà comme
  des « positions nommées implicites, une seule par track ») sans être
  exposées comme pose. Avant l'acte, le seul retour aux origines était
  le panic/revert — instantané, brutal, tuant tout. **Design** : pose
  virtuelle reconstruite live à chaque résolution (jamais un snapshot —
  une copie figée deviendrait stale à chaque édition trackpos), nom
  réservé `origins` aligné sur le vocabulaire d'ancrage existant
  (`AnchorMode::Origin` — arbitrage utilisateur contre « home »
  consoles et « origin » singulier), verbe complet (goto/snap/morph
  source ou cible — `morph origins → X` = lever de rideau spatial).
  **Composition honnête** : les tracks ayant une origine définie
  uniquement — exactement la sémantique d'`emit_rest_positions`,
  jamais de position inventée ; la pose n'existe que si au moins une
  origine est définie (invariant anti-bruit). **Résolution canonique
  unique** `resolve_pose` — table utilisateur d'abord (une entrée
  legacy n'est jamais masquée), fallback virtuel — injectée à tous les
  points de lecture : pose_list, snap, spawn_pose_ramp (goto/morph),
  morph source-check, snap du scheduler score, et critique : le
  snapshot PoseResolver du compile (sans quoi `pose:origins` aurait
  été accepté en commande mais non résolu dans la rampe). Écriture
  refusée partout (capture/save/delete/rename, filtrage au load .hfg
  legacy) — une copie figée des origines serait un mensonge par
  construction. **UI** : row épinglée en tête du panneau poses,
  marqueur ⌂ + italique, pas de × delete, ghost-preview fonctionnel
  (bonus authoring : voir où sont les repos sans rien tirer). OSC
  uniforme : `/stagespace/pose/goto origins 4` — aucun chemin spécial.
  Leçon design : quand le système possède déjà une vérité implicite,
  l'exposer dans le langage existant vaut mieux qu'ajouter un verbe —
  zéro mécanique nouvelle, toute la machinerie poses (rampe oneshot+hold,
  morph, ghosts, score clips, OSC) a été héritée gratuitement.
  **Validé live end-to-end** : trackpos posées par OSC → pose_list
  expose origins avec les bonnes positions ; placement manuel à
  (10,10,10) puis `goto origins` — rampe visible en cours (6.3,7.3 à
  t+0.4) puis arrivée exacte (-4,0,0) tenue en hold, skipped [9]
  honnêtement rapporté ; capture/save/delete sur le nom réservé refusés
  avec message clair ; UI épinglée ⌂ italique sans ×, warning 3/4
  tracks exact. Piège évité de justesse : resolve_pose re-locke
  merge_runtime pour la virtuelle — l'appeler avec le lock déjà tenu
  (resolve_pose_anchor_capture) aurait été un deadlock ; l'ordre des
  acquisitions est documenté au point d'appel.
  **Trou de rafraîchissement comblé au retour utilisateur** (« set
  origin here » nourrit-il la pose ?) : oui côté backend dès le
  premier commit — prouvé live (track sans origine apparaissant dans
  pose_list sans capture, édition reflétée immédiatement) — mais le
  STORE frontend ne re-queryait pas : dans l'atelier, tab poses et
  canvas simultanés, la row restait stale (« 4/5 » affiché pour 6
  réelles). Refresh ciblé après mutation trackpos — unitaire
  (doSetTrackPosition, qui couvre menu contextuel ET OSC, un seul
  point pour deux chemins) et bulk (import/clear .hol) — même pattern
  MEN-05 que refreshParkFeedback. Validé end-to-end : edit OSC
  trackpos sur une 7e track, row 5/6 → 5/7 SANS remontage du panneau.
  Leçon : une vérité live côté backend ne suffit pas — chaque chemin
  de mutation doit réveiller les surfaces qui la montrent, surtout
  quand elles cohabitent à l'écran avec le geste d'édition.
- **acte 19** — jugement du tab Poses avec contenu réel + clôture UX-024.
  Demande utilisateur : le tab poses ne pouvait pas être jugé vide — 4
  poses capturées live sur le vrai show (24 tracks, positions réelles
  prises à différents moments d'un move en cours — la capture exige des
  positions connues : « Nothing to capture » sinon). Captures des deux
  surfaces + mesures computed-style. **Ce qui tient** : header responsive
  propre avec contenu (UX-023 confirmé), compteur « Poses 4 » live dans
  les deux surfaces, rows strictement identiques Atelier/Jeu (composant
  partagé effectif — la bonne mécanique). **Le trou — UX-025, mesuré** :
  le nom d'une row n'a que 105px soit 37% de la row 283px, contre 123px
  pour les 4 boutons inline (A morph / goto / snap / ×) — « Ouverture
  cercle » tronque en « Ouverture cer… ». Exactement la maladie des rows
  moves pré-UX-020, dans un composant qui n'avait pas encore été passé
  au crible de la doctrine. **Fix** : restructure deux-niveaux — ligne 1
  = identité (flex-1, toggle ghost 3D) + verbes de tir primaires goto/
  snap désormais pleinement visibles (leur semi-transparence hover était
  une remise en cause de leur statut primaire en surface live) ; ligne 2
  = métadonnée tracks (dont warning patch) + verbes secondaires (morph A,
  A→B conditionnel, delete × en hover-reveal). Verrou test-first ×3
  (structure data-pose-line1/line2, ≤2 boutons en ligne 1).
  **Validé live dans les deux surfaces** : zone nom 105px→158px en
  atelier (283px) et 173px en jeu (320px) — zéro troncature mesurée sur
  les 4 noms réels dont « Ouverture cercle » ; workflow morph intact
  (A armé sur la source, A→B conditionnel sur les cibles en ligne 2) ;
  2 boutons exactement en ligne 1. **Bug latent débusqué au passage** :
  la suite vitest sortait 1 de façon flaky sur « issues is not iterable »
  (NodeEditor) — diagnose_graph peut rendre undefined en cas de réponse
  malformée et crashait le useMemo au render suivant, selon le timing ;
  garde Array.isArray ajoutée (sécurité live : une réponse backend
  malformée ne doit jamais crasher le render). **UX-024
  clos par arbitrage utilisateur (option 1)** : la règle de facto est
  écrite au registre sans toucher au code — rows flat = items de
  collection ordonnée, cartes = entités de configuration autonomes ; FX
  était déjà cohérent. Leçon de l'acte : un composant partagé hérite des
  audits de ses consommateurs seulement si on l'audite lui-même — le
  roadtrip acte 17 avait validé la MÉCANIQUE de partage sans éprouver le
  CONTENU des rows, faute de données réelles dans le panneau. Un tab vide
  ne peut pas être jugé : peupler avant d'auditer.
- **acte 18** — résolution des trois trous de cohérence de l'acte 17
  (UX-024 resté ouvert — question de design soumise à l'utilisateur).
  UX-021 : migration du strip jeu vers TabPanel — un seul composant de
  chrome dans l'app ; le langage retenu est celui des en-têtes de
  section (uppercase bold tracking-wider) puisque c'est lui qui était
  déjà dominant dans l'app. UX-022 : hitbox 24px par marge négative —
  la densité visuelle et la taille de cible sont indépendantes. UX-023 :
  wrap propre par bloc plutôt que casse intra-titre. Leçon transversale
  de l'acte : la cohérence ne signifie pas l'uniformité — les deux
  surfaces gardent leurs densités, c'est la GRAMMAIRE (composant,
  marqueurs, compteurs, cibles minimales) qui est unifiée
- **acte 17** — roadtrip cohérence des panneaux gauches Atelier/Jeu,
  mené sur captures bridge + mesures computed-style. Inventaire :
  Atelier = section SHOW à 6 onglets (Moves/Cues/Poses/FX/Rec/Log) +
  section TEMPLATES sous Moves ; Jeu = 3 onglets (Setlist/Cues/Poses).
  **Ce qui est cohérent, à préserver** : (1) CuelistPanel et PosesPanel
  sont littéralement les mêmes composants dans les deux surfaces, avec
  adaptation readonly en Jeu — la bonne mécanique ; (2) la tinte de
  sélection des rows est identique au centième (`rgba(59,130,246,0.1)`) ;
  (3) les en-têtes de section uppercase tracking-wider gris sont un
  langage stable partout ; (4) la différenciation des cibles (44px live
  / compact authoring) est un principe défendable — c'est son exécution
  qui dérape (UX-022). **Quatre trous versés** : UX-021 (tab strips —
  deux grammaires : 12px/500 mixed-case sans compteurs + ARIA complet +
  navigation clavier à l'atelier, 15px/700 UPPERCASE avec compteurs +
  simples boutons en jeu ; le marqueur actif lui-même diffère), UX-022
  (cibles des verbes de rows atelier mesurées à 10-15px de haut — sous
  tout minimum), UX-023 (PosesPanel non responsive, en-tête cassé sur
  3 lignes dans la colonne 320px du jeu), UX-024 (carte vs flat sans
  sémantique — les rows setlist sont flat malgré leur look carte, seul
  FX utilise de vraies cartes). Leçon méthode : le computed-style
  dément parfois l'impression visuelle — les rows setlist du jeu
  semblent être des cartes arrondies, ce sont les boutons play 44px
  arrondis qui créent l'illusion ; mesurer avant de conclure
- **acte 16** — UX-020 : refonte des lignes MovesTable (deux niveaux,
  verbes primaires inline / secondaires en overflow partagé avec le
  clic-droit) + drag-reorder de la setlist dans la surface Jeu. Leçons :
  (1) avant de réorganiser des contrôles, vérifier ce que les autres
  surfaces éditent déjà — le modal « transform » dupliquait l'inspecteur
  en écrivant les mêmes données (divergence possible), la suppression
  valait mieux que le déplacement ; (2) le découpage des surfaces se
  discute par verbe, pas par surface entière — l'appartenance setlist
  reste une décision d'authoring (atelier), l'arrangement fin est une
  répétition (jeu, au drag) ; (3) harness — un drag synthétique compressé
  dans un seul tour JS ne voit jamais l'armement React (les closures
  d'effet ne se rafraîchissent qu'entre les frames) : il faut des ticks
  asynchrones entre les pointermove, exactement comme le scrub de
  l'acte 6 ; (4) retour utilisateur post-merge : le drag capturait les
  titres des rows survolées — la sélection de texte native partait au
  passage du pointeur. Le pad SlotTile portait `select-none`, la row
  non — asymétrie corrigée à la racine du composant (couvre tous les
  consommateurs), validé live : `user-select: none` calculé sur tout le
  contenu, sélection vide après drag. Leçon : une rangée-interactive
  est un contrôle, jamais du texte de document — vérifier select-none
  à l'ajout de tout drag sur une surface textuelle
- **acte 15** — deux trous remontés par l'utilisateur en usage réel :
  UX-018 (document courant invisible — la donnée existait dans le
  session store, elle n'était affichée nulle part) et UX-019 (palette
  viewer : modes et outils draw dans le même langage visuel — deux
  pilules bleues adjacentes indiscernables). Leçon design UX-019 : les
  niveaux structurel/subordonné doivent porter des langages distincts
  (plein vs outline + regroupement en retrait) — la couleur seule ne
  suffit pas quand la même couleur code « actif » aux deux niveaux
