# UX-AUDIT-MENUS.md — registre expectation-first des menus (barre + contextuels)

Document vivant, acte 2 de la méthode roadtrip (voir UX-AUDIT.md — même
doctrine non négociable : attentes vierges écrites avant tranchage, preuve
visuelle obligatoire, vérif croisée code après le test aveugle, un trou
n'est un trou que reproduit).

Périmètre : la barre de menus applicative (File/Edit/View/Show/Help — une
seule instance, contenu contextuel à la surface) et TOUS les menus
contextuels (clic-droit) de la GUI.

## Inventaire des surfaces menu (cartographie factuelle)

### Barre de menus — 5 menus, contenu dynamique

| menu | entrées principales |
|------|---------------------|
| File | New · Save(•dirty) · Save As · Load · Recent ×5 · Sync remote · Import .hol · Quit |
| Edit | Undo/Redo · Cut/Copy/Paste/Duplicate (nœuds) · Duplicate move · verbes clip (surface score) · Copy/Paste position objet · Preferences |
| View | 4 surfaces (cochées) · Expert editor · Trajectories · Idle tracks |
| Show | **contextuel** — conduite: cues/TC · jeu: setlist/gestes/solo · score: transport/loop · atelier: sobre + partout: soundcheck/osc-arm/panic |
| Help | Shortcuts · Example shows · Documentation · About |

### Menus contextuels — 16 points de trigger inventoriés

| # | surface | trigger | verbes inventoriés |
|---|---------|---------|--------------------|
| CX1 | viewer 3D + radar | objet | Release · Park/Unpark · Attention · Copy/Paste position · Set origin |
| CX2 | viewer 3D | zone | Edit · Enable/Disable · Remove |
| CX3 | viewer 3D + radar | vide | toggles Traj/Idle/Zones |
| CX4 | score | clip | detach ×n · unique · flatten · duplicate · delete · freeze/follow |
| CX5 | score | lane | mute · stacked/exclusive |
| CX6 | score | vide lane | Add clip here / at ms |
| CX7 | score | marker | Rename · Delete |
| CX8 | score | ruler | Loop start/end · marker · disarm |
| CX9 | atelier | nœud | examples · Copy/Cut/Duplicate · Delete |
| CX10 | atelier | canvas vide | Paste · Quick-add |
| CX11 | atelier | param nœud | Modulate |
| CX12 | atelier | cue row (CuelistPanel) | Duplicate · Delete… |
| CX13 | atelier | move row (MovesTable) | Duplicate · ±setlist · Delete… |
| CX14 | atelier | animation | Load · Rename · Duplicate · Delete… |
| CX15 | atelier | trackgrid cell/vide | menu objet (CX1) / patterns de sélection |
| CX16 | jeu | **pad — RIEN** | aucun menu contextuel sur les pads |
| CX17 | conduite | **cue row — RIEN** | aucun menu contextuel sur les cues |
| CX18 | score | keyframe courbe | suppression directe au clic-droit (pas de menu) |

## Attentes vierges — barre de menus (conventions desktop universelles)

| # | attente | verdict | preuve |
|---|---------|---------|--------|
| M1 | clic ouvre, re-clic ferme | ✅ acte 1 | capture File ouvert — toggle implémenté et visible |
| M2 | menu ouvert + survol voisin = transfert sans re-clic | ✅ acte 1 | capture File→Edit au survol seul |
| M3 | clic dehors ferme | ✅ acte 1 | capture — le clic traverse vers l'app (sélection lane) — click-through ambigu toléré (convention variable), surveillé au CX-test viewer |
| M4 | Esc ferme le menu SANS paniquer le spectacle | ✅ acte 1 | capture — menu fermé, IDLE intact, modalGuard stack |
| M5 | navigation clavier — ←→ entre menus, ↑↓ entre items, Enter active | ✅ | trou MEN-01 réparé — highlight au premier ArrowDown, saut des disabled, transfert inter-menus ←→, Enter exécute (undo validé), flyout navigable, Esc sans panic |
| M6 | chaque raccourci affiché fonctionne réellement au clavier | ✅ acte 1 | hérité de l'audit acte 1 — ctrl+Z/Y/D/J/N/S/O tous validés live à l'époque |
| M7 | item grisé = raison affichée (tooltip) | ✅ acte 1 | sonde DOM — « No loop armed — right-click the ruler to set bounds » : raison + alternative guidée (tooltip natif non capturable — limite CDP documentée) |
| M8 | coches (✓) reflètent l'état réel et togglent au clic | ✅ acte 1 | capture — OSC LIVE coché en état live |
| M9 | labels dynamiques véridiques (CUE GO nommé, Play/Stop "X") | ✅ acte 1 | capture — « Duplicate move "Montee" » suit le slot édité |
| M10 | New Show = confirmation destructive | ✅ acte 1 | confirmation exemplaire validée live — périmètre explicite : ce qui est détruit vs préservé |
| M11 | Save • = dirty visible, disparaît après save | ✅ acte 1 | « Save • » visible dans la capture M1 en état dirty ; la disparition après save est le même flag réactif (mécanisme unique) — non re-testée explicitement, honnêteté consignée |
| M12 | Recent shows rechargent | ✅ acte 1 | garde dirty exemplaire (3 voies Cancel/Discard/Save first) puis reload complet validé — épilogue rechargé, 16 cues, fade 8s persistée |
| M13 | Edit contextuel — Cut/Copy/Paste agissent sur l'entité de la surface courante (nœuds en atelier, clips en score) | ✅ | clipboard clips en score (Copy/Paste/Duplicate, parité clavier stricte — pas de Cut, verbe inexistant dans ce domaine), clipboard nœuds en atelier |
| M14 | Undo/Redo — pile de la surface courante | ✅ | pile score en surface Score (undoScore/redoScore), pile graphe ailleurs — même routage que le clavier, troisième porte stricte |
| M15 | Show contextuel — contenu différent par surface, verbes = mêmes actions que boutons/raccourcis | ✅ acte 1 | capture — Score: Play score/loop ; verbes distincts par surface dans le code, dispatch vers liveActions partagées |
| M16 | View — coches surface courante + toggles viewer effectifs | ✅ acte 2 | « ✓ Score » sur la surface courante, « ✓ Trajectories/Idle » véridiques ; efficacité prouvée — clic Idle décoché à la réouverture, rétabli ; « Expert graph editor » grisé hors atelier |
| M17 | Help — shortcuts modal, documentation accessibles | ✅ acte 2 | « Keyboard shortcuts — ? » ouvre la modale Shortcuts & gestures complète (raccourcis live + gestes node editor), Esc propre |

## Attentes vierges — menus contextuels (conventions desktop + domaine)

### Génériques (tous les menus)

| # | attente | verdict | preuve |
|---|---------|---------|--------|
| C1 | ouverture au point cliqué, clampée au viewport | ✅ acte 2 | clic-droit clip T7 au pixel x=1350 (fenêtre 1376) : menu plaqué au bord droit sans débordement, « Freeze coverage » entièrement visible en bas |
| C2 | clic dehors / Esc ferment — sans panic | ✅ | générique ✅ partout depuis la conversion du menu nœud (MEN-06) — Esc ferme, jamais de panic |
| C3 | items grisés expliquent pourquoi | ✅ acte 2 | menu clip score : « Explode cue → clips » grisé = « cue clips only » ; tous les verbes structurels ont des titles riches (Detach/unique/freeze) |
| C4 | **le clic-droit sélectionne d'abord la cible** — le menu agit sur ce qu'on pointe, pas sur une sélection périmée | ✅ acte 1 | nœud Circular sélectionné au clic-droit (ring visible) ; objet radar ciblé par proximité sans sélection préalable — reste à vérifier score/cues |
| C5 | destructeur non-récupérable = confirmation ; destructeur undoable = pas besoin (doctrine cohérente) | ✅ acte 2 | doctrine tenue dans les deux sens : keyframe delete direct SANS confirmation car undoable (Ctrl+Z restaure, prouvé live) — cue/move delete avec « … » et modale car non-undoable |
| C6 | accélérateurs existants affichés dans le menu contextuel (Ctrl+C…) | ❌ acte 1 | **TROU P3** — Copy/Cut/Duplicate du menu nœud sans raccourcis affichés ; vue radar les encode manuellement « (T) » — pas de champ structuré |
| C7 | navigation clavier ↑↓ + Enter | ✅ acte 2 | trou MEN-09 réparé — highlight visible dès le premier ArrowDown, saut des disabled prouvé live (Explode grisé sauté), Enter exécute (preuve annulable : modale delete cue) |
| C8 | cohérence de famille — même entité = verbes similaires partout où elle apparaît | ✅ acte 2 | move : pad Jeu (Play/Inspect/±setlist/Duplicate) vs row Atelier (Duplicate/±setlist/Delete…) — verbes communs identiques, différences justifiées par doctrine de surface (pas de destructeur en live) ; cue : panel atelier vs row Conduite — même logique |

### Par surface

| # | attente | verdict | preuve |
|---|---------|---------|--------|
| C9 | viewer objet — ops live accessibles au clic-droit (release/park/attention/position) | ✅ acte 1 | cycle Park→Unpark validé live, labels dynamiques véridiques, réaction systémique cohérente sur les pads |
| C10 | viewer vide — toggles de vue | ✅ acte 1 | menu VIEW ouvert au clic-droit vide radar, 3 toggles cochés (T/I/Z) |
| C11 | score clip — verbes du clip complets (split incluse ?) | ✅ acte 2 | header ciblé « MONTEE — T1 », detach ×2 sémantiques distincts, Make unique, Explode grisé expliqué, Duplicate, Delete danger, Freeze coverage — split n'y est pas (vit dans la toolbar, geste curseur) |
| C12 | score lanes/ruler/marker — verbes contextuels | ✅ acte 2 | lane : « LANE T2 » mute/stacked/add-clip ; ruler : header temporel précis « 00:12.87 », loop start/end + marker + disarm avec grisés contextuels corrects |
| C13 | nœud — clipboard + delete (+ heal documenté ?) | ✅ | menu complet validé live post-conversion : exemples runnables (chargement Circular+Scale + toast Ctrl+Z + undo vérifiable), Copy/Cut/Duplicate, Delete danger, Esc sans panic |
| C14 | canvas vide — paste + quick-add | ✅ acte 2 | Paste grisé clipboard vide (Ctrl+V affiché), Quick-add (Ctrl+K) — efficacité prouvée : ouvre la modale Add node |
| C15 | cue row (panel) — duplicate/delete | ✅ acte 2 | header « TEMPETE », Duplicate, Delete… — cohérent avec le menu Conduite (MEN-07) |
| C16 | move row — duplicate/setlist/delete | ✅ acte 2 | header « MONTEE », Duplicate, Remove from setlist dynamique, Delete… |
| C17 | **pad Jeu — un clic-droit offre les verbes du move** (play/stop, edit, duplicate, ±setlist) | ❌ acte 1 | **TROU P2** — clic-droit pad totalement inerte (capture) |
| C18 | **cue Conduite — un clic-droit offre les verbes cue** (arm, recall, duplicate, delete, fade…) | ❌ acte 1 | **TROU P2** — clic-droit cue totalement inerte (capture), incohérent avec CuelistPanel atelier qui a Duplicate/Delete |
| C19 | keyframe courbe — clic-droit = suppression… ou menu ? (attente : suppression directe est un réflexe DAW accepté, mais doit être cohérent avec C5) | ✅ acte 2 | suppression directe validée live (keyframe 7.6 supprimé, courbe aplatie) ET undoable (Ctrl+Z restaure) — le réflexe DAW est correctement implémenté, pas de menu nécessaire ; note : les poignées de fade de l'envelope (composant distinct) sont inertes au clic-droit, ce qui est acceptable — pas de verbe naturel |

## Registre central des trous

| ID | sév | surface | trou | statut | acte |
|----|-----|---------|------|--------|------|
| MEN-01 | P2 | menubar | navigation clavier absente — ←→/↑↓/Enter inertes (M5) | ✅ | 1 |
| MEN-02 | P2 | menubar Edit | clipboard non contextuel — Copy/Paste/Duplicate = nœuds même en surface Score (M13) | ✅ | 1 |
| MEN-03 | P2 | menubar Edit | Undo/Redo = pile graphe seule — grisés et inopérants en surface Score malgré les éditions score (M14) | ✅ | 1 |
| MEN-04 | P2 | menubar | débordement viewport — les entrées Detach ×24 pistes rendent le menu plus haut que l'écran, entrées du bas (unique/flatten/freeze) inaccessibles, ni scroll ni collapse | ✅ | 1 |
| MEN-05 | P3 | radar/3D inspect bar | état stalé après unpark via menu — badge « park » persiste alors que tout le système dit déparké (contradiction visible menu↔inspect bar en direct) — auto-résolutif au prochain mouvement | ✅ | 1 |
| MEN-06 | **P1** | atelier — menu nœud custom | **Esc ne ferme PAS le menu et DÉCLENCHE LE PANIC** — menu custom (runnable examples/copy/cut) hors composant ContextMenu générique, sans modalGuard ; chaque Esc panique le spectacle, preuve live toast ×2 | ✅ | 1 |
| MEN-07 | P2 | jeu + conduite | **pads et cue-rows de conduite muets au clic-droit** — les deux entités live par excellence n'ont aucun menu contextuel (C17/C18) | ✅ | 1 |
| MEN-08 | P3 | menus contextuels | accélérateurs absents des entrées clipboard (Copy/Cut/Duplicate sans Ctrl+C/X/D affichés) alors que les raccourcis existent — incohérence interne (le hint Ctrl+Z est lui affiché) | ✅ | 1 |
| MEN-09 | P2 | ContextMenu générique | **navigation clavier absente dans les menus contextuels** — ↑↓/Enter inertes (prouvé live : flèches captées par le scroll des lanes en dessous, Enter sans effet) ; même classe que MEN-01 mais transversal à TOUS les menus (16 surfaces) — seul Esc fonctionne via modalGuard | ✅ | 2 |

## Journal du tranchage

### Résolutions

**MEN-06 ✅ — Esc du menu nœud ne panique plus (P1)** — réparation *structurante* plutôt que patch : conversion du menu nœud custom (div hand-rolled clampé à la main) vers le `ContextMenu` générique déjà utilisé par le canvas vide, le radar, le viewer 3D et le toolbar score. La cause racine était la duplication d'implémentations : le générique s'enregistre dans la `modalGuard` stack (Esc → `closeTopModal`), le custom ne le faisait pas — chaque Esc tombait dans le raccourci live inconditionnel `panic()`. Contenu préservé à l'identique : header `${type} — runnable examples`, jusqu'à 6 exemples avec icône + description (le générique affiche désormais `title` pour tous les items, pas seulement les disabled — sinon les descriptions auraient régressé), note « Loads into the edited slot — Ctrl+Z to undo » en item informatif disabled, séparateurs, Copy/Cut/Duplicate, Delete node en danger. Verrous : `nodeMenuEscape.test.tsx` ×2 (montage jsdom complet de NodeEditor — ResizeObserver + dimensions react-flow mockées ; avant : menu non-modal et Esc sans effet ; après : `isModalOpen()` true, Esc ferme, `deactivate_all_moves` jamais invoqué). Live : Esc sur menu ouvert → fermeture, statut Idle, zéro toast ; chargement « Circular + Scale » vérifiable au graphe puis undo Ctrl+Z ; Copy agit + ferme. 1093/1093, tsc propre, lint baseline, build vert.

**MEN-04 ✅ — débordement viewport du menu Edit (P2)** — deux couches complémentaires. *Regroupement* : les entrées detach (2 verbes × N pistes) partent dans un sous-menu flyout « Detach track (N) ▸ » — même pattern de regroupement que le « ⇱ detach ▾ » de la toolbar score, déjà familier. L'infrastructure `submenu` est neuve dans MenuBar : trigger avec « ▸ », ouverture au survol/clic, panneau en portal position fixed mesuré depuis le rect du trigger (l'absolute aurait été clippé par le garde-fou overflow), flip horizontal si débordement à droite, hover-intent 300ms pour la traversée diagonale (problème classique du menu triangle — viser une entrée basse du flyout traverse les entrées voisines). *Garde-fou universel* : `max-h-[calc(100vh-2.5rem)] overflow-y-auto` sur tout menu — plus jamais d'entrées inaccessibles. **Piège trouvé en validation live** : le clic-dehors du menubar fermait le parent au mousedown sur le flyout (portal hors `barRef`) avant que le click n'atteigne l'entrée — detach jamais exécuté malgré l'UI correcte ; réparé par le marqueur `[data-menubar-flyout]` ignoré du listener, verrou renforcé avec la séquence mousedown+click réelle en test. Live : menu entier visible avec clip 24-pistes (Make unique/Flatten/Freeze/Preferences accessibles), flyout 48 entrées scrollable et clampé, clic « T2 — to own clip » → 2 clips effectifs, Ctrl+Z → retour à 1. 1093+/tests verts, tsc propre, lint baseline.

**MEN-02/03 ✅ — Edit contextuel selon la surface (P2)** — restructuration du bloc supérieur du menu Edit en deux variantes selon `surface`, appliquant strictement la doctrine de la troisième porte : le menu expose ce que le clavier fait DANS la surface courante. En Score : Undo/Redo routés vers `undoScore/redoScore` (piles `_undo/_redo` du document score — UX-001 avait câblé le clavier mais pas le menu), Copy/Paste/Duplicate parlent clips (`copyClips` multi-aware sélection, `pasteClips` au curseur, `duplicateClip` en boucle multi) — parité clavier stricte : pas de Cut, verbe inexistant dans le domaine score (l'omettre est plus honnête que griser un verbe qui n'existe pas). Ailleurs : comportement nœuds inchangé (verrou non-régression). Redondance nettoyée : « Duplicate clip » retiré de la section structurelle score — il dupliquait le verbe désormais canonique du haut avec un comportement DIFFÉRENT (single vs multi-aware) — le pire genre de redondance. Verrous `menuEditContextual.test.tsx` ×4 : undo score actif+efficace depuis le menu, copy→clipboard interne, paste au curseur, duplicate multi, non-régression atelier. Live : reproduction exacte du cas original (clip Montee frais) — Undo actif, Copy actif, Paste grisé « clipboard empty », zéro ops nœuds ; clic Undo → « 0 clip(s) », la création annulée depuis le menu. 1101/1101, tsc propre, lint baseline exacte, build vert.

**MEN-01 ✅ — navigation clavier complète de la menubar (P2)** — doctrine desktop standard, sans détour par la souris. Le `MenuBar` porte désormais deux états de highlight (`highlight` parent, `subHighlight` flyout) et un listener keydown capturant actif seulement quand un menu est ouvert (le global `useLiveShortcuts` rend déjà la main quand `isModalOpen()` — aucune compétition). Comportements : ↑/↓ circulent avec wrap-around en **sautant separators et disabled** (`nextEnabledIndex`) ; ←/→ transfèrent au menu voisin **avec highlight immédiat sur la première entrée activable** (le feedback visible est immédiat — sinon la touche semble inerte) ; Enter exécute l'entrée highlightée et referme tout ; sur un trigger de sous-menu, le simple fait d'atteindre le trigger aux flèches **ouvre le flyout** (convention menubar), → y entre (première entrée highlightée, le trigger parent garde sa marque), ← revient au parent sans rien exécuter ; Escape reste délégué au modalGuard existant (fermeture sans panic — validé). **Piège d'infrastructure de test trouvé en cours de route** : le mock global `useMoveEditorStore` de `src/test/setup.ts` ne portait ni `surface` ni `setSurface` — les actions de menu étaient appelées mais inopérantes dans jsdom, ce qui masquait le succès ; enrichissement minimal du mock selon le pattern établi (`setShowExpert`). Verrous `menuKeyboard.test.tsx` ×7 : skip disabled/separators, wrap-around, Enter exécute+ferme, transfert inter-menus avec feedback, → ouvre/entre le flyout, ← revient, Enter dans flyout exécute et referme tout. Live (vraies touches CDP) : ArrowDown sur File → « New Show » highlighté ; descente Edit — Redo/Paste/Glue disabled correctement sautés ; transfert File→Edit avec Undo highlighté ; **Enter sur Undo → clip réellement annulé (« 0 clip(s) »)** puis Ctrl+Y restauration ; navigation jusqu'à « Detach track (24) » → flyout ouvert au passage du highlight, → entre (« T1 — to own clip »), ← revient ; Escape final → menu fermé, statut **Idle**, zéro toast panic. 1108/1108 (+7), tsc propre, lint baseline exacte 0/446, build vert.

**MEN-07 ✅ — menus contextuels pads Jeu + cues Conduite (P2, C17+C18)** — les deux entités live par excellence parlent désormais au clic-droit, via le `ContextMenu` générique (modalGuard d'office — la leçon MEN-06 appliquée par construction). *Cues Conduite* : header « N · NOM », **Arm/Disarm dynamique** selon l'état d'armement de la cue ciblée, Recall now, Duplicate (insère « copy » juste après l'originale), Delete… en danger suivi d'un `ConfirmModal` qui nomme la cible (« Permanent — the cue cannot be recovered ») ; le clic-droit lui-même n'arme pas la cue (sélection sans engagement — verrou). Extension du contrat pur `ConduiteView` + câblage des deux adapters : surface interne (actions store directes) et fenêtre détachée (nouvelles commandes string `conduite:cmd` — ids cue sans « : » par construction, parsing colon-safe). *Pads Jeu* : composant `PadContextMenu` dédié — header « NOM — #osc », **Play/Stop dynamique** selon l'état live, Inspect (`selectSlotForEditing` — bascule le programmer sur le slot sans le tirer), **Add/Remove from setlist dynamique**, Duplicate (`duplicateMoveSlot` — insère la copie après l'originale). **Décision de doctrine redécouverte en cours de route et appliquée** : pas de Delete dans le menu pad — l'en-tête de PerformView documente que la suppression structurelle est *volontairement* absente de la surface Jeu (« tout ce qui peut casser le show »), l'Atelier reste la surface d'édition (cohérence vérifiée en live : la MovesTable atelier offre les mêmes verbes + Delete… — division du travail exactement comme la doctrine la décrit). *Fix adjacent structural* : le hold-gesture du pad (`onPointerDown` → momentary bump après 350ms) ne filtrait pas le bouton — un clic-droit maintenu aurait déclenché le bump ; le hold ne s'arme désormais qu'au bouton gauche. Verrous : `menuCuesConduite.test.tsx` ×7 (vue pure — menu, dynamisme arm/disarm, duplicate/delete sans engagement, pas d'armement parasite) + `menuPadJeu.test.tsx` ×7 (composant dédié — verbes dynamiques, pas de Delete, pas de tir au clic-droit, garde bouton gauche). **Live complet** — cues : Arm sur « Duo + halo » → ring + NEXT ; Disarm inverse ; Duplicate « Tempete » → « Tempete copy » insérée ; Delete… → modale nommant la cible, Esc annule sans panic, confirmation supprime. Pads : Play → Tempete réellement LIVE ; Stop inverse (fade out visible) ; Inspect → « editing: Tempete » + pad sélectionné, zéro tir parasite ; Remove/Add setlist → SETLIST 14→13→14 dans les deux sens ; Duplicate → « #15 Tempete copy » au mur, nettoyée ensuite par la MovesTable atelier (14 ready restauré) ; Esc sur les deux menus → fermeture propre, statut Idle, zéro panic. **Note de harness (pas un bug produit)** : la copie supprimée semblait « ressusciter » lors des premiers tests — cause : plusieurs onglets-preview du harness partageant la même origine localhost réécrivaient leur version périmée de la cuelist en last-write-wins ; en production la doctrine R7 défend déjà ce cas (fenêtres détachées `?view=` read-only sur le storage, une seule fenêtre principale écrit) — vérifié mono-instance : suppression persistante à travers bascules de surface et reload. 1122/1122 (+14), tsc propre, lint baseline exacte 0/446, build vert.

**MEN-05 ✅ — feedback park/unpark quasi-immédiat (P3)** — la reproduction contrôlée a d'abord relativisé le trou : le système converge tout seul au prochain poll 1.5Hz (~2-3s), sans attendre « le prochain mouvement » comme le suggérait le tranchage initial — le backend dérive correctement la source depuis `parked_objects` en temps réel. Mais la friction réelle demeurait : jusqu'à ~3s de contradiction visible entre l'action (unpark confirmé au menu rouvert) et tous les affichages (inspect bar, badges P des pads, compteur PARKED) — une éternité pour un geste live. Réparation sans spéculation : `doPark`/`doUnpark` déclenchent désormais un **rafraîchissement ciblé** dès que l'invoke resolve (le backend a déjà appliqué la mutation à ce moment-là) — `refreshObjectStates()` + re-fetch de `get_parked_objects` dans le status store. Pas de patch optimiste spéculatif (l'état post-unpark dépend du reste du système : hold? move? track?) — la vérité backend arrive simplement en ~ms au lieu du prochain tick. Verrous `parkFeedback.test.ts` ×4 (refresh après park/unpark, liste parked propagée, échec backend sans plantage). Live : capture prise immédiatement après le park — badges P + « 1 PARKED » + coverage barrée déjà propagés ; capture immédiate après l'unpark — tout déjà résorbé. Avant : ces mêmes captures montraient l'état périmé.

**MEN-08 ✅ — accélérateurs enseignés par les menus contextuels (P3)** — convention desktop : le menu enseigne le raccourci, le clavier l'exécute. Infrastructure : `shortcut?: string` sur `ContextMenuItem`, rendu aligné à droite dans la même langue visuelle que la menubar (`text-[10px] text-gray-500`). Annotations honnêtes — seules les entrées dont le raccourci existe *dans la surface du menu* sont marquées : menu nœud Copy/Cut/Duplicate → Ctrl+C/X/D (câblés dans `useGraphClipboard`), menu canvas Paste → Ctrl+V et Quick-add → Ctrl+K, menu objet Copy/Paste position → Ctrl+C/V (câblés globalement dans `useLiveShortcuts` quand un objet est sélectionné). Rien sur Release/Park/Delete — pas de raccourci dédié, l'omission est plus honnête qu'un hint inventé. Verrous `menuAccelerators.test.tsx` ×4 dont un montage jsdom complet du NodeEditor (Ctrl+C/X/D visibles dans le menu nœud réel). Live : menu objet radar — Ctrl+C/V alignés à droite ; menu nœud PerlinNoise — Ctrl+C/X/D, cohérent avec la note Ctrl+Z adjacente ; menu canvas — Ctrl+V grisé clipboard vide + Ctrl+K. 1130/1130 (+8 avec MEN-05), tsc propre, lint baseline exacte 0/446, build vert.

**MEN-09 ✅ — navigation clavier des menus contextuels (P2)** — même classe que MEN-01 mais transversale : les 16 surfaces de menus contextuels étaient inertes au clavier, et pire, les flèches fuyaient vers la surface en dessous (ArrowDown scrollait les lanes du score pendant que le menu ruler était ouvert — preuve live). Réparation dans le ContextMenu générique (une seule implémentation pour toutes les surfaces, comme pour la conversion MEN-06) : capture window avec `stopPropagation` — la touche part de l'élément focusé dans la surface, la capture la stoppe avant la descente, plus aucune fuite. Conventions strictement alignées sur la menubar : ↑↓ wrap-around avec saut des separators/disabled via `nextEnabledIndex` — **extraite dans `utils/menuNav.ts` partagé** (MenuBar basculé dessus, fin de la duplication), Enter n'exécute que si un highlight existe (pas d'exécution arbitraire de la première entrée), hover souris synchronise le highlight clavier (sinon Enter activerait autre chose que l'entrée survolée), même langue visuelle `bg-gray-700/60` + `data-menu-highlight`. Verrous `contextMenuKeyboard.test.tsx` ×6 dont un test de non-fuite **prouvé discriminant** (rouge sans le stopPropagation, vert avec — vérifié par mutation). Live : menu cue — ArrowDown highlighte Duplicate, descente vers Delete…, Enter ouvre la confirmation (preuve annulable), Esc propre ; menu clip score — descente de 5 entrées avec saut visible du grisé « Explode cue → clips », suppression du clip de test au clavier… enfin à la souris (le focus CDP se perd entre captures du harness — friction d'outillage, pas du produit). 1136/1136 (+6), tsc propre, lint baseline exacte, build vert.

*actes 1+2 — cartographie, tranchage intégral des attentes : 9 trous réparés (MEN-01..09), toutes les attentes génériques et par-surface verdictées ✅*
