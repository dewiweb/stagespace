# ROADTRIP — validation nouvel utilisateur (session vierge, browser interne)

Exercice mené le 2026-12-07 : parcours de première découverte du produit en
session vierge (localStorage purgé), guidé **uniquement** par l'UI visible et
le manuel en ligne (https://dewiweb.github.io/stagespace/), via le dev bridge.
Règle de lecture : friction **produit** ≠ limite **d'environnement** ≠ erreur
**auto-infligée** — chaque finding est étiqueté.

**Doctrine d'évaluation (arrêtée par l'owner, 11 déc.)** — les roadtrips
existent pour éprouver deux questions complémentaires :
1. **Ce qui peut paraître intuitif** à l'utilisateur qui découvre l'app
   est-il bien implémenté ? (le geste universel marche-t-il — ex. clic
   puis shift+clic, Ctrl+S, chercher « draw » dans la bibliothèque)
2. **Ce qui est moins intuitif est-il bien guidé** — le produit
   explique-t-il ses prérequis et montre-t-il le chemin au moment du
   besoin ? (ex. la capture audio inactive, le bouton Draw verrouillé)
Le corollaire correctif, déjà appliqué : *tout contrôle inerte doit dire
pourquoi, proposer l'action qui le débloque, idéalement la faire
lui-même* — « disabled is a dead end, make it a door ».

## Ce qui est validé — le produit tient les promesses du manuel

1. **Premier lancement** — le modal de bienvenue apparaît, lexique
   Template/Move/Setlist/Cue identique mot pour mot au manuel.
2. **Chargement du show exemple** — pads, cues, setlist peuplés ; l'annonce
   live « press ▶ on a move to hear it » guide le geste suivant.
3. **La promesse centrale en 30 secondes** — PLAY → les objets bougent au
   radar, meters perceptuels et FPS/OSC-rate vivants en statusbar.
4. **Alerte OSC unreachable** — « nothing is listening… Is the spatializer
   running? » : honnête, actionnable, sans bloquer le jeu.
5. **Workflow cue exactement documenté** — click = arm (diff `+3m −1m`
   affiché), double-click = recall, compteur qui avance, cue suivante
   auto-armée.
6. **Boucle de création complète en moins d'une minute** — `+ Move` →
   template → `▶ PLAY` → LIVE. L'aperçu de trajectoire se dessine dans le
   canvas 3D à la sélection.
7. **Découverte de renderers** — trouve le vrai Holophonix du LAN
   (`Holophonix @ 192.168.0.15`) + « Localhost ». Magie de premier contact.
8. **Verrou OSC pendant le jeu** — la protection documentée fonctionne.
9. **Esc n'agit pas en PANIC quand un modal est ouvert** — fermer le
   cheatsheet ne tue rien.
10. **Cheatsheet `?`** — complet, honnête, inclut les gestes du node editor.
11. **Surface Conduite** — la plus lisible des quatre : NOW/NEXT en grand,
    CUE GO massif, instructions d'armement inline, log des actions.
12. **« unverified »** — ingénierie UDP honnête, expliquée au tooltip.
13. **Menu File** — puce `•` de modifications non sauvées, « Sync show from
    host » pour les clients remote.

## Frictions produit réelles — par ordre de gravité

### F1 — Esc qui ferme un menu déclenche PANIC (danger live)
Fermer le menu File avec Escape déclenche le PANIC global : tous les moves
tués. Les modals consomment bien Escape, mais les menus déroulants non.
Un réflexe banal de clavier tue le spectacle. **Le plus grave finding du
parcours.**

### F2 — Le navigateur de trajectoires du manuel est introuvable
Le manuel : « Clicking a slot's template name opens the trajectory browser —
the full catalogue (50+ shapes)… every card draws the actual trajectory…
search… categories ». Testé : puce template de l'inspecteur (inerte),
cellule template de la table en simple et double click (sélectionne juste
la ligne), bibliothèque TEMPLATES gauche (applique le template
**immédiatement**, sans aperçu préalable). Aucun chemin n'ouvre le navigateur
à cartes. Manuel en avance sur le produit, ou régression — à trancher.
NB : appliquer un template à l'aveugle écrase les paramètres du move sans
confirmation.

### F3 — Verrou OSC : trois toasts pour un clic, même à config identique
Cliquer « Localhost » alors que la config active est déjà
127.0.0.1:9000/holophonix produit **trois** toasts d'erreur (address, port,
profile). Attendu : un no-op silencieux à config identique, un seul toast
consolidé sinon — voire un bouton désactivé avec explication *avant* le clic.

### F4 — Mélange de langues systémique
Surface Score entièrement en français (« ÉDITEUR — DOPESHEET », « Aucune
automation », franglais « courbes de lanes »), tabs Settings en français
(« Réseau », « Salle »), le reste de l'app en anglais. Aucun sélecteur de
langue visible. Incohérence de polish visible dès la première heure.

### F5 — « Untitled move » ≠ nom du slot
L'inspecteur titre « Untitled move » quand le slot sélectionné s'appelle
« Orbit Ensemble » — la distinction move/slot est opaque ; l'utilisateur ne
sait pas ce qu'il édite.

### F6 — Conflits de tracks silencieux
Un nouveau move prend 8/8 tracks par défaut. Dans un show déjà joué, il
recouvre les tracks des moves live sans aucun avertissement. (Nuance :
défaut raisonnable dans un show vierge.)

### F7 — « Load the example show » singulier, pas de choix
Le manuel parle de *plusieurs* shows exemples (full-feature, theatre, club,
acousmatic) ; le modal n'en propose qu'un, sans nom ni choix. Lequel a
chargé ? L'utilisateur ne le sait pas.

### F8 — Scan renderer sans état de progression ni réponse vide
Pendant le scan, seul le libellé du bouton change (« Scanning… »). Les
résultats mettent plusieurs secondes — assez pour douter. Cas « aucun
renderer trouvé » non testé (un renderer existait), mais rien n'indique
qu'un message explicite existe pour lui.

### F9 — Save impossible en Remote UI, message technique brut
Ctrl+S en contexte bridge/navigateur : « Save show failed: dialog.save not
allowed. Plugin not found. ». Limite attendue du navigateur — **mais** le
Remote UI est une feature documentée du produit : un utilisateur distant ne
peut pas sauvegarder, et le message est indéchiffrable. Attendu : fallback
téléchargement `.hfg`, ou au minimum un message en langage utilisateur.

## Erratum et résolutions (2026-12-07, soir)

**Erratum méthodologique sur F2.** Une partie du parcours a testé une dist
**périmée** : le dev bridge servait un build d'avant les commits du
navigateur de trajectoires (`330b3da`, `df8b59d`). Sur le main actuel, le
navigateur **existe et s'ouvre** — le finding n'était pas « absent du
produit » mais « hit-target trop étroit » : seul le petit texte du bouton
template ouvrait la bibliothèque, la cellule entière sélectionnait la ligne.
Leçon consignée : rebuild + reload avant toute conclusion UX sur bridge.

**Résolu ce jour :**

- **F1 — corrigé.** `MenuBar` et `ContextMenu` s'enregistrent désormais dans
  la stack modalGuard (l'infrastructure existait, seuls ces overlays ne
  l'utilisaient pas) — Escape ferme l'overlay le plus haut, jamais deux
  couches à la fois, et ne tombe plus sur PANIC. `PresetBrowser`
  s'auto-enregistre au passage. Régression verrouillée par
  `menuEscape.test.tsx` (4 tests).
- **F2 — corrigé.** Trois accès au navigateur de trajectoires : cellule
  template de la table élargie (toute la cellule ouvre), ligne « Template ›
  browse » en tête de la section Params de l'inspecteur — avec, pour les
  moves **composites**, compteur d'engines visible et confirmation avant
  remplacement du graphe entier (les chips de l'inspecteur ne font que
  naviguer entre engines, le pick de template remplace tout — le faux modèle
  mental est désamorcé).
- **F7 — corrigé.** Le welcome modal propose désormais le choix parmi les
  **6 shows livrés** (feature tour + 5 shows scénarisés : SILLAGE, ORBE,
  TRAVERSE, GRID, EPILOGUE) avec titre, description et compteurs honnêtes —
  vérifiés contre le contenu réel par le test C1 étendu. Chargement lazy
  par show (chunks séparés). Et le manuel devient vrai : les shows sont
  rechargeables anytime via **Help → Example shows…** — ils étaient
  inaccessibles après le premier run.

**Toujours ouverts :** F3 (verrou OSC triple toast), F4 (mélange de langues),
F5 (« Untitled move »), F6 (conflits de tracks silencieux), F8 (scan sans
progression), F9 (save impossible en Remote UI).

## Limites d'environnement — PAS des bugs produit

- **v0.9.0 affiché** — la dist du dev bridge datait de 24 minutes avant le
  bump 1.0.0 ; `__APP_VERSION__` est figé au build. Une install réelle
  affiche v1.0.0.
- **Documentation (menu Help)** — `window.open` standard, non confirmable en
  automation (popup bloquée probable) ; fonctionnera en usage réel.
- **Throw radar** — non testé : la simulation pointer-capture n'est pas
  fiable en automation. Reste territoire d'éprouvé owner (cf. EPROUVE.md).

## Auto-infligés — pas des défauts

- 404 initial sur `/getting-started.html` : URL devinée ; le vrai chemin est
  `/manual/getting-started.html`, correctement lié par la sidebar.

## Non couvert — honnêteté de couverture

Score en profondeur (création de clips/automation), tabs Poses/FX/Rec/Log de
l'Atelier, node editor (Ctrl+K découvert, non testé), tabs Tracking/Salle/
Audio des settings, media sync, et tout le ressenti — territoire owner par
définition.

---

# Road-trip étendu (2026-12-08) — couverture fonctionnelle de bout en bout

Même méthode, étendue à l'ensemble des fonctionnalités testables sans
processeur externe : Jeu en profondeur, persistence, viewer 3D, Score, node
editor, Conduite, spatial FX, recorder. Show : full-feature tour, dist fraîche
(post-f69a327), dev bridge.

## Nouveaux findings, par gravité

### R1 — CRITIQUE : solo et jeu-par-numéro cassés sur tout show chargé

Cliquer le `S` d'un pad produit `⚠ Slot '1' not found`. Cause racine : le
chargement `.hfg` (`persistenceSlice.ts` ≈L575) fait `raw.slots.map(normalizeSlot)`
**sans backfill oscIndex** — `normalizeSlot` défaut à `0`, donc tous les slots
d'un show chargé ont `oscIndex = 0`. Le pad affiche un numéro de repli
(`indexOf + 1`) qui ne peut jamais faire le round-trip : `doSolo` cherche
`oscIndex === n` et ne trouve rien. **Tous les shows exemples livrés sont
affectés** — le matériel d'apprentissage principal. Suspect pour tous les
chemins numérotés (`/stagespace/slot n`, `/stagespace/solo n`). Piste de fix :
backfill d'oscIndex uniques non-nuls au chargement `.hfg` (comme le fait déjà
le chemin localStorage), avec tests de régression sur les exemples.

### R4 — CRITIQUE : le Score ne joue pas — timestamps fractionnaires rejetés

Créer un clip par clic droit puis PLAY produit : `Score play failed: invalid
type: floating point '4533.333333333333', expected u64`. La position clic
convertie en ms est fractionnaire, `addClip` (`useScoreStore` L646) clampe mais
**n'arrondit pas**, la sérialisation JSON émet des décimales, serde `u64`
rejette tout le chargement de timeline. Le score ne joue **pas du tout**.
Portée aggravée : la prise matérialisée par le **recorder** porte des temps
tout aussi fractionnaires — le workflow recorder→score documenté est vraisemblablement
cassé de bout en bout. Le chemin drag+snap tombe par chance sur des entiers
(50ms de grille), ce qui explique que les tests passent. Pistes : arrondir à
l'entrée (`addClip`/`moveClip`/`resizeClip`) **et** à la frontière wire.

### R3 — la setlist d'un show chargé ne survit pas au reload

Après reload : `SETLIST 0/0 · fin de setlist` alors que le show en a 15 et que
le manuel documente la setlist en localStorage. `saveSetlistToStorage` est
appelé sur les réordonnancements mais **jamais dans le chemin de chargement
`.hfg`** — le mirror n'est pas écrit, le bootstrapping lit `null`. Même famille
que R1 : le chemin de chargement mirror incomplètement l'état. Nuance : le
`.hfg` lui-même conserve l'ordre — recharger le fichier restaure.

### R5 — undo du node editor : affichage perdu + warning trompeur

Ctrl+Z après un ajout de node retire bien le node, mais le champ « Linked
Tracks » du node Objects passe de `1, 2, 3, 4` à **vide** et un badge
`1 warning` apparaît. Diagnostic : le graphe stocké ne porte que `n_objects`
(les tracks viennent du slot — « vide = suit le slot », prouvé par le fait que
les moves jouent correctement) ; l'affichage initial était **dérivé** à
l'ouverture, et l'undo restaure le snapshot sans re-dériver. La sémantique
survit mais l'utilisateur voit une « perte de données » et un avertissement
sur un graphe sain — les deux mentent.

### F4 — confirmé en force

Le français est massif dans les surfaces récentes : Score presque entièrement
(« ÉDITEUR — DOPESHEET », « courbes de lanes », « Ajouter un clip à… », « fin
de setlist »), Rec (« Partition & bande »), toasts (« Prise matérialisée —
1 clip(s) en fin de partition », « capture du busking en cours »), OVERRIDE
(« MOTEUR SANS LA MAIN »), soundcheck (« sonde en cours »), Conf (« CONTRÔLE,
DEPUIS, FRAÎCHEUR »), tooltip ATTN. Nitpick connexe : « 1 moves live »
(pluriel anglais non géré) en Conduite.

## Validé — ce qui tient, surface par surface

**Jeu** — grammaire des pads exactement conforme (tap < 350ms rien, hold ≥
350ms punch-out/in, bump, name strip = sélection sans transport) ; EXPLODE
disperse + badges M + chip OVERRIDE + panneau de release + release all ;
compressseur spatial drag **et** édition clavier ; poses capture/snap avec
toasts parlants ; solo gating correct (S visible seulement à 2+ live) ;
DRY-RUN proéminent avec « 0 osc/s » réel pendant que les moves tournent ;
soundcheck start/stop avec nettoyage des overrides de sonde à l'arrêt.

**Persistence** — les moves **survivent au reload de page** (backend
canonique, re-synchro frontend) ; poses idem ; cues et slots en localStorage ;
DRY-RUN persiste. Undo vide = no-op silencieux.

**Viewer 3D** — dôme wireframe, objets étiquetés, trajectoires, inspect de
zone au clic (coordonnées complètes), MOVEMENTS chips, vues Free/Top/Front/
Side.

**Score** — picker contextuel filtré par lane ; modèle de couverture rendu
exactement comme documenté (un clip → copies liées sur T1-T4, queues de fade
visibles) — mais voir R4 pour la lecture.

**Node editor** — Ctrl+K quick-add avec recherche filtrante et footer d'aide ;
ajout au clavier ; undo retire le node ; chaîne Global FX visible (Merged →
ManualPosition → RadiusScale → HeightOffset → PerTrackDepth → Scale) ;
minimap, légende de ports — conforme au manuel.

**Recorder** — capture du busking → « Prise matérialisée — 1 clip(s) en fin de
partition » ; le workflow documenté existe et aboutit (mais voir R4 pour la
lecture du résultat).

**Conduite** — workflow GO complet : recall, progression NEXT, log horodaté,
détection « busked — no current cue » honnête ; grammaire des cues imprimée
dans l'UI elle-même.

**Spatial FX** — onglet FX riche et honnête : warning de profil renderer,
zones du show, règles kinematics (speed→spread etc.), et surtout les valeurs
**computées en live par le merge** affichées par track — transparence totale.

## Non couvert — honnêteté

Mappings OSC IN profonds (nécessite un contrôleur), draw mode radar, fenêtres
détachées (limites window.open en automation), édition de courbes
d'automation, tab Modulation du node editor, run complet de l'epilogue en
Conduite, export/import de la tape positions.

## Résolutions des findings critiques (2026-12-08)

- **R4 — corrigé.** Défense à deux couches : arrondi + clamp à l'entrée des
  mutations de temps (`addClip`/`moveClip`/`resizeClip`, keyframes via
  `setClipCurve`/`setLaneCurve`, seek/play/cursor) **et** nouvel arrondi à la
  frontière wire (`resolveScoreClips`, `wireMs`) — plus rien de fractionnaire
  ne peut atteindre serde `u64`, y compris les docs legacy restaurés qui
  bypassent les mutations. Le recorder passe par les mêmes entonnoirs
  (matérialisation via `addClip`, courbes via `setLaneCurve`) — couvert.
  Régression verrouillée par `scoreTimeline.test.ts` (4 tests) ; validation
  live : clic droit à position fractionnaire → PLAY → transport OK, plus de
  rejet serde.
- **R1 — corrigé.** Backfill robuste d'`oscIndex` partagé
  (`backfillOscIndexes` dans `moveSlotsTypes.ts`) appliqué aux deux chemins :
  chargement `.hfg` et boot localStorage — les mirrors déjà corrompus
  s'auto-guérissent au boot. Zéros et collisions comblés sans écraser les
  identités existantes (l'oscIndex reste stable et ne suit pas les
  réordonnancements). Régression verrouillée par `persistenceSlice.test.ts` ;
  validation live : le clic `S` du pad 1 (le geste exact du finding) solo
  correctement — fade-out des autres, UNSOLO proposé.
- **R3 — corrigé.** `saveSetlistToStorage` est maintenant appelé dans le
  chemin de chargement `.hfg`. Validation live du round-trip complet :
  chargement → mirror écrit (15 entrées) → reload de page → `SETLIST 0/15`
  au lieu du `0/0 · end of setlist` original.

**Toujours ouverts :** R5 (cosmétique — undo ne re-dérive pas l'affichage
« Linked Tracks »), et le reste de la série F hors F1/F2/F7.

---

# Résolutions — série F + R5 (2026-12-09)

Méthode identique : reproduction, fix, régression verrouillée par test.

- **F9 — corrigé. Save en Remote UI.** Le dialog natif n'existe pas dans un
  navigateur : le show part désormais en **téléchargement `.hfg`** sur la
  machine de l'opérateur (l'enveloppe est construite côté frontend, un Blob
  suffit — même JSON pretty 2 espaces que le save backend, rechargeable
  partout). Un chemin serveur déjà associé reste sauvegardé directement par
  IPC — le backend écrit sur SA machine, ça marchait déjà dans un
  navigateur. Fini le `dialog.save not allowed` brut. Régression :
  `showFileSave.test.ts` (4 tests — download, direct-write serveur,
  Save As, desktop inchangé).
- **F5 — corrigé. « Untitled move » ≠ nom du slot.** Cause racine plus
  profonde que le cosmétique : le chargement `.hfg` restaurait
  `editingSlotId` **sans projeter le slot dans le move editor** — `current`
  gardait le move par défaut, et tout edit write-through aurait écrit les
  valeurs du move par défaut dans le slot restauré (corruption silencieuse,
  pas juste un titre faux). Le load projette désormais le slot dans
  l'éditeur. Régression : assertion de projection dans `exampleShow.test.ts`.
- **F3 — corrigé. Verrou OSC triple toast.** Deux niveaux : les setters
  sont des no-ops silencieux à valeur identique (le verrou playback n'a
  pas lieu de s'appliquer quand rien ne change), et les chips de découverte
  appliquent atomiquement via `applyOscTarget` — UNE vérif de verrou, UN
  toast consolidé. Bonus préemptif : les chips se désactivent pendant le
  jeu avec explication au tooltip, avant le clic. Régression :
  `oscTargetLock.test.ts` (6 tests).
- **F6 — corrigé. Conflits de tracks silencieux.** Le défaut « toutes les
  tracks » reste bon dans un show vierge — ce qui manquait était
  l'avertissement. À la création, si les tracks par défaut recouvrent
  celles de moves LIVE, un toast nomme les tracks concernées — l'utilisateur
  peut ajuster avant de jouer plutôt que découvrir le vol d'objets en jeu.
  Régression : 3 tests dans `moveSlotsSlice.test.ts` (overlap live warn,
  show vierge silencieux, overlap non-live silencieux).
- **F8 — corrigé. Scan renderer.** Progression honnête (spinner +
  « Scanning the network… », bouton désactivé anti double-scan) et réponse
  vide explicite : le backend liste toujours localhost, donc « vide »
  signifie « rien trouvé sur le réseau » — le message le dit et oriente
  (« spatializer powered on, same network »). Régression :
  `SettingsDiscovery.test.tsx` (3 tests composant).
- **R5 — corrigé. Undo du node editor.** Cause racine : la baseline de
  l'historique (entrée 0) était capturée **avant** la dérivation des
  track_ids — le premier undo retombait sur le graphe pré-dérivation,
  l'affichage « Linked Tracks » sautait et le hot-swap faisait warninguer
  le backend sur un graphe sain. La baseline est désormais capturée après
  dérivation : toutes les entrées d'historique portent la dérivation dès
  leur capture. (Une re-dérivation systématique au undo/redo a été essayée
  puis retirée : elle ré-écrivait la sélection courante dans des snapshots
  légitimement différents — coût sémantique réel pour un cas que le
  finding ne couvre pas.) Régression : `undoObjectsDerivation.test.ts`
  (4 tests). Limite de design découverte au passage, hors scope : les
  entrées sont des pré-images — la toute dernière mutation n'a pas de
  post-image, son redo ne la restaure pas.

**Toujours ouverts après cette passe :** F4 (mélange de langues — décision
owner prise : harmonisation à l'anglais, chantier en cours).

## Résolution F4 — harmonisation à l'anglais (2026-12-08, suite)

**F4 — corrigé. Toute l'UI passe à l'anglais** (décision owner : « Tout en
anglais »). ~250 chaînes exposées traduites sur 40+ fichiers, en trois
chantiers parallèles disjoints + passe orphelins :

- **Surface Score** (la plus grosse poche) : `components/score/*` (14
  fichiers), `scoreValidate.ts`, `scoreSnapshot.ts` — menus contextuels,
  toasts, états vides, préflight, transport, toolbar, lanes, panneau de
  paramètres (la clé de rangée `'enveloppe'` devient `'envelope'` — état
  local aux deux composants, jamais persisté). Assertions des tests
  scoreValidate/scoreSnapshot mises à jour en conséquence.
- **Surfaces live** : PerformView, conduite, perform, jeu, useScoreTape,
  liveActionsRehearsal — colonnes de confiance (`control/since/freshness`),
  OVERRIDE `engine hands-off`, tape/rehearsal, états de prise. Le pluriel
  « 1 moves live » est corrigé au passage (`1 move live`).
- **Surfaces restantes** : Inspector, StatusBar, SettingsModal (onglets
  `Network`/`Venue`), MenuBar, Titlebar, panels, cues, viewer3d, App,
  spatialFxSlice, shapePresets (descriptions des presets Smalley).
- **Passe orphelins** (hors des trois scopes) : `scoreResolve`/`scoreFlatten`
  (rapports d'explosion de cue), `useScoreStore` (toasts de transport),
  `moveSlotsPlayback` (`End of setlist reached`, `Move not found`),
  `zoneMenuItems` (guillemets « » éliminés), `show/SlotTile` (badges
  `Parked`/`Manual — you hold this object`/`PSN tracked`), `PoseTile`,
  `ShowTransport`, `PosePositionsEditor` (`modified`), `NodePalette`.

**Conventions arrêtées** : les commentaires de code restent en français
(style maison — non exposés) ; les noms de surface `Atelier`/`Conduite`/`Jeu`
sont conservés tels quels — ce sont les tokens du protocole OSC
`/stagespace/view atelier|conduite|jeu`, les traduire désynchroniserait
l'UI du vocabulaire que les opérateurs tapent sur leurs contrôleurs. Les
deux scans de contrôle (accents + français sans accent en positions
exposées) rapportent zéro résidu sur tout `src/`.

**Toujours ouverts après cette passe :** rien de la série F ni R5 — le
backlog des findings roadtrips est vide. Restent les territoires non
couverts listés en section « Non couvert — honnêteté » (mappings OSC IN
profonds, draw mode radar, courbes d'automation, fenêtres détachées…).

---

# Road-trip approfondi (2026-12-08, après-midi) — territoires non couverts

Même méthode, ciblant la liste « Non couvert » des passes précédentes :
mappings OSC IN profonds (contrôleur simulé par vrais paquets UDP —
python-osc, la façon la plus commune de scripter OSC), draw mode, courbes
d'automation, tab Modulation, épilogue complet, tape positions, fenêtres
détachées. Bridge rebuildé, dist post-F4.

## Nouveaux findings, par gravité

### T1 — CRITIQUE : le receiver OSC-IN meurt en silence dès qu'un contrôleur fire-and-forget reçoit un feedback (Windows)

Reproduction exacte, en live sur le bridge : un script python-osc envoie
`/stagespace/status` et se termine aussitôt — le comportement le plus
banal du monde pour un script OSC. Le backend répond le feedback vers le
port source déjà fermé → la machine renvoie ICMP port-unreachable → la
stack Windows matérialise WSAECONNRESET(10054) sur le `recv` **suivant**
du socket partagé (le socket de réception sert aussi aux réponses, par
`try_clone`). Le code traitait toute erreur non-timeout comme **fatale** :
mort du thread, blackout total de l'OSC IN — mappings, show-control, TC,
tout — sans aucun signal en UI, jusqu'au redémarrage de l'app. Invisible
sous Linux (les erreurs ICMP ne remontent pas sur les sockets UDP non
connectées) — typiquement le genre de bug qui n'attend que la première
production Windows. Verif end-to-end avant fix : `packets_received: 1`,
`values_routed: 0`, thread stoppé, plus aucun socket bindé sur 8001 alors
que `get_osc_receiver_port` rapporte 8001.

**Corrigé** dans `osc_receiver/mod.rs` : `ErrorKind::ConnectionReset`
joint aux erreurs transitoires (timeout) — l'erreur est purement
informationnelle, le socket reste pleinement fonctionnel. Test de
régression `test_receiver_survives_icmp_port_unreachable` : la séquence
exacte (poison ICMP via le socket de réponse vers un port mort, puis
sonde) — FAIL vérifié sans le fix (0,47 s, déterministe sur Windows),
PASS avec.

### T2 — création de mapping OSC IN : échec silencieux + le manuel y conduit

Double faute qui se renforce : le manuel (`osc-in-mappings.md`) donnait
`macro:scale (shift/yaw/speed…)` en exemple — mais `speed` est
**volontairement absent** de l'enum `MacroTarget` (per-move, pas global —
la composition vit côté frontend). Le nouvel utilisateur suit le manuel,
tape `macro:speed` → rejet IPC par variante inconnue → promise non
rattrapée dans le panel → **rien**. Pas de toast, pas de mapping, champ
d'adresse effacé quand même. Dead end parfait.

**Corrigé** en trois couches : validation upfront côté frontend
(`validateDestinationSpec` — miroir des contrats MacroTarget/SpatialChannel,
message listant les cibles valides) appliquée au Add ET au LEARN ; rejet
IPC surfacé en toast (`Mapping rejected: …`) ; champ d'adresse effacé
au succès seulement (la typo se corrige au lieu de tout retaper). Le
manuel est corrigé — liste exacte des cibles valides, renvoi vers
`/stagespace/macro speed` pour le cas speed. Régression :
`oscMappingD2.test.ts` +4 tests.

## Road-trip approfondi — suite browser (2026-12-08 après-midi)

### T3 (documentation) — le spline studio / draw mode est absent du manuel

Feature riche et fonctionnelle — freehand stroke → fitting de points de
contrôle, place par clic, édition de CPs (drag/marquee/delete/insert),
primitives cercle/lemniscate/ligne/arc/ellipse, undo interne, closed
toggle — **introuvable dans le book** : aucune occurrence de « draw »,
« spline studio » ou équivalent dans `docs/book/src/manual/`. Un nouvel
utilisateur manuel-en-main ne peut pas la découvrir autrement qu'en
survolant le crayon de la palette viewer. (Le tooltip d'état désactivé —
« No drawable node — add a DrawSpline / EvaluateSpline / VectorField(drawn)
node first » — est en revanche exemplaire.)

Validation e2e au passage, tout vert :
- entrée par la palette viewer, auto-load de la spline existante à
  l'entrée (workflow dominant = éditer l'existant — conforme au design)
- drag d'un CP existant (priorité picking sur stroke) — coords live dans
  la status bar
- place tool : 2 clics → 5→7 cp, spline étendue dans la preview
- **Done persiste** : sortie puis ré-entrée → auto-load remonte les 7 cp
- Cancel sort proprement

**Corrigé** — section « Drawing your own trajectory — the spline studio »
ajoutée à creating-a-move.md (outils, primitives, ancrage à l'origine
des tracks, sémantique Done/Cancel, hot-swap live).

### Tab Modulation — smoke test passé

Palette SIGNALS complète (18 nodes : Const/Time/Lfo/Audio/**Osc**/Random/
Math/Map/Clamp/Mix/Slew/Envelope/Threshold/Beat/SampleHold/Mux/Counter/Out),
guidance empty-graph (« Start with SignalLfo → SignalMap → SignalOut »).
SignalOsc est le point de consommation des valeurs `handler:name` routées
par les mappings OSC-IN — la boucle manuel-§mappings est conceptuellement
fermée. Non testé en profondeur : construction d'une chaîne live et effet
sur un move en jeu.

### Interop réelle validée par accident

Holophonix Designer ouvert sur la même machine émettait des positions
`/track/N/z` dans l'OSC-IN pendant les tests — trafic tiers réel reçu et
décodé sans erreur (0 decode_error sur toute la session), cohabitation
saine avec les mappings utilisateur.

### Observation mineure — transport HTTP du bridge

Deux `WinError 10053` transitoires côté client python sur requêtes
`POST /invoke` rapprochées (le bridge reste vivant, la requête suivante
passe). Tooling dev uniquement, pas le produit — non creusé.

### Territoires toujours non couverts (reportés)

- édition de courbes d'automation (Score — marquee, bezier, snap)
- run complet de l'épilogue (conduite-epilogue.hfg)
- export/import tape positions
- fenêtres détachées
- chaîne modulation complète live (cf. ci-dessus)

## Road-trip complémentaire (bridge propre) — 2026-12-08 soir

### Édition de courbes d'automation (Score) — validée e2e

Chemin manuel-en-main, tout conforme :
- lane `+` sur SPATIALFX → picker filtré par lane (kinematic smoothing /
  spatial compression) → éditeur de courbe « click to place a keyframe »
- placement de keyframe au clic — la courbe naît (pente depuis le défaut
  0.5), bullet « • » sur le scalaire dans le panneau SELECTION, valeur
  live au curseur en bas à droite
- clic sur le point → sélection orange + picker d'interpolation
  **lin/step/smth/bez** en haut à droite — exactement le manuel
- `bez` → **handles de tangente auto-créés**, smooth, horizontaux au
  tiers de span de part et d'autre du keyframe — fidèle à la spec
- copy/paste/undo/hold + snap présents dans le chrome de l'éditeur

Non sondé en profondeur (interactions lourdes à simuler) : drag des
handles, marquee shift+drag, undo pas à pas, copier/coller inter-courbes,
bascule hold/rel — mais toute la mécanique d'entrée est en place et le
rendu correspond point par point à la doc.

### Tape positions export/import — validé e2e

- rec/stop live : toasts « Tape REC — positions @30Hz » / « Tape STOP »,
  capture correcte (764 KB de frames horodatées @30 Hz pour ~8s live)
- **replay validé** : `play_pos_tape` injecte au rythme réel dans le
  merge — positions émises évoluent, mesuré sur deux échantillons
- export = download blob natif navigateur (bonne conception remote),
  non vérifiable dans le browser interne embarqué (artefact d'environnement)
- import = `<input type=file>` natif — chemin navigateur correct
- observation mineure : pas de toast de confirmation à l'export réussi

### T4 (UX Remote UI) — fenêtres détachées muettes en navigateur

Le bouton ⧉ (Jeu/Conduite) appelle `WebviewWindow` — inexistant hors
Tauri. En remote browser (le cas d'usage FOH/performer screen par
excellence) le clic ne produisait **rien, en silence** — vérifié live :
aucun window.open, aucun feedback. Même famille que F9.

**Corrigé** : fallback `window.open('/?view=<label>')` nommé par label —
le second clic refocus la même fenêtre (mirroring du `setFocus()` Tauri)
au lieu de dupliquer — avec toast d'avertissement si le navigateur bloque
le pop-up. Régression `detachWindow.test.ts` (3 tests : url/nom/features,
avertissement pop-up bloqué, non-régression Tauri).

### T5 (CRITIQUE latent) — les fallbacks remote UI étaient inertes

La prise la plus importante de ce roadtrip, trouvée en investiguant T4 :
le shim du dev bridge installe `__TAURI_INTERNALS__` dans le navigateur
distant (nécessaire pour router l'IPC) — donc `checkTauri()` vaut **vrai**
en remote browser. Tous les fallbacks navigateur gatés sur `!checkTauri()`
ne tiraient JAMAIS dans le contexte exact pour lequel ils étaient écrits :

- **F9 save** — le fallback download ne tirait pas : Save en remote
  retombait sur le dialog natif → erreur IPC → toast d'échec, exactement
  le comportement d'origine que F9 devait corriger
- **B7 load** — même gate cassé, même conséquence
- **T4 detach** — silence total (le catch avalait l'échec)
- **close guard** — beforeunload jamais armé en remote : perte de données
  possible à la fermeture de l'onglet avec travail non sauvegardé

Les tests unitaires passaient tous parce qu'ils mockent checkTauri à
false — le mock testait la logique mais pas la discrimination réelle.

**Corrigé** : `checkNativeShell()` centralisé dans tauri.ts — vrai shell
natif = checkTauri() ET pas de marqueur `__STAGESPACE_BRIDGE__` (pattern
déjà éprouvé inline dans ConduitePage/routeDetached/MenuBar). Migré :
showFileActions (save+load), detachWindow, sessionSafety (close guard +
autosave). Régression nativeShell.test.ts (3 tests dont la preuve que
checkTauri est trompé là où checkNativeShell ne l'est pas, sur la vraie
implémentation via importActual+resetModules).

Validation live : `window.open('/?view=run','run')` confirmé au clic
sur ⧉ dans le browser bridge (avant fix : JAMAIS). Note dev-tooling au
passage : le bridge scanne le dist au démarrage — un rebuild du dist
exige un restart du bridge (sinon 404 des assets hashés).

## T6 (CRITIQUE interop) — les vues top étaient en miroir gauche/droite vs le monde physique

Signalé par l'utilisateur en conditions réelles (Designer Holophonix ouvert
sur la même machine, positions émises en live) : une track en haut à droite
dans les vues top de stagespace (radar + 3D) apparaît en haut à GAUCHE dans
la vue top de Designer — alors que les deux vues mettent la scène en haut,
donc sans liberté de rotation possible : l'un des deux rend en miroir.

### Chaîne de preuve

1. **Le fil est sain** — x,y,z brut dans les deux sens (profil holophonix =
   passthrough, aucune adaptation d'axes nulle part dans le code), et c'est
   correct : x+ signifie la même rive physique dans les deux systèmes.
2. **Designer est fidèle à sa doc** — doc officielle : X « left to right »,
   Y arrière→avant, Z bas→haut. Et peu importe la valeur v émise, stagespace
   l'affichait en position écran −v (xSign −1) ; l'observation utilisateur
   (miroir des deux vues) implique que Designer affiche +x à droite —
   exactement sa propre documentation.
3. **stagespace violait son propre diagramme normatif** — le manuel
   (coordinates-viewers.md + coordinate-system.svg) documente scène en haut,
   +x à DROITE (perspective du public), mais :
   - le radar codait `xSign −1` en upstage-up (+x à gauche — miroir),
     avec un commentaire justifiant le signe par la « cohérence physique »
     alors que c'est géométriquement l'inverse : +y up-screen impose +x à
     droite en projection d'oiseau non-miroir ;
   - le viewer 3D convertissait monde z-up → three y-up par la permutation
     `(x,z,y)` — une SYMÉTRIE (déterminant −1), pas une rotation : toute la
     scène 3D était l'image miroir du monde physique, y compris la chiralité
     des rotations (un cercle horaire pour le public tournait anti-horaire
     à l'écran) ;
   - la vue `front` du même radar utilisait déjà xSign +1 — incohérence
     INTERNE qui prouve l'erreur (les deux vues doivent projeter +x du même
     côté) ; le CueAuditionRadar, écrit plus tard, était déjà correct —
     incohérent avec le radar principal.
4. **Conséquence réelle** — l'opérateur composait dans un miroir : draguer
   une track vers la droite de l'écran la plaçait à GAUCHE pour le public
   (et toute compensation apprise à force était elle-même inversée).

### Correction — affichage seul, le fil ne change PAS

- `utils/coords.ts` — `toThree` = rotation propre `[x, z, −y]` (déterminant
  +1) au lieu de la permutation miroir ; `fromThree` = inverse exacte
  `[x, −z, y]` (les deux n'étaient auparavant confondues que parce que la
  permutation est self-inverse — ce qui ne tient plus).
- `Radar2D` — xSign top : `up ? 1 : −1` ; side aligné (profil vu depuis la
  droite du public, upstage à droite, rotation cohérente de la top).
- `useDrawMode` — camera.up inversé en vue top (−z three = +y monde
  désormais) ; la vue side devient cohérente sans toucher la position.
- Caméra 3D initiale inchangée numériquement — mais comme le monde s'est
  dé-miroité sous elle, elle regarde désormais la scène depuis le côté
  public (elle était côté scène — perspective de l'acteur).
- Bonus : la rotation au handle (POLAR_ROTATE_SIGN) dont la calibration
  supposait un monde non-miroir devient correcte en pratique — elle était
  en fait inversée avant.

**Impact migration** : aucun sur le fil ni le rendu audio — les positions
stockées/émises n'ont jamais changé de signification ; les shows sonnent
pareil. Mais l'AFFICHAGE des positions x est inversé par rapport à avant :
c'est la correction du mensonge, pas une régression. Régression verrouillée
(`utils/__tests__/coords.test.ts` — round-trip, déterminant +1 par produit
vectoriel, upstage → −z three).

## T7 — `/stagespace/cue/recall` OSC cassé : nulls frontend vs contrat Rust non-optionnel (CORRIGÉ)

**Découverte** : pendant la capture du hero 3D (session hotfix 1.1.1). Tout recall
de cue moderne — OSC ou double-clic GUI — échouait avec
`invalid type: null, expected struct GraphJson`.

**Root cause réelle** (différente de l'hypothèse initiale) : la résolution
cue_number/index frontend était correcte depuis le début. Le null traversait
l'IPC parce que **le frontend écrit les absences en null explicite** dans les
.hfg (`"graph": null`, `"pre_wait": null`…) alors que le struct Rust `Cue`
déclarait ces champs non-optionnels avec `#[serde(default)]` — qui ne couvre
que les champs ABSENTS, jamais un null explicite. Deux champs cassés :
- `graph: GraphJson` → `Option<GraphJson>` (les cues post-Phase5 vivent dans
  `moves`, le graphe legacy est null par construction)
- `pre_wait: f64` → `Option<f64>` (null = pas d'attente — le frontend a
  toujours traité ce champ comme nullable, preuve que la donnée emporte le
  contrat ; le backend ne le consomme pas, il le relaye)

Conséquence avant le fix : **toute cue moderne était impossible à rappeler**,
toutes surfaces confondues — le chemin critique console-integration.

**Fix** : les deux champs passés en `Option` (cuelist.rs + les deux request
structs de cue_commands.rs), contrats TS régénérés, un usage frontend
(`ScoreExplorerInfo`) null-guardé — tous les autres étaient déjà null-safe.

**Tests de régression** (cuelist.rs) :
- désérialisation `graph: null` / `pre_wait: null` explicites
- **contrat end-to-end : le vrai fichier `examples/orbe-acousmatique.hfg`
  livré doit désérialiser en entier** — la donnée réelle ne peut plus régresser

**Validation live bridge** (OSC réel port 8001, ORBE chargé) :
- recall `"7"` (cue_number) → Élévation joue (mv-elev, tracks 1-12)
- recall `"2"` (fallback index 1-based, aucun cue_number 2) → Loom joue
- recall `"99"` → warning not-found + nack, aucun crash, rien ne joue
- double-clic GUI sur Scatter → Scatter joue (même chemin IPC, même root cause)

**Leçons** :
1. `#[serde(default)]` ne protège PAS contre les nulls explicites — tout champ
   que le frontend peut écrire null doit être `Option`, point. Auditer les
   contrats IPC en regardant la DONNÉE réelle (.hfg), pas les intentions.
2. Piège d'environnement qui a coûté du temps de diagnostic : l'app desktop
   installée tournait en même temps que le bridge et **possédait le port UDP
   8001** — le receiver du bridge était sourd, les OSC tombaient dans l'app
   desktop. `osc_in_stats` (`packets_received`) est la sonde décisive ; sur
   Windows, `netstat -ano | grep :8001` identifie le possesseur du port.
3. La garde anti-recall concurrent (`isRecalling`/`recall_in_progress`) nack
   un recall arrivant pendant le recall précédent — comportement console
   correct : les tests de rafale doivent espacer les recalls.

## T6-bis — reliquats miroir du centroïde live et de la boucle de formation (CORRIGÉ)

Retour terrain post-1.1.1 : avec un move transform shifté, les tracks et la
trajectoire partaient d'un côté mais le centroïde de l'autre — connecteurs
traversant la scène. T6 avait migré les helpers centralisés mais deux
conversions inline pré-T6 survivaient dans `useRenderLoop` : le centroïde
live (`(x,z,y)` en dur au lieu de toThree) et la boucle instantanée de
formation (même permutation dans le buffer). Fix : extraction du centroïde
en helper pur testable `liveCentroidToThree` (formationVisual.ts) + toThree
centralisé pour la boucle. Régression : formationVisual.test.ts (4 tests —
y backend doit partir en −z three, jamais +z). Validé live : shiftX+shiftY
massifs sur un move en jeu — octaèdre du centroïde au centre exact du
cluster, boucle traversant les objets. Leçon : le grep de la permutation
naïve `(x, z, y)` aurait dû faire partie de T6 — les conversions inline
sans commentaire sont la classe de reliquat à auditer après toute migration
de repère.

## Série U — run de l'épilogue en conditions opérateur (2026-12-09)

Méthode : bridge v1.1.2 frais, `conduite-epilogue.hfg` conduit en DRY-RUN
(la répétition documentée) avec timecode roulant injecté par OSC
(`.scratch/tc-pump.mjs` — HH:MM:SS:FF 25 fps, 4 envois/s) — le format
compressé : sauts de TC juste avant les cues au lieu des 1 h 25 réelles.

### Validé — la mécanique de spectacle tient

- **TC chase** : cues tirées au franchissement exact du timecode (Pre-show
  à 0, Houselights à 570, Ouverture à 600) — horloge affichée, chip TC•,
  log throttlé `Timecode(x) ×598`.
- **Cue Tracking (2 Houselights)** : la formation survit — le move Orbit
  n'est pas tué, scope respecté.
- **Follow 5→6** : Tempête tirée à 1170, Calme auto-enchaîné ~20 s après
  (wall-clock, documenté).
- **GO manuel** (cue 7 volontairement hors-TC) : Pendule spawné, chaîne
  NOW/NEXT correcte. Log « Cue next ».
- **S1 safety** : `/stagespace/cue/recall S1` — résolution du cue_number
  alphabétique, `mv-safe` activé. Le filet documenté fonctionne.
- **Respawn réel** : la chaîne backend orbit→montee→duo→tempete→calme→
  pendule→safety prouve que chaque cue remplace la formation.
- **T7 régression** : recall OSC cue_number "7" sur ORBE + double-clic GUI —
  les deux passent (vérification indépendante du fix upstream).

### U1 — rebind cue→pad cassé dans 4 shows sur 6 (sévérité haute)

Après chaque recall, les moves respawnés deviennent orphelins : pads sans
contrôle, indicateur Jeu à IDLE pendant le jeu, chip « +N ⚠ re-attach » à
cliquer manuellement — à CHAQUE cue nouvelle (le self-heal par
lastMovementId ne couvre que les re-recalls du même snapshot). Cause :
`syncSlotMovements` rebind par `lastMovementId` exact (impossible au
premier recall — les ids live sont `mv-<timestamp>-<rand>` alors que les
snapshots portent des ids sémantiques `mv-orbit`) puis par **nom exact** —
or les shows scriptés nomment leurs slots en prose (« Canon — trajet ×4 »)
et leurs moves court (« Canon »). Mesuré : orbe/sillage/traverse/grid =
**0 %** de match, epilogue 12/17, feature-tour 12/12 (ce qui masquait le
défaut au road-trip précédent). Pistes : le snapshot devrait porter
l'identité du slot d'origine (rebind exact), ou les shows aligner les noms.
Effet de bord aggravant : l'orphelin invisible bloque le chargement de show
(« stop all moves first » alors que les pads semblent stoppés).

### U2 — CRITIQUE contenu : l'épilogue ne peut pas jouer tel quel

`conduite-epilogue.hfg` — le show phare documenté — ne porte **aucune
venue** : `tracks: {}` vide, pas de holProject ni manualOscIds. Pire : la
section présente-mais-vide **vide la venue existante** au chargement
(`if (raw.tracks)` truthy → `manualOscIds: []`), détruisant exactement ce
dont le show a besoin. Résultat : tout recall échoue « track_index 0 hors
de la liste OSC globale (0 entrées) ». Reproduit en chaîne complète ; la
copie venue-24 (`.scratch/epilogue-venue24.hfg`) joue parfaitement — la
remédiation est prouvée. Deux volets : (a) le fichier doit embarquer sa
venue (24 objets) — aucun .hol ne shippe avec ; (b) le loader ne devrait
pas traiter une section vide comme « venue vide explicite ».

### U3 — diagnostic trompeur « Check the spatializer »

Le toast de recall partiel dit « Check the spatializer » quand la vraie
cause est l'absence d'objets configurés — et en DRY-RUN le spatializer est
hors sujet par construction. Le message envoie l'opérateur au mauvais
endroit ; la cause backend (« mapping stale, re-sélectionner les tracks »)
est exacte mais ne remonte pas.

### Observations mineures

- Sous-titre NOW « + X busked » affiché aussi quand X est le propre move de
  la cue courante — se lit comme une contradiction (« 6 Calme » + « Calme
  busked »). Pendant le crossfade les deux moves vivent, l'info est vraie
  mais le mot prête à confusion.
- Saut de TC large : le chase tire **toutes** les cues intermédiaires en
  cascade (mv-duo activé lors du saut 640→1167). Défendable pour l'ordre
  des side-effects, mais un « locate » droit à la cue due serait le
  comportement attendu d'une reprise en cours de spectacle — question de
  design ouverte.
- Le log opérationnel enregistre la **réception** des commandes, pas leur
  aboutissement : le premier `ShowLoad` refusé (moves en jeu) y figure
  comme une ligne normale — trompeur à la relecture.
- pkill/pgrep self-match : les scripts de harness doivent utiliser le trick
  `tc-pum[p]` — le pattern brut tue le shell appelant (piège tooling).

### Non couvert cette session

Surfaces audio, venue adaptation UI, plugins .ssx, throw radar, poses goto
animées, cue 16 (swap de global graph — activé mais non inspecté
visuellement), fin du run (cues 8-18 — même mécanique que les validées).

## Étude UX — features invisibles : le silence audio et le chemin de croix du draw (2026-12-10)

Commande owner : étudier la visibilité/accessibilité de deux parcours qui
« peuvent sembler cachés ». Méthode : chemin du débutant confronté au code
et à l'UI live, chaque friction datée et localisée.

### Étude 1 — le silence audio : une feature qui ne dit pas pourquoi elle ne marche pas

**Le parcours du débutant, minute par minute.** Il découvre l'onglet Audio
du drawer live (Jeu) — interface propre et invitante : « + Add audio mod »,
source Bass, cible Radius Scale, intensité. Il clique Add. Le mod apparaît.
Et puis **rien. Pour toujours.** Aucun message, aucun indice, aucune
activité. Le mod affiche deux sliders (Intensity, « Lissage » — reliquat
F4) mais pas même la valeur live de sa source — impossible de voir que Bass
vaut 0 ou que rien n'écoute.

**La chaîne de prérequis cachés, vérifiée dans le code :**
1. La capture ne démarre **jamais** seule — `audioListening: false` initial,
   aucun auto-start au chargement d'un show pourtant construit sur des mods
   audio, aucun auto-start au boot alors que le device choisi est persisté.
2. L'activation vit dans l'**Atelier** — une autre surface que celle où
   l'on crée les mods.
3. Le panneau AUDIO IN est **replié par défaut** (`ss-layout-audioExpanded`
   initial false) au premier lancement.
4. À l'intérieur, « Audio Input » est un **second niveau** de section
   repliée — deux clics de dépliage avant de voir le bouton Start.
5. `audioListening` n'est consommé que par AudioPanel — **aucun indicateur
   de capture** statusbar, drawer, ou ailleurs. Le silence est total.
6. Circonstance aggravante : les mods s'attachent au move **en contexte
   d'édition** (chip « editing: X » discrète) — l'utilisateur peut croire
   le mod global, et même capture active + mod créé, si ce move-là ne joue
   pas, silence encore.

**Ce qui est validé et bon** : la capture elle-même marche (BPM 99 à 52 %
de confiance, RMS/bandes vivants sur device ALC1220 réel), les mods
persistent à la navigation, le modèle cible-macro est cohérent avec le
reste du système.

**Propositions par coût/impact :**
- **P1 — le drawer Audio signale et agit** (petit, transforme tout) : quand
  la capture est inactive et que des mods existent, bandeau « Audio input
  inactive — les mods sont figés » avec le bouton **Start directement là**
  (l'action store est indépendante de la surface). Bonus : valeur live de
  la source sur chaque rangée de mod (« Bass 42 % ») — la chaîne devient
  visible d'un coup d'œil, le debug devient trivial.
- **P2 — auto-start** : si le device persisté existe et que des mods sont
  présents (au chargement du show ou au boot), démarrer la capture —
  opt-out en préférence. Un show audio ne devrait pas démarrer muet.
- **P3 — indicateur statusbar** : chip micro cohérent avec TC/OSC —
  l'état d'une ressource live ne devrait jamais être invisible.
- **P4 — scope explicite** : l'onglet Audio devrait nommer sa cible
  (« mods de Orbit Ensemble ») plutôt que dépendre de la chip d'édition.

### Étude 2 — le draw : un chemin de croix en 5 verrous non signalés

**Le modèle mental du débutant** : « je veux dessiner ma trajectoire » →
il cherche une action *Draw*. Ce qu'il trouve :

**Verrou 1 — le bouton.** Un crayon de 13 px dans une strip verticale
étroite du canvas 3D, désactivé à 30 % d'opacité — visuellement du bruit
de fond. Sa seule explication est un tooltip au survol : « No drawable
node — add a DrawSpline / EvaluateSpline / VectorField(drawn) node first ».
Ce tooltip suppose la connaissance de **toute l'architecture node** :
qu'il faut un move en édition, que le mode Expert existe, où sont les
nodes, comment on les ajoute. Et ne dit pas *où* aller.

**Verrou 2 — la recherche trompeuse.** Réflexe naturel : bibliothèque de
templates, taper « draw ». Vérifié dans le code : seules les variantes
**avancées** répondent (« Spline Trim », « Spline Offset » — via « drawn »
en substring dans leurs descriptions) — le preset d'entrée, le simple,
est précisément absent : « Spline Path » se décrit « Objects follow a
Catmull-Rom spline through control points » — jargon mathématique (spline,
Catmull-Rom, control points), tags « organic/geometric ». Pire qu'un silence :
la recherche conduit le débutant vers les variantes expertes et lui cache
la porte.

**Verrou 3 — le mismatch de modèle.** Même en trouvant la catégorie
« spline » : dessiner est une *action*, la bibliothèque est une *librairie*
— le débutant ne cherche pas un preset, il cherche un crayon. Le preset
« Spline Path » est pourtant **exactement ce qu'il lui faut** (graphe
pré-câblé DrawSpline→EvaluateSpline→Output, vérifié dans shapePresets) —
mais rien ne l'y conduit.

**Verrou 4 — le contexte d'édition invisible.** Le dessin atterrit dans le
move en cours d'édition — sans indication à l'écran au moment critique.
Dessiner dans le mauvais move = trajectoire perdue sans comprendre pourquoi.

**Verrou 5 — le câblage manuel.** Hors preset, ajouter DrawSpline ne
suffit pas : il faut câbler DrawSpline→EvaluateSpline→Output — expertise
node-graph complète requise pour un geste que l'utilisateur imagine simple
comme un dessin.

**Ce qui est validé et bon** : le spline studio lui-même (T3, e2e), les
trois outils freehand/place/edit, les primitives, l'undo, le hot-swap
live du dessin, la persistance — la mécanique est solide une fois
l'entrée franchie. Le problème est purement un problème de porte d'entrée.

**Propositions par coût/impact :**
- **P1 — transformer le verrou en porte** (petit, transforme tout) : le
  bouton Draw désactivé devient un appel à l'action — clic (ou bouton
  visible à côté) → « Créer un move dessinable ? » qui applique le preset
  Spline Path au slot courant/nouveau. Le cul-de-sac devient le chemin
  rapide ; le tooltip reste pour l'expert.
- **P2 — réparer la recherche** (trivial) : tags « draw/drawn/hand-drawn »
  sur les presets spline + nommage en langage utilisateur (« Drawn Path —
  draw it yourself ») + description « a path you draw by hand in the 3D
  view ». La recherche « draw » doit répondre.
- **P3 — contexte visible pendant l'action** : overlay d'une ligne dans le
  canvas en draw mode — « drawing into ⟨nom du move⟩ — Esc to finish ».
- **P4 — confirmation post-dessin** : toast « spline captured — ▶ le pad »
  ou auto-preview, pour boucler la boucle « j'ai dessiné → ça joue ».

### Pattern commun — la leçon de design

Les deux études partagent la même maladie : **la feature existe, est
solide, mais son prérequis est invisible et son silence est total**.
Ni l'audio ni le draw ne sont cassés — ils sont *introuvables ou muets
sans explication*. Le principe correctif transverse : tout contrôle
désactivé/inerte doit dire pourquoi, proposer l'action qui le débloque,
et idéalement la faire lui-même — « disabled is a dead end; make it a
door ». Candidat pour une passe systémique (même famille que l'audit
des mirrors F1/R1/R3).

### Résolutions (2026-12-10, validées live)

Les P1 des deux parcours sont implémentées, testées et validées en live :

- **Audio** — `AudioModList` (partagée Inspector/Perform) : bandeau amber
  « Audio input inactive — mods are frozen » + bouton **Start inline** dès
  qu'un mod existe sans capture ; valeur live de la source sur chaque rangée
  (« 66 % » en vert — la chaîne devient visible d'un coup d'œil) ;
  « Lissage » → « Smoothing ». Validé live : clic Start inline → capture
  démarrée, bandeau disparu, valeur live affichée — et cohérence
  inter-surface (141 BPM visibles dans l'AUDIO IN de l'Atelier).
  Tests : `AudioModControls.test.tsx` (5).
- **Draw** — le crayon n'est plus jamais un cul-de-sac : sans node
  dessinable, clic → modale « Make “⟨move⟩” drawable? » (ton danger si
  remplacement, ton accent si création — nouveau prop `tone` du
  ConfirmModal) qui applique le preset Spline Path pré-câblé au move édité
  ou en crée un, puis **enchaîne directement en draw mode**. Validé live :
  2 clics du crayon au studio complet (template appliqué, points
  auto-chargés, Done/Cancel, hints). Tests : `DrawDoor.test.tsx` (4).
- **Recherche** — description du preset principal en langage utilisateur
  (« Draw the trajectory by hand in the 3D view… ») : « draw » répond
  désormais le bon preset. Test filterPresets.
- Correction de l'étude ci-dessus : la recherche n'était pas morte mais
  trompeuse (variantes expertes seules visibles) — verrou 2 amendé.

## Résolutions U1/U2/U3 — rebind structural, venue épilogue, diagnostic recall (2026-12-10)

Les trois findings ouverts de la série U sont corrigés — vérifiés toujours
d'actualité dans le code avant correction (rien n'avait bougé depuis
l'analyse).

### U2 (CRITIQUE) — l'épilogue embarque sa venue + le loader ne vide plus

- **Contenu** : `conduite-epilogue.hfg` porte désormais sa venue 24 objets
  (`manualOscIds` 1-24 + `selectedTrackIds`) — la forme exacte déjà
  éprouvée d'ORBE, cohérente avec la doc compagnon (« Holophonix, 24
  objects ») et le catalogue du welcome modal qui promettait 24 tracks.
- **Loader** (`persistenceSlice.ts`) : une section tracks qui ne dit rien
  sur la venue (artefact `[]`, ou objet sans holProject ni manualOscIds)
  n'est plus traitée comme une venue vide explicite — la venue en place
  est conservée. Une vraie venue continue de s'appliquer (sémantique
  document intacte). Compat : les vieux fichiers utilisateurs en forme
  liste chargent toujours, simplement sans effet destructeur.
- Verrous : 2 tests de régression loader (forme liste + forme objet vide)
  + le test catalogue resserré — un show livré DOIT embarquer sa venue en
  schéma objet (le fallback par trackIds des slots masquait exactement
  cette régression).

### U1 — le snapshot porte l'identité du slot (rebind exact)

Leçon de la mesure : full-feature masquait le défaut (noms exacts par
chance, 12/12) — les 5 autres shows nomment leurs slots en prose. La
piste retenue parmi les deux : **le snapshot porte le slot_id** plutôt
que d'aligner les noms (les noms prose sont une feature — lisibilité
opérateur — pas le bug).

- **Contrat** : `MoveSnapshot.slot_id` (Option, pass-through backend —
  les slots sont un concept frontend, le backend les ignore). Au store,
  l'id du snapshot EST l'id runtime du move = `slot.movementId` :
  l'estampillage est trivial et exact. Chemin score : le clip référence
  le slot explicitement — estampillé à la source dans `scoreSnapshot`.
- **Rebind passe 0** dans `syncSlotMovements` : identité exacte par
  slot_id, la cue courante prime en cas de doublon inter-cues. Insensible
  aux renommages (passe 2) et aux ids timestampés qui ne recroisent
  jamais l'id sémantique (passe 1) — les deux passes historiques restent
  en fallback pour les cues ancien format.
- **Backfill des 6 shows livrés** : signal d'identité de graphe canonisé
  (nodes+edges) — mesuré 100 % de match, zéro ambiguïté ; 48 moves
  estampillés, diffs chirurgicaux (indentation de chaque fichier
  respectée). La donnée confirme l'intuition d'authorship : les shows
  ont tous été construits en jouant des slots puis en storeant.
- Verrous : tests passe 0 (3 — exactitude, slot occupé, fallthrough) +
  estampillage (2 — dont move buské non estampillé) + test de cohérence
  catalogue : tout move snapshoté d'un show livré résout un slot existant.

### U3 — la cause backend remonte dans le diagnostic

Un échec de respawn est TOUJOURS antérieur à l'émission OSC (validation
tracks hors liste, compile graphe, stateful+direction…) — « Check the
spatializer » était donc un faux diagnostic systématique, pas juste
parfois. Le payload `cue-recalled` porte désormais `failed_moves:
[{id, error}]` ; le toast surface la cause dédupliquée (« track_index 0
hors de la liste OSC globale — re-sélectionner les tracks »). Tolérant
à l'ancienne forme string[] (bridge dev stale). Tests : 4.

### Dette restante connue

- Les cues stockées AVANT ce fix (shows utilisateurs existants) n'ont pas
  de slot_id — les passes 1/2 restent leur seul recours ; re-storer les
  cues estampe. Le message opérateur « +N re-attach » reste disponible
  comme filet.
- Rebind des moves buskés : pas de slot d'origine par définition —
  hors scope (ils n'ont jamais été pad-pilotés).

## Série L — le flood OSC-IN et la noise lane (2026-12-10)

### Le constat — deux pièges environnementaux en chaîne

Le run épilogue bloqué a révélé une mécanique de mort silencieuse du
canal de contrôle, entièrement reconstituée et vérifiée dans le code :

1. **Le spatializer inonde le port d'entrée** — HOLOPHONIX Designer
   (logiciel légitime) arrose 127.0.0.1:8001 de streams UDP continus
   (positions des 24 objets). Stats relevées sur le bridge : 18 447
   paquets reçus, 3 920 droppés, **0 matché** — du bruit pur pour un
   stagespace sans mappings configurés, qui partage le même socket que
   le canal de contrôle `/stagespace/*`.
2. **Le fichier show impose son `oscInPort` au chargement** —
   `persistenceSlice` appelle `set_osc_receiver_port` avec la valeur du
   fichier (vérifié ligne 741). Correct en production (la console est
   sur un port fixe connu) — mais en dev/test, charger l'épilogue
   rebinde le receiver sur 8001, droit dans le flux du spatializer, et
   toute console configurée ailleurs devient silencieuse **sans aucun
   signal**. Combiné à la garde anti-rebind pendant le playback, la
   situation devient inextricable à diagnostiquer depuis l'extérieur.
3. **Avant le fix, chaque paquet de bruit payait le pipeline complet** —
   scan de tous les mappings (récursif, avec allocations), écritures
   cache/learn. Si le reader thread ralentit sous la charge, le buffer
   kernel UDP déborde et droppe **indistinctement** — y compris un
   `/stagespace/panic`. Le voyant console n'aurait rien montré : les
   commandes n'arrivent simplement jamais.

### Le mécanisme — routage par lanes + noise lane

Le receiver route désormais les flux entrants en trois lanes :

- **Contrôle** `/stagespace/*` — jamais throttlé, jamais verdicté : un
  panic ou un recall traverse toujours, même en rafale, même sous flood.
- **Signal matché** — pleine cadence toujours : les aspects
  delta/velocity exigent chaque message, rien n'est jamais échantillonné.
- **Bruit non-matché** — verdicté au premier scan vide, puis
  échantillonné à 50 Hz par adresse (NOISE_SAMPLE_WINDOW = 20 ms) :
  largement assez pour la fraîcheur des nodes OSCInput (le graphe tick
  au frame rate) et pour le learn. Le reste est droppé pour un hash
  lookup — et les échantillons **sautent le scan** (le verdict garantit
  qu'il ne matcherait rien) : le coût du bruit devient marginal quelle
  que soit sa cadence.

Propriétés clés :

- **Invalidation à toute mutation des mappings** (add/remove/enable/
  clear) — une adresse classée bruit peut devenir signal ; testé.
- **Borne mémoire** : 2048 verdicts max, reset amorti auto-cicatrisant
  au-delà — le garbage à adresses aléatoires ne fait pas gonfler la map.
- **Injection manuelle hors noise lane** (`handle_message`, CLI/tests) —
  chaque appel intentionnel est traité pleinement et ne produit pas de
  verdict.
- **Migration au rebind** : les verdicts survivent au changement de port
  (même Arc) — pas de fenêtre de re-scan en plein flood.
- **Visibilité** : `noise_dropped` + `top_noise` (top 8 adresses
  droppées, avec volumes) dans `OscInStatsSnapshot` — l'opérateur peut
  enfin *voir* les streams inconsistents tenus à l'écart au lieu de
  les subir en silence.

### Tests — 8 nouveaux, dont le test d'acceptation

`flood_never_drowns_show_control` : deux threads de flood multi-adresses
en rafale continue (le profil exact du spatializer — `/track/N/position`
×24) **avec 20 mappings configurés** (le cas réel où le bruit paierait
le plein tarif sans la lane) — les 15 `/stagespace/panic` envoyés
pendant le flood arrivent **tous** au sink, et plus de 90 % du bruit
est droppé. Mécanisme unitaire : throttle, échantillon post-fenêtre,
jamais de throttle sur flux matché, invalidation, visibilité stats,
borne mémoire, contrôle jamais verdicté. Suite engines : 687/687.

### Reste / hors scope assumé

- Les streams **matchés** à cadence abusive restent du signal légitime —
  c'est une question de capacité du pipeline, pas de bruit (hors scope
  volontaire). Si un jour nécessaire : coalescing latest-wins par
  mapping pour les destinations position (jamais pour delta/velocity).
- Le trou de diagnostic « contrôle devenu silencieux » (rebind dans un
  port mort/inondé, console mal configurée) n'est pas comblé : le
  voyant console montre la réception, rien n'alarme le silence.
- Un pré-filtre par premier segment (index des mappings) réduirait le
  coût du scan pour le trafic dense légitime — optimisation indépendante,
  non nécessaire pour la résilience.

## Série L2 — le volume sortant : ré-émission statique et delta-send (2026-12-10)

### Le constat — mesures terrain, pas spéculation

Session de benchmark pilotée (sondes UDP directes, comptage réel des
paquets sortants) :

- **idle total (0 move, 0 manuel) : 0 paquet/s** — silence correct au
  repos complet, l'early-return du merge fait son travail.
- **objet statique tenu (hold, position manuelle) : 60 paquets/s par
  objet, pour toujours** — la position part à chaque frame sans jamais
  changer. Scène typique à 24 objets tenus : 1440 paquets/s de bruit
  pur que le spatializer doit parser en permanence — et dont la file
  d'entrée, si sa consommation est moindre, se remplit sans borne
  (l'utilisateur observe Designer « finir de consommer » après le stop).
- **canaux : déjà delta-filtrés** (`approx_eq` ±1e-3) — seules les
  positions échappaient au filtre. Asymétrie de design accidentelle.
- **le sender n'est jamais le goulot** dans les scènes mesurées : frame
  merge 1-5 ms sur un budget de 16,6 ms à 60 fps, même en build debug
  sous swarm 24 objets. Le CPU « fou » du bridge est celui du build
  debug — la release est 10-20× plus rapide sur ce chemin.

### Le mécanisme — delta-send positions + heartbeat

- **Delta-send positions** (`position_changed`, ±1 mm contre la dernière
  position ENVOYÉE — une dérive lente accumule et franchit ε au lieu de
  passer sous ε à chaque frame indéfiniment) : le paquet ne part que si
  la position a bougé, si un canal a changé, ou au heartbeat.
- **Heartbeat ~1 s** (60 frames) : un spatializer redémarré — ou des
  paquets perdus, UDP sans garantie — redécouvre l'état complet sans
  intervention. Au heartbeat les canaux partent en entier, pas leur
  delta. Coût au repos : 24 objets statiques ≈ 24 paquets/s au lieu de
  1440 — réduction ×60.
- Objet en mouvement : pleine cadence préservée, rien n'est filtré du
  signal utile (testé — 1 mm à 60 fps est invisible pour un spatializer
  qui interpole).

### Verrous — 3 tests end-to-end (CountingSink)

`static_object_is_not_reemitted_every_frame` (≤10 envois en 3 s contre
~180 avant), `moving_object_emits_at_full_rate` (le mouvement n'est
jamais filtré), `slow_drift_eventually_crosses_epsilon` (la vérité ne
décroche jamais de plus d'1 mm).

### Reste / pistes non creusées

- Le drain exact côté Designer n'a pas pu être mesuré proprement (écho
  bruité, valeurs incohérentes) — mais son CPU reste bas sous charge
  légère (~2 %/cœur). La réduction de volume rend la question largement
  académique : à 100-300 paquets/s utiles au lieu de 1440, le consumer
  respire.
- Cap de cadence configurable (30 Hz) : levier supplémentaire si un
  consumer faible le demande — non implémenté, le delta-send d'abord.
- Le flux irrégulier en build debug saturé (zone + swarm) reste à
  caractériser — le vrai test est la release.

## Série L3 — le grand benchmark : qui accumule ? (2026-12-10)

### Méthode — l'écho Designer comme oscilloscope bout-en-bout

HOLOPHONIX Designer reçoit en 9000 et renvoie les positions appliquées
en 8001 (`/track/N/x|y|z` ~48 Hz/axe — cet écho est le flux qui inondait
le port, reconverti en capteur). Mesure directe du lag : distance entre
la position émise (`get_emitted_positions`) et la position appliquée
(écho, lu via mappings `Handler` passifs — le mapping sort l'adresse de
la noise lane et la rend lisible par `osc_get_all_values`). À 4,7 m/s,
100 ms de lag = 47 cm d'écart — mesure très sensible. Le test de drain
(arrêt net du stimulus → temps pendant lequel l'écho continue de bouger)
révèle le backlog. Scripts versionnés : `tools/bench/` (bench-ramp, bench-sustained,
bench-128). Attention au piège : le sniff UDP partagé Windows ne
voit PAS le trafic d'un socket déjà bindé — passer par les mappings du
receiver, pas par un second bind.

### Résultats — rampes et stress test

| Scénario | Charge | Durée | Gap/lag | Drain |
|---|---|---|---|---|
| orbite 4→24 obj (rampe) | 241→1437/s | 15 s/niveau | — | 0,02-0,56 s |
| orbite 24 obj soutenu | 1440/s | 89 s | 0,00-0,02 m stable | — |
| + distance-reality (canaux modulés, composition zone) | 1440-1544/s | 144 s | suivi parfait constant | 0,03 s |
| **orbite 128 obj rapide (cycle 4 s ≈ 9,4 m/s)** | **7709/s** | **6 min** | **0,60 m → 0,60 m (plat)** | **1,35 s** |

Sender pendant le stress test 128 : frame moyenne 7 ms (max 12,5) sur
budget 16,6 ms — en build DEBUG — fps min 59,3, CPU bridge 0,48 cœur.
Designer : 1,37 cœurs à 128 tracks (1,11 à 24).

### Verdict

**Ni stagespace ni Designer n'accumulent**, même à 5× la charge du
scénario problématique initial, même en debug, même après 6 minutes.
Le gap parfaitement plat est la preuve directe : toute consommation
ne serait-ce que légèrement plus lente que l'arrivée produirait une
croissance linéaire visible. La désynchro observée par l'utilisateur
avant le delta-send venait de la ré-émission statique (données mortes
par-dessus le signal). Le lag constant de ~60 ms à 9,4 m/s inclut
~30 ms de bruit de mesure (échantillonnage écho 48 Hz + lectures HTTP
séquentielles) et est sans conséquence aux vitesses réelles.

### Dette / observations secondaires

- Spikes de frame sender montant de ~4 à ~12 ms en fin de stress test
  (debug, probablement compétition CPU avec le flood d'écho entrant —
  2100 paquets/s de plus à traiter en entrée). À vérifier en release.
- `apply_distance_reality` scale les positions par `r^ex` — ex=1.0 à
  rayon 6 envoie les objets à 36 m. Sémantique extrême mais cohérente ;
  documenter les paramètres recommandés (ex petit) dans la doc feature.
- La noise lane throttle à 50 Hz/adresse : l'écho à 48 Hz/axe passe
  presque entièrement (48% droppé seulement sous flood 128 tracks).
  Protection efficace contre les rafales, moins contre les flux
  soutenus juste sous la fenêtre — acceptable (scan mappings cheap).

## Série S — le roadtrip score : transport, clips, curseurs, chase TC (2026-12-11)

Roadtrip orienté vue Score, piloté via le bridge (`/invoke` + SSE) puis
le navigateur intégré (captures + espion fetch) pour tout ce qui vit
côté frontend — le chase TC n'existe que dans la page.

### Actes 1-2 — transport et précision de tir : sains

- Transport play/stop/seek/rate : dérive constante +13 à +18 ms sur 14 s
  de lecture — l'horloge backend ne dérive pas, le léger offset est le
  coût fixe de la chaîne de commande.
- Clips → moves : spawn à +14/+38 ms après l'horaire théorique (dans un
  tick ≤50 ms — conforme au design) ; mort à fin+fade_out+tick — la
  queue de fade est voulue (le move reste actif pendant son fade).
- Exclusivité de lane : la coupe au fire du clip suivant fonctionne
  (mort exactement à la coupe + fade).
- Piège environnemental trouvé et documenté : `activate_move` exige les
  `osc_ids` positionnels — un clip mal résolu échoue en nack `score-nack`
  explicite (surfacé SSE), pas en silence.

### Acte 3 — poly-temporel : sain

Curseur x2 spawné en cours de lecture : spawn à 0,61 s (= 1000 ms/2 +
tick), positions en ratio exact 2:1, kill ciblé chirurgical (le master
continue indemne).

### Acte 4 — chase TC : UN BUG RÉEL CORRIGÉ + une illusion de mesure dissipée

**Le bug (corrigé, commit `63184fd`)** — la boucle collapse→restart.
Le transport score meurt *par design* au dernier événement + queue de
courbes (`duration_ms` n'est pas une borne de lecture, c'est l'étendue
éditable — design doc §294 « le transport vit jusqu'au dernier
keyframe »). Le chase TC traitait cette mort naturelle comme un stop
opérateur : chaque paquet TC roulant au-delà de la fin de contenu
relançait playScore → mort instantanée → re-paquet → boucle à la
cadence TC. Chaque cycle tuait et re-spawnait les moves `sc-*` et
coupait le TC-out media-sync. Fix frontend : `scoreTransportEndMs` +
garde dans `chaseTimecode` — pas d'auto-start au-delà de la fin de
contenu sauf boucle armée ; rewind dans le contenu ré-arme.

**Vérifié live** (bridge + navigateur intégré + espion fetch + SSE) :
- TC roulant 13→16 s après mort naturelle à 13000 : **zéro restart**,
  zéro invoke parasite — l'ancienne boucle est morte.
- Rewind TC à 5 s : auto-start immédiat, lecture qui suit.
- Varispeed correct : rate 1.08→1.0 converge en ~200 ms sans seek.

**L'illusion — les « morts prématurées » n'en étaient pas.** Des rounds
montraient le transport mourir ~100 ms après le play, curseur figé à
3045/10135. En réalité : le curseur rapporté après mort retombe à la
**dernière ancre** (`started_at=None` → elapsed=0 → cursor = seek_ms du
dernier ré-ancrage varispeed), pas à la position de mort. Sans set_rate
postérieur, l'ancre est le seek initial — d'où l'apparence de mort
immédiate. Les positions `global-positions` prouvent la vie : amplitude
montant au radius 6 de l'orbite pendant toute la capture. Le rejeu pur
backend (load/seek/play exact, sans frontend) : mort à 10,04 s pour un
seek à 3000 = exactement fin de contenu 13000. **Le transport est sain.**

**Mesures complémentaires (session 2 — trajectoires denses + captures)**
- Trajectoire curseur dense (150 ms) sur un round complet TC 2→15 :
  auto-start à +1,2 s, progression 1000,6 ms/s (= rate 1,0 exact après
  convergence varispeed), **drift chase −3 à −9 ms mesuré** — le varispeed
  résorbe intégralement le délai de résolution async de playScore
  (S5-d est un non-problème, retiré).
- Mort exactement au passage du curseur sur 13000 (fin de contenu) ;
  aucun restart pendant que le TC roule au-delà — fix vérifié en continu.
- **Rewind en lecture vérifié** : transport en free-run à 6307, burst TC
  à 3 → locate franc en arrière (respawn seek-while-playing, moves tués
  et re-spawnés — sémantique voulue : les moves du mauvais temps n'ont
  pas à survivre), tracking repris immédiatement à rate 1,0.
- **S5-a confirmé visuellement** : après la mort naturelle le curseur de
  la vue Score affiche ~2 s (la dernière ancre) alors que le TC était à
  8+ et la mort à 13 — capture à l'appui. Cosmétique mais trompeur en
  exploitation.
- **Intermittence non expliquée** : certains rounds de burst TC
  consécutifs n'ont produit aucune commande chase (espion vide) malgré
  réception backend parfaite (22 pkt/s en show-control) et chase armé.
  Corrélation suspectée : bursts lancés pendant qu'un transport
  précédent free-run encore (état playing du store) — le chemin
  rewind-en-lecture passe alors par la branche playing, pas par
  l'auto-start. À repréhension propre si ça se reproduit en conditions
  opérateur réelles.

### Findings secondaires ouverts (actes 5+)

- **S5-a** — UX : à la mort naturelle, le curseur affiché *recule* à la
  dernière ancre au lieu de rester à la position de mort. Cosmétique
  mais trompeur — c'est ce qui a illusionné la mesure. Piste : le
  scheduler pourrait écrire la position finale dans seek_ms avant de
  fermer `started_at`.
- **S5-b** — `move-stale-killed "Vague"` observé en pleine session :
  le watchdog a tué le worker RoseCurve (24 objets). À reproduire en
  isolation — le catch-up fire avec offset (spawn mid-course) est le
  suspect principal, sinon la calibration du watchdog en build debug.
- **S5-c** — à la mort naturelle, des positions continuaient d'évoluer
  finement en fin de capture (amplitude ~4,8 dérivant) — vérifier que
  les EndMove de fin de contenu coupent bien tout (fade tails ? revert
  en cours ? moves orphelins de catch-up ?).

### Acte 5 — stress/endurance : UN BUG CONFIRMÉ + mesures nominales

**S5-b partiellement expliqué — une partie des cycles dégradés était le
conflit de wrap (S5-e), mais le freeze worker lui-même reste OUVERT :
ré-observé en conditions réelles pendant l'acte 6 — voir la section
« Où reprendre » en fin de série.**
Mesures nominales d'abord :
- Boucle 9000-13000 : wraps à 2,23 / 6,08 / 10,05 s — cycles exacts de
  ~4 s, infinie, jamais de mort (trajectoire dense).
- Seek spam ×20 en lecture : transport vivant, curseur cohérent.
- Cycles catch-up rapides play/stop ×10 : 8/10 propres.

**S5-e CONFIRMÉ puis CORRIGÉ — le re-fire de boucle perdait la course
contre le hard-cut.** Le toast en pleine boucle : « Score: clip sc2
skipped — [conflict] Move 'sc-sc2' is already active or being
activated ». La séquence fautive : au wrap, le scheduler coupe les moves
du cycle (`deactivate_move_arc` — asynchrone, l'id reste enregistré
pendant toute la durée du fade ~0,5-1 s), reboucle le curseur à
loop_start, et le premier événement du cycle — un clip placé exactement
à loop_start — tire immédiatement : l'id est encore actif → conflit →
**le clip était skippé pour tout le cycle**. La boucle était
visuellement parfaite (curseur) mais le move ne re-jouait qu'un cycle
sur deux — silence audible en boucle. Même mécanisme pour les 2/10
cycles sans move du stress rapide play/stop.

**Fix (ids suffixés par cycle, précédent repeat `-k`)** — chaque curseur
porte un compteur `cycle` (runtime pur, jamais persisté) incrémenté à
chaque hard-wrap. Le scheduler reconstruit à chaque passe sa copie de
clips avec les movement_ids suffixés `-c<cycle>` (`cycle_suffix_clips`,
miroir de `namespace_clips`) : cycle 0 = ids nus inchangés (comportement
strictement identique hors boucle), passes suivantes = incarnations
distinctes — le re-fire ne collisionne jamais avec l'instance
précédente encore en fade-out. Le fade du cycle mourant se termine
pendant que la nouvelle incarnation joue : **fondu propre au
rebouclage, pas de clic** — mieux qu'un cut synchrone. Le compteur vit
dans l'état curseur (pas dans le thread) : il survit aux respawns —
hot-swap et seeks gardent des ids cohérents, l'inheritance et les
EndMove restent exacts en cours de boucle. Deux durcissements connexes
: `stop` bump aussi le cycle (ses kills honorent les fades async — un
replay rapide dans la fenêtre de fade collisionnait pareil) ; `load`
reset à 0 (kill synchrone fade-0 — ids libres, numérotation propre par
document).

**Vérification** — test de régression intégré
`loop_wrap_refire_spawns_distinct_ids_each_cycle` (scheduler réel,
boucle 600 ms, clip spannant tout le cycle) + live bridge :
wraps exacts à 4,66/8,74/12,26 s ; incarnations `sc-sc2` (0,3→5,4 s),
`sc-sc2-c1` (4,7→9,3), `-c2` (8,5→12,3), `-c3` — **le chevauchement
4,7-5,4 s est le fade propre en action** ; 39/39 sondes mobiles dans la
boucle (zéro figée) ; zéro nack. 167/167 tests backend, clippy/fmt
verts.

**Vérification e2e (vraie vue Score, chemin opérateur complet)** —
show chargé par `/stagespace/show/load` → `loadShowFromPath` frontend,
boucle armée 9-13 s (reflet exact dans l'UI — bande teal, bouton LOOP,
« from 9.0s to 13.0s »), **PLAY pressé dans la vue** → résolution
`scoreResolve` frontend → scheduler. Captures : curseur traversant le
clip Vague en lecture (9,26 puis 11,73), status « 1 live / SCORE ▶ /
1441 osc/s », **aucun toast nack** (le coin bas-droit reste vide —
pré-fix il explosait à chaque wrap). Sonde backend parallèle : wraps à
1,69/5,77/9,72/13,83, incarnations `sc-sc2-c4`→`c8` distinctes par
cycle (le compteur part de c4 — preuve vivante de sa persistance à
travers les plays), overlap de fade ~0,8 s visible entre incarnations,
50/50 sondes mobiles. La chaîne e2e complète est validée : résolution
frontend, scheduler fixé, rendu de la vue, sortie OSC.

**S5-b requalifié puis RE-CONFIRMÉ** — le `move-stale-killed "Vague"`
n'est pas reproduit en conditions contrôlées (offsets O(1) innocents,
cycles propres), MAIS ré-observé en usage réel pendant l'acte 6 — le
finding reste ouvert, voir « Où reprendre » ci-dessous.

**S5-c résolu (non-issue)** — les EndMove de fin de contenu coupent
correctement : move actif pendant sa queue de fade (~0,7-1 s) puis
nettoyé — les positions résiduelles observées étaient les fades/revert.

### Acte 6 — édition e2e dans la vraie vue Score : toute la grammaire validée

La surface éditoriale (jamais exercée bout-en-bout jusqu'ici) testée au
navigateur intégré dans la vue réelle, avec double vérification : le
payload `score_timeline_load` espionné au play (vérité du document
résolu) et le `.hfg` sauvegardé (vérité persistée). Toutes les mesures
sont **exactes**, pas approximatives :

**Création de clip par menu contextuel + picker** — clic-droit sur lane
vide à 14,7 s → « Add clip at 00:14.70 » (position calculée exacte) →
picker → « Montée » : clip créé à **startMs 14700 exactement**. La
sélection révèle l'inspecteur complet (enveloppe, params Spiral,
transform per-move).

**Duplication** — bouton `⧉ dup` : copie indépendante créée, compteur
3→4 clips.

**Drag de déplacement** — pointer events synthétiques sur le clip :
`startMs` 14700 → **13350** (−1350 ms au snap près). Premier essai
« non mesuré » = artefact de mesure (deux clips superposés — la sonde
lisait celui de derrière) ; la vérité du payload a innocenté le
produit.

**Resize par la poignée droite** — scan pixel fin localise la poignée
(`right-0 top-0`, ~4 px) ; drag vers la gauche : `durationMs` 20000 →
**17300** (−2700 ms).

**Peinture de keyframes** — sélection lane GLOBALFX → éditeur « click
to place a keyframe — speed » : deux clics posent deux keyframes,
l'interpolation se dessine en direct (triangle complet avec la clé de
base auto à t=0). Persistés **exacts** dans le .hfg :
`{"speed": [{"t":0,"v":1},{"t":2400,"v":2.45},{"t":5350,"v":1.27}]}`.

**Split** — `✂ split` désactivé tant que le curseur est hors du clip
sélectionné (title « Cursor outside selected clip » — le produit se
défend correctement ; le scrub de règle exige un **drag**, pas un clic
simple — deux pièges de harness, pas des bugs). Curseur scrubbed à
15,65 s dans le clip, split cliqué : 4→5 clips, et le fichier montre la
coupe **mathématiquement exacte** — le clip (13350, dur 17300) devient
gauche (13350, dur **2300**) + droite (**15650**, dur **15000**) :
2300+15000 = 17300 préservé, la droite démarre exactement au point de
coupe.

**Persistence round-trip complet** — Ctrl+S sauve directement (chemin
connu après load-from-path, pas de dialog) ; le `.hfg` relu contient
tout : 5 clips aux positions éditées, keyframes de courbe, et
**région de boucle** `loopStartMs 0 / loopEndMs 15000` (armée par le
bouton ⟲ LOOP du transport). Reload par `/stagespace/show/load` :
la vue restaure tout — bande teal « from 0.0s to 15.0s », courbe
triangle intacte dans l'éditeur, clips en place. Le `null` de boucle
observé en chemin était un artefact de séquence (loop armée par IPC
backend → perdue au reload avant sauvegarde), pas un trou de
persistence du chemin opérateur.

**Non exercé e2e** — ripple/detach/unique/copy-paste (même pattern
bouton → action store que dup/split, risque faible), drag depuis la
library (MIME custom + biblioDragRef — WebView2), multi-sélection
shift-click, édition d'enveloppe fade par les poignées.

**S5-b re-confirmé en conditions réelles** — pendant la boucle e2e de
l'acte 5, le toast « Move "Vague" was stopped — its engine worker
froze » est réapparu en production réelle (Designer + bridge +
sondes actifs). Le freeze worker existe bien — non reproduit en
conditions contrôlées mais observé deux fois en usage réel : à
investiguer comme finding ouvert (charge machine ? timeout watchdog
trop court sous build debug ?).

### Où reprendre — état des lieux de la série S au 2026-12-11

**La série score est complète : 6 actes, 2 bugs réels corrigés, toute la
chaîne validée e2e.** Si tu reprends le travail score, lis d'abord
`docs/dev-bridge.md` section « Automation navigateur — leçons du
roadtrip score » — elle épargne de re-payer tous les pièges de harness.

**Environnement de reprise** (recette éprouvée) :

1. Bridge headless : `cd tauri-app/src-tauri && cargo test --test dev_bridge -- --ignored`
   (recompiler d'abord si le backend a changé — le bridge sert le dist
   frontend depuis le disque, penser à `npm run build` si le frontend a changé).
2. Ouvrir `http://localhost:4173/` dans le navigateur intégré, attendre
   la vue, PUIS envoyer le show par OSC :
   `/stagespace/show/load C:/Users/Administrateur/Documents/GitHub/stagespace/.scratch/show-score-test.hfg`
   (UDP port OSC-IN). ⚠️ ce fichier a été réécrit par l'acte 6 : il
   contient maintenant 5 clips (dont les Montée éditées/splittées), la
   courbe speed triangle et la boucle 0-15 s — le régénérer depuis git
   ou l'adapter si un état vierge est requis.
3. Venue : `{"cmd":"set_global_osc_ids","args":{"oscIds":[1..24]}}`.

**Findings ouverts, par priorité** :

- **S5-b — freeze worker en usage réel** (le seul vrai fil chaud). Le
  toast « Move "Vague" was stopped — its engine worker froze » est
  apparu **deux fois en conditions réelles** (Designer Holophonix ouvert
  + bridge + sondes python actifs, boucle score en lecture) — jamais en
  conditions contrôlées. Le watchdog tue après ~0,5 s sans write du
  worker. Hypothèses à trancher : (a) la machine chargée (build debug +
  Designer + probes) affame le thread worker au-delà du timeout —
  reproduire en chargeant volontairement la machine ; (b) le timeout
  est trop court pour les graphes lourds en debug — mesurer le pire
  frame time d'un worker réel sous charge ; (c) un vrai blocage
  (deadlock/contention) — instrumenter le watchdog pour logger le
  frame count exact et le graphe du move tué. Piste d'investigation :
  `rust-engines` watchdog stale, seuil 30 frames.
- **S5-a — cosmétique UX** : à la mort naturelle du transport, le
  curseur affiché *recule* à la dernière ancre varispeed au lieu de
  rester à la position de mort — trompeur en debug (a fait croire à des
  morts prématurées pendant tout l'acte 4). Fix probable : clamp
  curseur à la position courante au `break` du thread, pas à l'ancre.
- **Surfaces e2e non exercées** (acte 6) : ripple/detach/unique/copy-paste
  (même pattern store-action que dup/split — risque faible), drag depuis
  la library (MIME custom + `biblioDragRef`, spécifique WebView2),
  multi-sélection shift-click en drag groupe, poignées de fade de
  l'enveloppe, édition bezier des keyframes, lanes mute/mode exclusif.
- **Curseurs multiples en UI** — validés backend (poly-temporel exact)
  mais jamais pilotés depuis la vue.

**Méthode qui a payé** — à réutiliser pour les prochains territoires :
mesurer par sondes numériques (positions OSC, trajectoires de curseur,
payloads espionnés) + confronter au rendu visuel par captures ; ne
jamais conclure un bug produit depuis les pixels avant d'avoir éliminé
le piège de harness (les fausses « morts prématurées » de l'acte 4 et
le « drag sans effet » de l'acte 6 étaient tous deux des artefacts de
mesure — la vérité est dans le document/espion, pas les pixels).

## Série S — acte 7 : grammaire d'édition avancée + lanes comportementales + multi-curseur UI (2026-12-11, machine dewi)

Reprise sur la machine Linux de l'owner — bridge + navigateur intégré,
leçons de harness de la série S relues. Fixture reconstruite de zéro :
`examples/conduite-epilogue.hfg` copié en `.scratch/show-score-test.hfg`
(la venue y est désormais embarquée upstream — le contournement
epilogue-venue24 est obsolète), clips construits par les gestes réels.

### Grammaire d'édition — tout exact (vérité = .hfg sauvegardé, au ms)

- **Copy/paste** — Ctrl+C puis Ctrl+V : le clone atterrit exactement à
  la position curseur (9550 ms espionné = 9550 ms persisté), repeat
  hérité du move loop.
- **Drag de groupe multi-sélection** — shift+clic ×2 puis drag : les
  deux clips bougent d'un delta strictement identique (+4300 ms chacun).
- **Ripple** — activé, drag de clip1 : le clip suivant subit le même
  delta au ms (+3050 partout). La sémantique « tous les clips à la
  position d'origine ou après » est exacte.
- **Detach T5** — la couverture live du parent se fige à 23 pistes
  moins T5, nouveau clip indépendant [5] au même startMs.
- **Detach → new move** — clone créé dans la banque
  (« Orbit Ensemble ▸ T6 », nommage lisible), le clip détaché suit le
  nouveau slot.
- **Unique** — le badge « ×3 » compte correctement les clips partagés ;
  seul le clip sélectionné est re-ciblé sur le clone
  (« Orbit Ensemble ▸ unique »), les autres gardent l'original.
- **Follow/frozen** — bascule exacte : live → 24 pistes explicites
  persistées.
- **Flatten d'un cue clip** — CUE 3 Ouverture (1 move Montée) explosé :
  nouveau slot « Ouverture·Montee » matérialisé dans la banque, le clip
  le suit (suffixe `-0` pour l'index du move dans la cue).

### Findings UX d'édition

- **S7-a (UX, confirmé)** — le geste universel « clic simple puis
  shift+clic » ne constitue PAS le groupe : `selectClip` peuple
  `selectedClipId` sans ensemencer `selClipIds`, le shift+clic suivant
  ne contient que lui. L'opérateur doit shift+cliquer les DEUX clips —
  contraire à tous les éditeurs (DAW, explorateurs, Photoshop). Le drag
  abandonne alors silencieusement le premier clip. Fix proposé (1-2
  lignes) : `toggleClipMulti` ensemence avec `selectedClipId` quand il
  existe et n'est pas déjà membre.
- **S7-b (harness, consigné pour les prochains runs)** — un eval qui
  timeout côté outil NE signifie PAS que les opérations page n'ont pas
  abouti : le paste d'un eval « mort » a atterri en différé, créant un
  clip fantôme (`sc-mxjcfnhw`) présent au store mais pas au fichier
  sauvegardé — divergence store/fichier purement artifactuelle.
  Découper les gestes en evals courts et relire l'état après chaque.
- **S7-c (harness)** — `get_emitted_positions` est une HashMap
  obj_index→xyz sérialisée en clés STRING triées alphabétiquement
  (« 1 »,'10','11','2'…) ; la convertir en liste par `values()` et
  indexer `[0]` ne lit PAS obj0 mais obj1 — fausse alerte « le mute ne
  marche pas » dissipée. Depuis le delta-send upstream, un objet
  statique n'est tout simplement pas émis : key absente = frozen, pas
  bug (obj0 absent pendant que obj1-23 orbitent = preuve que le mute
  tient).

### Comportemental des lanes — exact aux deux modes

- **Mute** — la lane T1 mutée est exclue dès la résolution : le payload
  espionné montre le clip sans lane obj-1, osc_ids track [2,3,4,7…]
  cohérents avec track_indices positions [1,2,3,6…] (le contrat
  ids/positions est exact — PAS d'off-by-one, le log [ACTIVATE]
  imprime les positions). Runtime : obj0 jamais émis pendant la lecture.
- **Exclusif** — deux clips T5 en chevauchement (44100 / 45400) : le
  premier tiré est coupé au feu du second — un seul move T5 vivant à
  46s+ (l'original), la copie tuée.
- **Stacked** — même arrangement après bascule du chip EXC→STK : les
  DEUX copies T5 vivent simultanément (5 moves actifs au lieu de 3).

### Multi-curseur piloté depuis la vue — validé

- « + cursor » crée le chip C2 avec input de rate — passé à ×2 par
  édition directe. À la lecture : spawn namespacé `sc~c2-sc-mxjbuls8`
  (la Montée flattened tirée par le curseur ×2 selon sa propre horloge,
  prouvé au log backend), DEUX têtes de lecture distinctes visibles
  dans la vue. L'arrangement canon 1×/2× du design S4 est donc
  joignable entièrement depuis l'UI.

### Addendum acte 7 — courbes bezier, fades, et la leçon du modal fuîté

- **Courbes clip (per-move speed)** — peinture de keyframes par clic
  dans l'éditeur, sélection au point, conversion bezier (tangentes
  horizontales automatiques au tiers du segment), drag de keyframe et
  drag de poignée tangente avec miroir colinéaire — tout persiste au
  millième/décimale près dans le .hfg (`tin`/`tout` non horizontaux
  après drag, v déplacée 3.05→3.52). La chaîne éditeur → store →
  fichier est intègre.
- **Poignée fadeIn** — drag horizontal du triangle d'angle → fadeInMs
  persisté (6400) sur le bon clip. (fadeOut = même mécanique, tail.)
- **S7-d (harness, MAJEUR — déjà rencontré et re-rencontré)** — le
  modalGuard est une stack JS module-privée : un clic synthétique
  imparfait peut y laisser une entrée fuîtée, et alors TOUS les
  accélérateurs fichier (Ctrl+S/O/N) sont silencieusement bloqués
  (`isModalOpen()` true) — le symptôme exact « Ctrl+S ne fait rien »,
  sans rien de visible à l'écran. Le File>Save du menu contourne (pas
  de garde), et N×Esc dépile. Diagnostic rapide : dispatcher un
  ctrl+s synthétique et regarder si `save_graph_to_file` part dans
  l'espion. Question produit ouverte : un modal dont le close ne
  démonte pas le composant laisserait la même entrée en usage réel —
  audit des consommateurs useModalGuard à faire (S8).
- **S7-e (harness)** — le fetch-spy est installé sur `window` : TOUT
  reload de page le détruit silencieusement. Après chaque reload,
  réinstaller avant de conclure quoi que ce soit d'une absence d'IPC.

### Reste à couvrir (acte 8 candidats)

- Interp/bezier des keyframes (l'éditeur supporte linear/step/smooth/
  bezier — jamais exercé), poignées de fade clip (drag d'angle),
  marqueurs (poser/déplacer/renommer), courbes de lanes object
  (pos.x/y/z!) et modulation en lecture, end-modes hold/release,
  copy/paste multi-clips, drag library→lane (MIME custom).
- S5-a (curseur qui recule à la mort naturelle) — non reproduit ici,
  toujours ouvert.
- S5-b (freeze worker en usage réel) — non reproduit ici, toujours
  le fil chaud.

## Série S — acte 8 : multi-select réparé, S5-b instrumenté, le poison de boot (2026-12-11, machine dewi)

### S7-a RÉSOLU — le geste universel de multi-sélection

`toggleClipMulti` ensemence désormais le groupe avec l'ancre plain-cliquée
au premier shift+clic (convention DAW/explorateur/Photoshop). Tests de
régression écrits en échec d'abord (3 nouveaux, 6/6 verts), suite complète
990/990, validé live : clic parent → shift+clic Ouverture → drag de
l'Ouverture → le parent suit du même delta (+53px) sans avoir été la cible.

### S5-b — famine CPU ÉLIMINÉE expérimentalement, watchdog instrumenté

Protocole : move RoseCurve 24 objets (le profil exact de « Vague ») en
boucle dans le bridge instrumenté, stress CPU progressif. Résultats :

- 12 spinners (1/cœur) : fps 60 stable, latence 0,6ms — insensible.
- 48 spinners (4/cœur) : toujours 60fps — insensible.
- **200 spinners (~17/cœur)** : dégradation gracieuse (dip à 55fps,
  pic de latence 4ms, osc rate réduit) mais **aucun stale-kill** — la
  latence frame reste ~0,7ms, le worker n'a besoin que de 3% d'un cœur.
- Spam de 30 hot-swaps live (`update_move_graph_merged`, le scénario
  « l'owner édite pendant le jeu ») : pire swap 41ms, aucun kill.
- Le panic-per-frame n'est pas reproductible ainsi : le compilateur
  tolère obj_idx au-delà du n_objects (RoseCurve est analytique, aucune
  raison algorithmique de geler de toute façon).

**Conclusion** : sur Linux, la famine CPU pure ne reproduit PAS le freeze
même à des charges absurdement au-delà du réel (Designer+bridge+sondes).
Le kill exigeait un worker **bloqué** — verrou tenu >0,5s, stall système
(swap/pression mémoire, plausible sur la machine Windows des observations
réelles), ou chemin encore non identifié. **Instrumentation livrée** :
`PositionBuffer` horodate chaque write (coût nul, mutex partagé) et le log
stale-kill rapporte désormais le gap wall-clock exact en millisecondes —
la prochaine occurrence distinguera un vrai blocage (~500-600ms = verrou)
d'un stall machine (>>1s = pression système). Question design posée à
l'owner : le kill à 0,5s est-il la bonne politique alors que catch_unwind
protège déjà l'eval — un worker vivant-mais-lent tué est pire qu'un
zombie qui traîne (proposition : warn à 0,5s, kill bien plus tard).

### S8 — BOOT RACE : un load trop tôt empoisonne le snapshot de TOUS les clients

Séquence reproduite : page fraîche + `/stagespace/show/load` envoyé ~3s
après ouverture (dist fraîche, boot lent) → les slots s'appliquent mais
**le score se perd** — et pire : le client empoisonne le snapshot backend
avec un score VIDE (`clips: 0` constaté dans `get_show_snapshot`), que
tout client joignant ensuite récupère. Le document score de la partition
est détruit pour tout le monde par une seule page bootée trop vite.
Chemin sain vérifié : load sur page stabilisée → 7 clips stables ; boot
propre contre snapshot sain → restauration exacte (clips, laneStates,
curseur c2 restauré à rate persisté — la persistence PT4 marche).
Le mécanisme exact de la race reste à cerner (candidat : le pull initial
ou un push de l'état vide pré-load qui atterrit après l'apply) — mais la
leçon de harness « page prête AVANT le load OSC » est promue de piège de
test à **risque produit réel** : un opérateur qui déclenche le load depuis
la console au démarrage peut détruire la partition du show.

### S8 RÉSOLU — le poison de boot est mort en trois couches (2026-12-12)

Le mécanisme exact, démasqué par double-sonde (DOM + `get_show_snapshot`)
sur bridge frais : **42.5s — AVANT tout load — `snap-clips=0`** : la page
fraîche elle-même poussait une enveloppe à score vide dès le boot. La
chaîne causale : le score ne persiste PAS en localStorage (contrairement
aux slots) → tout boot part d'`emptyDoc` → les pushes d'hydratation
emportent ce vide comme vérité → poison. Et la garde `initialPullDone`
— conçue pour protéger — tuait la récupération : les pushes corrects du
load précoce étaient droppés sans jamais être rejoués.

**La réparation en trois couches** :

1. **Omission côté push** (`showSync` + `envelopeForSyncPush` dans
   `showSyncState`) : un client qui n'a jamais connu le score (ni load,
   ni pull-apply, ni édition) OMET la section de son enveloppe au lieu
   de pousser son emptyDoc de boot. Le flag `scoreKnown` bascule au
   premier transit de contenu réel.
2. **Distinction clé-absente/clé-vide côté apply** (`loadShowEnvelope`) :
   `'score' in raw` — une clé absente ne touche PAS la partition courante
   ; une clé vide explicite reste un vrai effacement. Les fichiers legacy
   sans section score sont normalisés en vide explicite par
   `loadGraphFromFile` (la vérité du fichier prime) — `emptyScoreDoc`
   exporté pour l'occasion.
3. **Mémoire collective côté backend** (`merge_snapshot_preserving_score`
   dans `set_show_snapshot`) : une enveloppe qui omet `score` ne détruit
   pas la dernière version connue — la clé présente, même vide, prime
   toujours. L'omission est une absence d'opinion, pas un effacement.

**S8-bis — l'écho transport, faux positif de la couche 1** : la première
repro après fix a montré le poison INTACT même sans aucun load. Cause :
`_setTransport` au premier poll écrit `loopStartMs/loopEndMs`
(undefined → null) — les loop points sont du contenu sauvegardé MAIS
aussi mirrorés par l'écho transport. Le transit d'écho marquait le client
sachant → poison garanti à CHAQUE boot. Correction : la subscription
distingue transit de contenu (marque + pousse) et transit de loop
(pousse seule — la resync reste utile) ; le marquage des loop points
utilisateur vit dans `setLoop` lui-même.

**Validation live des trois couches** (bridge frais, snapshot vierge,
probes 3-4/s) :

- boot sans aucun load : **zéro occurrence** de la clé score sur 30
  sondes — l'omission est étanche (avant : poison permanent)
- reload + `/stagespace/show/load` à +1.2s (fenêtre du poison original) :
  **zéro ligne `clips=0`**, la clé apparaît DIRECTEMENT avec 7 clips et
  reste stable — le cycle ignorant → omission → load → sachant → vérité
- mémoire collective : snapshot à 7 clips + reboot ignorant sans load →
  **30/30 sondes à 7 clips**, le backend n'a jamais rien perdu ; le
  client réapprend par pull (75 éléments de clips dans le DOM)

Tests : 3 vitest apply-side (clé absente/vide/peuplée), 3 vitest
`envelopeForSyncPush`, 3 vitest boot-echo (`showSyncBootEcho`), 1 rust
`merge_snapshot_preserving_score` — tous verrouillés en échec d'abord.
Gates : frontend 999/999 + tsc + lint, tauri 168+1 clippy/fmt propres.

### flood_never_drowns RÉSOLU — c'était un vrai reliquat série L (2026-12-12)

Tranché : PAS environnemental — le test échouait **aussi en CI** par
intermittence (deux runs consécutifs le 2026-12-11, même signature
13/15). La physique exacte, reconstituée :

- le buffer kernel UDP (208KB) ne tient que ~1400 petits paquets — soit
  **~1,4ms de flood loopback maximal** ; tout stall ordonnanceur au-delà
  déborde et les drops kernel sont aveugles : 15 panics × faible taux
  de perte ≈ 1,5 perdus en moyenne — exactement la signature observée
- le reader payait le **décodage OSC complet** (typetags + conversion
  des args + allocations String/Vec, plusieurs µs en debug) AVANT la
  classification noise lane — drain marginal face à l'arrivée

La réparation — **fast path de classification pré-décodage**
(`peek_addr` + `noise_drop_fast`) : scan de l'adresse seule (~50ns,
sans allocation), le bruit verdicté est droppé sans jamais être décodé.
Le drain devient syscall-bound, largement au-dessus de l'arrivée (les
senders paient encode+syscall). Précautions de sémantique : le canal
`/stagespace/*` et les bundles (`#`) tombent toujours dans le décodage
complet ; la transition d'échantillon de fenêtre n'est jamais consommée
deux fois (le fast path ne mute que les entrées throttlées) ; les
datagrammes sans terminateur retombent sur le décodage complet qui
compte l'erreur proprement.

Validation : 690/690 deux passes complètes (le flood vert sous
parallélisme cargo-test réel), 10/10 en isolation — avant : échec
constant. Levier suivant si jamais la CI flake encore : `recvmmsg`
batché (Linux, unsafe — non retenu : le gain marginal ne justifie pas
la complexité maintenant que le ratio drain/arrivée est inversé) ou
SO_RCVBUF forcé (×2 max, marginal). La leçon « test fragile selon les
machines » est retirée — c'était un vrai bug de capacité de drain.

### S5-a RÉSOLU — le curseur ne recule plus à la mort naturelle (2026-12-12)

Verrou parfait du test de régression : `pos=0` — à la mort naturelle le
curseur retombait exactement à l'ancre de départ. Mécanisme : le thread
fermait `started_at` sans mettre à jour `seek_ms` — la dérivation
canonique (`seek + elapsed × rate`, elapsed=0 une fois arrêté) retombe
sur l'ancre nue. Fix : la position de mort (`cursor_pos_ms` avant
fermeture) devient l'ancre, dans les deux chemins (mort naturelle ET
panic) — le playhead reste là où la partition s'est éteinte.

Fix collatéral de la même famille : le rebase hot-edit
(`update_score_timeline`) additionnait l'elapsed brut SANS le facteur
`clock_rate` — en chase TC varispeed (master slewé), tout hot-edit
faisait sauter le curseur en arrière. Passage à la dérivation
canonique. Test : `natural_death_freezes_cursor_at_end_not_anchor`.

### Watchdog — warn-tier en place, la policy se tranchera sur données

Le kill à 0.5 s reste la policy — aucun kill intempestif n'a jamais été
observé en vrai, le risque est conjectural. En revanche le warn-tier
(log à mi-seuil avec gap wall-clock + log de reprise après stall ≥ 6
frames) est désormais en production : c'est le signal qui aurait rendu
S5-b visible en direct. Les gaps collectés en usage réel trancheront la
question design (kill rapide vs grace longue) sur évidence, pas sur
spéculation — la question reste ouverte jusque-là.

### Gates et note série L — `flood_never_drowns_show_control` échoue sur CETTE machine

Au commit de l'acte 8 : engines clippy propre, tauri clippy propre,
backend 168/168, frontend 990/990 + tsc + lint + build. Engines
689/690 — le seul échec est `flood_never_drowns_show_control`, tranché
le lendemain : **vrai reliquat série L** (également intermittent en CI),
résolu par fast path pré-décodage — voir la section ci-dessus.

## Série S — acte 9 : drag bibliothèque validé + la découvrabilité du score (2026-12-12, machine dewi)

### Drag bibliothèque → lane — VALIDÉ de bout en bout (jamais exercé avant)

Le geste le plus intuitif du séquenceur (celui qu'un utilisateur de DAW
essaie EN PREMIER) fonctionne exactement comme espéré — validé live avec
DragEvents synthétiques réels (DataTransfer construit) :

- **move → lane objet** : dragstart pose le MIME custom
  `application/x-stagespace-clip`, drop à la position exacte (snap 50ms),
  copies liées multi-lanes rendues — « 8 clip(s) » (+1), barre
  « ∞ Orbit Ensemble » sur toutes les lanes couvertes, préfixe ∞ du
  repeatEveryMs du slot loop — tout correct
- **cue → CONDUCTOR** : même chaîne, « 9 clip(s) »
- **drop invalide guidé, pas silencieux** : move sur CONDUCTOR → toast
  explicite « Moves drop onto object lanes » — la doctrine est tenue
  sur le papier ET en pratique

Leçon harness : le MIME custom passe par un vrai `new DataTransfer()`
en Chromium — la synthèse dragstart/dragover/drop avec bubbles suffit,
React dispatche normalement.

### Marqueurs — mécanique validée, M1 posé live

M pose au curseur (snap), navigation `,`/`. correcte par construction
(no-op quand un seul marqueur — rien où aller). Couche clavier riche
style DAW : M/I/O/L, Home/End, nudge ←/→ (shift ×10), S split,
copy/paste multi-clips.

### FINDING P1 doctrine — la surface Score était INVISIBLE au `?` : RÉSOLU

Le ShortcutsModal documentait live/pads/graph/mouse — mais **zéro
mention du score** : toute la couche clavier et les gestes drag/multi-
select/fades étaient indétectables sans lire le code. Exactement le
cas « moins intuitif → doit être guidé » de la doctrine. Réparation :
section « Score timeline » complète (9 verbes clavier + 5 gestes),
validée visuellement — les chips kbd M/L/I/O/S rendent la couche
visible. Tests verrouillés en échec d'abord, 1001/1001 verts.

## Série S — acte 9 (suite) : courbes de lanes objet — VALIDÉES en lecture (2026-12-12, machine dewi)

### pos.x authored-trajectory — exacte à 0.03 près, jamais exercée avant

Première validation live de la puissance créative centrale du score :
une courbe pos.x peinte sur la lane obj-2 ((0,0) → (4.7s, +5.24) →
(8.8s, 0)) pilote l'objet en lecture — mesures corrélées timecode/
manual_positions dans la page : 7 échantillons exacts à ±0.03 sur les
deux segments (montée ET descente). La chaîne complète est saine :
peinture pointerdown → store → resolveScoreClips (conversion
track_id→obj_index correcte) → score_timeline_load → scheduler Rust →
sample_curve au tick → set_manual_position → merge → émission.

### Leçon harness majeure — l'« anomalie » était la mesure, pas le produit

Deux sondes aveugles ont d'abord montré une décroissance exponentielle
sans montée — reproduction nette, inquiétante. La vérité : le curseur
n'était pas revenu à zéro dans la chaîne stop→rewind→play cliquée à
l'aveugle — la lecture repartait au MILIEU du segment descendant (la
pente mesurée −1.28/s était exactement celle de la courbe, preuve
rétrospective que tout marchait déjà). La position initiale x≈3 était
le leftover du clip Orbit précédent (hold de fin de clip), relaxé par
le lissage cinématique. Doctrine harness : **toute mesure de lecture
score exige une sonde corrélée curseur/positions dans la page** — les
clics de transport aveugles enchaînés par setTimeout ne sont pas une
base expérimentale.

### Découvrabilité des courbes — correcte sur le papier

Tooltip de lane objet : « clips + depth/channel curves (click = edit
curves) » — le guidage existe. Le catalogue complet des 11 params
(pos.x/y/z, depth, gain, spread, distance, presence, yaw, aperture,
lfe) est visible au clic de lane, l'éditeur porte le hint « click to
place a keyframe ». Piège de peinture confirmé : les keyframes se
posent au pointerdown (PAS au click) — un utilisateur qui clique
pose, un utilisateur qui « clique-drag » peut marqueter sans le
vouloir ; acceptable pour un séquenceur mais à surveiller en test
utilisateur.

## Série S — acte 9 (fin) : copy/paste multi-clips validé + bilan (2026-12-12, machine dewi)

### Copy/paste multi-clips — offsets relatifs exacts

Sélection shift+clic de deux clips disjoints (cue@6200 + slot@7850,
le shift+clic a pris la copie Orbit superposée — peu importe, la
mécanique est la même), ctrl+c puis ctrl+v au curseur 0 : les deux
clips atterrissent avec l'offset relatif EXACT (cue→0, slot→1650 =
7850−6200), +2 clips au document. La sémantique documentée (« le
premier clip copié atterrit au curseur, les autres gardent leur
offset ») est respectée au milliseconde.

### End-mode hold — validé implicitement dans le test pos.x

Après la fin de la courbe (8.8s), la manual_position écrite persiste
à la valeur finale (x=0 observé stable au-delà) — le hold documenté
fonctionne. La variante release reste à exercer explicitement.

### Bilan acte 9 — la surface Score passe la doctrine

| geste | verdict |
|-------|---------|
| drag bibliothèque→lane | VALIDÉ e2e + guidance des drops invalides |
| marqueurs (M, navigation) | mécanique VALIDÉE |
| découvrabilité clavier/gestes | P1 RÉSOLU — section Score timeline au `?` |
| courbes lanes objet (pos.x) | VALIDÉES en lecture à ±0.03 |
| end-mode hold | validé implicitement (release à exercer) |
| copy/paste multi-clips | VALIDÉ — offsets exacts |

Leçons harness de l'acte : (1) DragEvents synthétiques avec vrai
DataTransfer passent en Chromium ; (2) les keyframes se posent au
pointerdown, pas au click ; (3) toute mesure de lecture score exige
la sonde corrélée curseur/positions dans la page — les clics de
transport aveugles ne sont pas une base expérimentale ; (4) le match
préfixe `[title^="Lane T2"]` prend T20 avant T2 — ciblage exact exigé.

## Acte 10 — audit EXPECTATION-FIRST : ce qu'un utilisateur attend vs ce qui existe (2026-12-12)

Méthode corrigée : les attentes standard DAW listées AVANT toute lecture
de code, chaque test prouvé par SCREENSHOT (pas de sonde DOM — deux faux
positifs de harness démasqués ainsi). C'est le complément nécessaire du
roadtrip mécanique, qui validait l'implémentation et non l'attente.

### Tableau final — attentes vs réalité, prouvé visuellement

| # | attente DAW | verdict | preuve |
|---|-------------|---------|--------|
| 1 | double-clic lane vide → crée clip | ABSENT | rien ne se crée ; alt guidée : clic-droit lane → insert menu |
| 2 | clic règle → seek | FONCTIONNE | timecode 12.85 + ligne curseur après clic à x=900 |
| 3 | Espace → transport score | FONCTIONNE | STOP affiché, SCORE ▶, 3 live, tc qui avance |
| 4 | Ctrl+Z → undo édition score | ABSENT P1 | delete clip puis ctrl+Z : 10 clips inchangé — undo réservé au graphe (pile locale courbes seule) |
| 5 | marquee sélection timeline | ABSENT | aucun rect au drag (existe dans CurveEditor seulement — confirmé code) |
| 6 | ctrl+molette → zoom | ABSENT | boutons −/+ seulement (zéro handler wheel — confirmé code) |
| 7 | clic-droit clip → menu | FONCTIONNE — riche | Make unique ×2 / Explode cue → clips / Duplicate / Delete / Freeze coverage |
| 8 | double-clic clip → éditer | neutre | panneau d'édition permanent — pas besoin de double-clic |

### FAUX POSITIFS de harness démasqués par les screenshots (leçon majeure)

1. « clic-droit clip ne fait rien » — FAUX : le menu existait, rendu en
   portal avec role=menuitem ; ma sonde cherchait des classes CSS.
   Leçon : interroger l'arbre d'accessibilité (role=menuitem), pas les
   heuristiques de classe.
2. « Espace ne démarre pas le score » — FAUX : playScore est async
   (resolve + 4 IPC) — le démarrage dépassait ma fenêtre de 1,2s.
   Micro-finding réel résiduel : le délai de démarrage peut tromper
   l'utilisateur qui rappuie (double-toggle). Leçon : toute mesure de
   transport exige une fenêtre généreuse ou la preuve visuelle directe.

### Les vrais trous doctrine restants

- **P1 — pas d'undo pour les éditions de clips** : le réflexe universel
  Ctrl+Z ne protège ni delete ni move ni paste dans la timeline. Pile
  d'undo absente du store score (vérifié code) — seules les courbes
  ont une pile locale. C'est le trou expectation-driven le plus grave
  trouvé à ce jour : la conséquence d'une erreur de manipulation en
  show est irréversible.
- **P2 — marquee timeline absent** : la sélection rectangulaire est
  attendue dans tout séquenceur ; seul le shift+clic existe.
- **P3 — double-clic créateur absent** (atténué par le clic-droit lane
  guidé) et **zoom ctrl+molette absent** (boutons seulement).

## Acte 11 — recon undo transversale + UX-001 RÉSOLU (2026-12-12)

### Recon — le périmètre undo existant

Le graphe a une pile snapshot `{nodes, edges}` (reset au switch de
slot) ; cue list/poses/patch/score n'ont RIEN. Découverte clé : ctrl+Z
est explicitement bloqué dans la surface score — le code documente la
séparation des domaines (« mauvais domaine : bloqué »). L'architecture
visée est donc des undo PAR domaine — celui du score manquait à
l'appel. Space dans la surface score pilote bien SON transport
(intentionnel, documenté dans le code) — le faux positif de l'acte 10
était pur harness.

### UX-001 résolu — pile undo du score, preuve visuelle

Design : interception unique du `set` zustand — aucune des ~25 actions
mutatrices n'est touchée. Capture des champs-document AVANT mutation,
coalescence par SIGNATURE DE CLÉS + fenêtre 150ms depuis la dernière
mutation (un drag = un pas ; deux ops distinctes gardent leurs pas).
Leçon design : la coalescence par temps seul fusionne addClip après
clearScore, et mesurer depuis la dernière capture plante des pas
parasites en milieu de drag. Pile bornée à 100, redo invalidé au
nouvel edit, runtime (playing/cursor) jamais capturé. Le hot-swap en
lecture suit gratuitement (la restauration passe par les mêmes clés).

Preuve visuelle live : delete du clip cue (9 clips) → ctrl+Z →
« 10 clip(s) » et la barre restaurée à 00:00 → ctrl+Y → re-disparition
(redo symétrique). 9 tests verrouillés en échec d'abord, 1010/1010.
Modal `?` synchronisé (Ctrl+Z/Y documenté section Score).

---

## Acte 12 — expectation-first Score, batch 2 (drag preview, ripple, follow, undo live)

Doctrine : attentes vierges de UX-AUDIT.md, preuves visuelles obligatoires,
vérif code après seulement. Session live bridge dist fraîche.

### Verdicts rendus (preuves screenshot)

- **Drag live preview ✅** — le clip suit le pointeur PENDANT le drag
  (preuve : start=4.0s affiché avant pointerup), snap 50ms exact, ligne
  d'insertion verticale orange visible dans les lanes. Harness lesson :
  les pointermove synthétiques doivent être dispatchés sur l'ÉLÉMENT DE
  CAPTURE (celui du pointerdown) — pas via elementFromPoint, la pointer
  capture ne retarget pas en synthétique.
- **Ripple edit ✅** — toggle + drag du cue de 0→2s : les 4 clips orbit
  décalés de exactement +120px (= delta net 2.0s au pixel près).
  Implémentation move+remove présentes (vérif code après).
- **Follow-scroll ✅** — automatique par défaut (persisté localStorage),
  page-flip ré-ancre à 20% : la vue a suivi le curseur 00:32→00:50 en
  lecture. Toggle transport existant.
- **Undo live validations croisées** — drag ripplé annulé en UN pas
  (coalescence parfaite en conditions réelles) ; freeze-coverage annulé
  au rythme humain. Piège découvert : les sondes machine <150ms fusionnent
  dans la fenêtre de coalescence — rythme humain requis pour les tests
  undo séquentiels.

### Nouveaux trous

- **UX-007 P3** — ctrl+D inerte : duplication seulement par boutons.
  Réflexe DAW standard brisé, alternative visible.
- **UX-008 P3** — glue/merge absent, zéro verbe dans tout le score.

### Piège de surface découvert

Le bouton « ⇄ follow/frozen » de la toolbar est le COVERAGE du clip
sélectionné, pas le follow-scroll — collision de vocabulaire « follow »
dans la même surface. À noter pour une clarification future (P3 latent —
non versé au registre, à confirmer par usage réel).

---

## Acte 12b — expectation-first Atelier batch 1 (éditeur nodal)

### Verdicts rendus (preuves visuelles)

- **Pan drag-fond ✅** — vue dérivée visuellement pendant le drag
- **Zoom au pointeur ✅** — scale 1.498→2.0 en 3 ticks, translate compensé
  (signature du zoom-centré-souris), minZoom 0.15 gros graphes
- **Ctrl+K QuickAdd ✅** — modal « Add node » avec descriptions par node,
  navigation ↑↓/Enter/Esc documentée en pied, insertion validée live
- **Issues live ✅ (découverte bonus)** — l'ajout d'un node non connecté
  allume immédiatement « 1 warning » — diagnostic graphe en continu
- **Undo graphe ❌ P1 — UX-010** — double cassure prouvée en events
  clavier NATIFS CDP (pas du synthétique) :
  1. ctrl+z après le 1er ajout de node : **inerte** — le load show reset
     l'historique sans baseline, la garde `idx<=0` avale le 1er undo
  2. ctrl+z après le 2e ajout : **enlève les deux nodes d'un coup** —
     restauration `hist[idx-1]` décalée d'un cran (push capture l'avant)
  Le cheatsheet documente « Ctrl+Z Undo graph edit » — promesse brisée.
  Chemin du trou : persistenceSlice reset sans baseline vs moveSlotsCrud
  qui la pose (incohérence des chemins) + sémantique d'index décalée.

### Leçons harness majeures (consignées doctrine)

- **Events clavier : window ≠ document ≠ body** — les listeners sont
  attachés à des cibles différentes (useGraphClipboard=document,
  useLiveShortcuts=window, ScoreView=window capture) ; un event dispatché
  sur window n'atteint JAMAIS document. Dispatch sur body avec bubbles
  pour couvrir les deux mondes.
- **Contamination modal** — un modal resté ouvert (cheatsheet non fermé
  par un clic synthétique raté) inactive TOUS les raccourcis live :
  toute série de tests clavier exige la preuve visuelle de l'absence de
  modal AVANT le verdict.
- **Input CDP natif disponible** — browser_tab `key`/`left_click` envoie
  du vrai input trusted : tranche les cas où le synthétique JS est
  suspect (ReactFlow keypress tracking, etc.).
- Le ctrl+z validé dans la surface Score passait par le handler CAPTURE
  de ScoreView — indépendant de useLiveShortcuts : un succès dans une
  surface ne prouve rien pour les autres.

---

## Acte 13 — « stop all écrase le score » : reproduction, mécanisme, réparation A+C (2026-12-15)

### Le bug utilisateur

Report : « le score était arrêté en lecture, un slot continuait de play dans
le jeu, j'ai appuyé sur stop all et quand je suis retourné dans la vue score,
la timeline était vide — les lanes créés par la rec précédente avaient
disparu ». Non reproductible par l'utilisateur — flaky par nature.

### La chaîne causale (prouvée live à deux onglets, snapshot inspecté par curl)

Le stop-all n'efface rien — **il est le détonateur, pas la charge** :

1. Un **second client** (onglet/fenêtre/remote) boote, tire le snapshot —
   il devient « score-known » avec la partition X.
2. Le playback démarre — les pulls de B sont bloqués par la garde live,
   retry armé toutes les 5 s.
3. A enregistre une prise → clip matérialisé → push → snapshot = X+1.
   **B reste stale** tant que la musique joue.
4. B mute une lane (ou toute mutation — y compris PASSIVES : positions
   propagées par poll/broadcast comptaient comme des édits locales) →
   B pousse son enveloppe stale → last-writer-wins aveugle →
   **snapshot empoisonné, retombé à X** (mesuré live : 24 → 23 clips).
5. A reçoit `show-state-changed` → pull bloqué (playback) → pendingPull.
6. **STOP ALL** → la garde s'ouvre → le pull de A détone →
   `setScoreDoc(X)` remplace le document vivant — la prise s'évapore
   (mesuré : « 23 clip(s) » dans la vue score de A au lieu de 24).
   Permanent : le snapshot lui-même est corrompu, rien ne repousse.

La flakiness s'explique : le poison exige une mutation de B **pendant** le
playback — sinon B converge au pull post-stop avant d'avoir poussé.

### La réparation arbitrée (A+C) — test-first, validée live

**A — read-before-write** (`showSync.pushNow`) : avant de pousser, le client
relit le snapshot ; si la section score remote diffère de sa baseline
(`lastSyncedScore`, canonique), un pair a écrit depuis — **il est stale :
il omet la section score** (le merge backend conserve l'autoritaire) et
arme un pull. La baseline avance à chaque push/pull convergent.

**C — trigger hygiène** (`runPassiveWrite`) : les écritures-miroirs
(broadcast `live:state` de la détachée, relectures storage, positions
remontées par le poll) ne comptent plus comme des éditions locales — le
simple fait d'être connecté ne peut plus armer un push. La mutation passive
voyage dans la prochaine enveloppe poussée pour une vraie édition — rien
n'est perdu.

**Preuve live du fix** — même séquence exacte : au STOP ALL, A conserve
tout (« 24 clip(s) ») et B converge proprement. 5 vitest nouveaux
(`showSyncStaleGuard`) — staleness/omission/pull/convergence/cas limites.

**Sémantique exacte de l'omission** (mesurée au second roadtrip, captures à
l'appui — correction de la première lecture) : un client **convergé** qui
édite voit sa mutation voyager normalement. Mais un client **stale** qui
édite la section score voit son édit **omis du push puis écrasé à la
convergence** — perdu, pas différé. C'est le bon trade-off (mieux vaut perdre
un mute qu'une prise irremplaçable), mais il faut le dire exactement : le
client stale est en lecture seule de facto sur la section score tant que la
garde playback le tient. Amélioration UX à considérer : signaler « vous
éditez une copie stale » plutôt que laisser l'opérateur croire que son geste
a compté. La première validation avait montré le mute « voyager » parce
qu'un freeze-gap moteur avait rouvert la garde et convergé B avant son
push — les freezes du watchdog ne tuent pas que des moves, ils reshufflent
la convergence (et participent de la flakiness du bug d'origine).

### Dette reconnue — hors scope, documentée

Le même poison existe en théorie pour les AUTRES sections (slots/cues/
graphes) : un client stale qui édite peut écraser le travail plus récent
d'un pair sur ces sections aussi. La généralisation du read-before-write à
l'enveloppe complète est une conversation design à part entière (le pull-
first-y perd l'édit local — conflit fusionnable seulement). La section
score était la plus exposée (irremplaçable + non persistée en localStorage).

Corner case connu, accepté : un **load de fichier explicite** (Ctrl+O) pendant
qu'un pair a des écritures non synchronisées en vol (playback long + mutation
+ load, les trois ensemble) voit sa section score omise par le même garde —
la convergence qui suit écrase le document fraîchement chargé. Rarissime en
pratique (hors playback les pulls convergent en quelques secondes — la
staleness exige des pulls bloqués) et sans résolution évidemment : les deux
vérités sont légitimes, seule une fusion CRDT les réconcilierait. Si le cas
mord un jour, un flag « force-include-score once » armé par le chemin de load
explicite est la couture naturelle.



## Acte 14 — expectation-first de la prise write-through : les promesses tiennent, la visibilité en cours de prise est le trou P1 (2026-12-16)

Premier roadtrip de l'enregistrement write-through (tranches 1+2 livrées la
veille : capture directe dans la partition, unisson, adoption, transaction
undo, macros/modulation/params-gestes). Méthode expectation-first : chaque
attente de la « page de manuel » rédigée en design est éprouvée en live sur
le bridge, captures à l'appui (`.scratch/acte14-*.png`). Session croisée avec
les 9 commits amont Score/UI intégrés le matin même.

### Verdicts en une phrase chacun

- **E1 — la prise se forme-t-elle visiblement pendant le jeu ? PARTIEL —
  c'est le trou P1.** Pendant la prise, la frappe écrit bien un repère dans
  les lanes — mais c'est un *chip ponctuel* figé à l'instant du geste, pas
  une région qui grandit avec le curseur. Dès que la vue suit le curseur
  (follow) et dépasse le chip, les lanes redeviennent vides :
  indistinguable d'une prise qui ne prend pas. Tout apparaît d'un coup au
  punch-out (capture `acte14-e1-prise-lanes-vides.png` vs
  `acte14-e1-apres-punchout.png`, et preuve par comparaison à scroll
  identique en session manuelle : avant punch-out lanes vides, après
  punch-out barres pleines — même fenêtre 00:16–00:34).
  **Mécanisme exact trouvé dans le code** : le clip ouvert a
  `durationMs == null` jusqu'à la fermeture — le rendu le classe donc
  « événement ponctuel » (`ScoreTimeline.tsx` — `instants = laneClips.filter
  (c => c.durationMs == null)`) et ne lui donne jamais de corps. Ironie
  heureuse : c'est le langage visuel des ponctuels (commit amont de la
  nuit) qui donne aux frappes leur visibilité partielle — les deux
  chantiers se sont rencontrés sans le savoir. La tranche visualisation
  documentée au design doc est confirmée prioritaire : durée vivante
  `curseur − début` pour les clips ouverts.
- **E2 — réécoute fidèle : VALIDÉ.** Réécoute après navigation par
  événements : pas de doublon (« 1 live », jamais 2), continuité seamless,
  le clip refeu exactement à sa frontière. Le punch-out Jeu (`stop-live`)
  tient sa promesse : la musique continue après la clôture — et la physique
  documentée est visible : le transport, rolling désarmé, meurt de sa fin
  naturelle là où la prise s'est écrite, « prêt pour le punch suivant ».
- **E3 — Ctrl+Z unique jette la prise entière : VALIDÉ deux fois**, dont
  une dans le script de capture lui-même (compteur « 2 clip(s) » restauré
  après undo de la mini-prise de capture).
- **E4 — unisson en overdub : VALIDÉ en live.** Protocole : curseur navigué
  pile sur la frontière du clip (01:11.59), punch-in + frappe quasi
  simultanées — la frappe tombe dans la fenêtre ±200 ms — le document
  reste à « 1 clip(s) ». L'action est journalisée au compteur (le renfort
  est un geste entendu) mais n'écrit aucun doublon. La règle invisible
  fonctionne comme conçue.
- **E5 — automation visible et éditable : VALIDÉ.** Sweep spatial en deux
  commits clavier (1.0 → 0.5 → 1.8) pendant une prise : la courbe
  « SPATIALFX spatial • » apparaît au dopesheet, sélectionnable — l'éditeur
  grand format montre le plateau à 0.5 tenu entre les deux commits
  (l'ancre de tenue visible à l'écran : pas de dérive fantôme pendant le
  silence du geste), le saut à 1.8, les keyframes déplaçables
  (capture `acte14-e5-courbe-spatial.png`).
- **E6 — overdub additif : VALIDÉ.** Montee frappé par-dessus la réécoute
  du clip Orbit : « 2 clip(s) » au compteur, les deux couches coexistent
  (capture `acte14-e6-clips-lanes.png`). Bonus de physique découvert au
  passage : la durée de la partition **s'auto-étend** (120 s → 139 s) quand
  la prise dépasse la fin nominale — le document grandit avec le geste.
- **E7 — aveuglement des pads : CONFIRMÉ, et c'est pire que documenté.**
  Le pad redevient sombre **environ deux secondes après la frappe, pendant
  la prise elle-même** — l'adoption supplante l'instance manuelle quasi
  immédiatement (dès le premier hot-swap du clip écrit). L'utilisateur voit
  son pad s'éteindre alors que la musique continue : « mon geste a-t-il
  pris ? » est la question que la surface pose sans réponse. L'état « joué
  par le score » des pads est confirmé comme l'intégration manquante la
  plus importante côté Jeu.
- **E8 — cas limites.** Punch sans transport : le punch-in roule depuis le
  curseur, c'est le design magnétophone — validé dès la première prise.
  Punch-out en cours de geste : couvert par l'ancre de tenue (tests
  unitaires). Observation de session : un freeze watchdog du worker
  (« engine worker froze ») est survenu pendant la capture scriptée —
  machine chargée (bridge + deux browsers, CPU 211 % mesuré à un moment) —
  environnemental, mais à garder en tête : les freezes reshufflent la
  convergence (acte 13) et peuvent parasiter n'importe quelle mesure live.

### Découvertes de session au-delà de la checklist

1. **Les sémantiques de punch-out sont contextuelles — cohérent par design,
   mais apprenable ?** Jeu = stop-live (la musique continue, jamais on
   n'arrête la musique pour arrêter d'enregistrer) ; Score = magnétophone
   (⏹ clôt la prise ET arrête le transport — la musique meurt avec si tout
   venait du score). Un utilisateur qui apprend les deux surfaces les
   apprendra comme deux machines — la question reste ouverte de savoir si
   la différence se devine ou se documente.
2. **La vue ne suit pas les seeks à l'arrêt.** Navigation par événements ou
   stop → le curseur saute, la fenêtre reste où elle était — « j'ai appuyé
   et rien ne s'est passé » alors que le curseur est parti ailleurs. Le
   follow ne s'applique qu'en lecture. Friction d'autant plus visible que
   la navigation par événements (excellente, utilisée intensivement dans
   cette session) invite à sauter de repère en repère.
3. **La navigation par événements est asynchrone** — le clic est appliqué
   avec une latence sensible (le curseur ne bouge pas dans la même frame) —
   deux clics rapides se basent sur le même état et le second ne fait rien.
   Bénin mais surprenant au premier usage.
4. **Le cycle de vie des instances après unisson mérite une relecture.**
   Séquence observée : frappe à l'unisson en overdub → la musique continue
   → au bout du clip existant, silence complet. L'instance manuelle du
   renfort semble absorbée par l'adoption forward quand le hot-swap réévalue
   — « the console is the override » mais l'override est transient. Cohérent
   avec la doctrine, à documenter précisément dans le design.
5. **Le stop remonte à zéro, la pause fige** — distinction amont validée
   live (curseur 02:14.91 → ■ → 00:00.00).

### Captures produites

`.scratch/acte14-e5-courbe-spatial.png` — l'éditeur de courbe ouvert sur le
sweep spatial enregistré (ancre de tenue visible).
`.scratch/acte14-e6-clips-lanes.png` — les deux clips overdub dans les lanes.
`.scratch/acte14-e1-jeu-rec.png` — la surface Jeu en cours de prise
(compteur rouge, temps, compteur d'actions).
`.scratch/acte14-e1-prise-lanes-vides.png` — la surface Score pendant la
prise : chips ponctuels des frappes, pas de région grandissante.
`.scratch/acte14-e1-apres-punchout.png` — la même vue après clôture : le
clip plein apparaît d'un coup (+ toast de freeze watchdog, bruit de machine).

### Ce que l'acte change

La tranche visualisation (clips ouverts à durée vivante) passe de « limite
connue » à **P1 mesuré** : c'est la seule promesse de la page de manuel qui
n'est pas tenue, et elle conditionne la confiance dans tout le reste — un
enregistrement qu'on ne voit pas prendre est un enregistrement qu'on
vérifie par défiance. Le pad « joué par le score » suit en seconde priorité
(E7). Tout le reste de la page — fidélité, unisson, additif, undo unique —
est vérifié vrai.

### Épilogue — le P1 est résolu (2026-12-16, même jour)

Le trou E1 est fermé dans la foulée de l'acte — tranche visualisation des
clips ouverts, exactement selon le mécanisme diagnostiqué :

- **Durée vivante en dérivation de rendu** — jamais d'écriture store à
  60 fps (ce qui aurait spammer les hot-swaps) : `ScoreTimeline` dérive
  `displayCursor − clip.startMs` pour les clips dont l'id est dans
  `writeThroughOpenClipIds()`, avec un plancher de 200 ms pour que le corps
  naisse visible au moment même de la frappe. Le store ne sait rien — à la
  clôture, `resizeClip` écrit la durée réelle, qui coïncide avec la durée
  vivante du dernier frame : transition seamless.
- **Langage visuel de l'ouvert** — corps solide grandissant (plus classé
  ponctuel), bord droit discontinu rouge animé « en cours », pas de
  poignée de resize ni de queue de fade : un clip ouvert n'a pas encore de
  fin. `pointer-events: none` — impossible de draguer un clip qui n'est
  pas encore né.
- **Tests** : 8 nouveaux (`openClipLiveRendering.test.tsx`) — rouges avant
  implémentation, verts après ; la garde existante du langage ponctuel
  (`ScoreClipBlock.test.tsx`) intacte.
- **Validation live** (bridge + browser, document `show-score-test.hfg`) :
  prise armée, frappe Orbit — les corps violets dans les lanes T1-T6
  **s'arrêtent pile à la ligne de curseur mouvante**, net, sans queue de
  fade — la fin du clip *est* le curseur. Après punch-out : fin figée à
  04:30, queue de fade restaurée, toast « Take written — 1 action(s) ».
  Ctrl+Z unique : la prise entière de 3,5 minutes disparaît (compteur
  « 5 clip(s) » → « 4 clip(s) », auto-extension de la durée annulée avec —
  274 s → 139 s).

La promesse « la timeline montre la prise qui se forme » est maintenant
tenue. Reste en tête de file : E7 — le pad « joué par le score » (le pad
s'éteint ~2 s après la frappe alors que la musique continue).

## Acte 20 — sync section-aware : la fin de la staleness de spectacle (tranche B)

La dette design prioritaire de l'acte 13 est soldée structurellement.
Rappel du poison : le pull étant bloqué pendant tout le jeu, tout client
joignant après le début de la musique était stale de facto — et tout push
stale régressait TOUTES les sections non-score du snapshot (le
read-before-write ne protégeait que le score). En spectacle, le jeu dure
des heures : la staleness était la norme, pas l'exception.

**L'arrêté (design complet : `docs/design/sync-section-aware.md`)** — la
disruption à l'apply n'est pas uniforme, donc la garde ne l'est plus :
le pull devient section-aware. En cours de jeu, les sections live-safe
(cues, slots+setlist, editor, score, poses) convergent immédiatement —
les captures de cues et les prises write-through, le contenu authored
irremplaçable, ne sont plus otages du silence. Les sections non éprouvées
en jeu (macros, graphes, spatialFx, oscMappings, referenceVenue) et les
genuinement disruptives (tracks, osc — rebind de sockets) sont différées
au retour du silence : comportement d'avant-tranche, aucune régression,
convergence garantie par transition + retry filet.

Mécaniques clés livrées :

- **Diff canonique par section** (`syncSections.ts`) — les re-pulls ne
  rejouent que ce qui a changé ; les sections inchangées ne re-compilent
  rien (plus de push de graphes inutiles à la convergence).
- **Omission des sections différées dans les pushes** — une copie locale
  différée est stale par construction : elle ne repart pas écraser la
  version du pair (même doctrine que l'omission score de l'acte 13).
- **Merge backend généralisé** — point mécanique découvert à
  l'implémentation : la préservation n'était score-only, donc omettre une
  section la faisait DISPARAÎTRE du snapshot pour tout le monde. Toute
  clé top-level omise est désormais préservée (clé présente, même vide =
  effacement délibéré, jamais préservée).
- **Score appliqué en vue seule en jeu** — jamais `stopScore` : le backend
  est déjà convergent (le client éditeur hot-swap à l'édition) ; l'apply
  distant n'est qu'un document pour la vue et la lecture future.
- **Pas de disruption opérateur en jeu** — `currentCueIndex` intouché
  (la cue armée est l'état d'exécution local), pas de projection éditeur
  imposée par le focus d'un pair, positions manuelles jamais écrites.

Verrous : 10 tests unitaires du module pur (`syncSections.test.ts`) + 7
tests d'intégration (`showSyncSectionApply.test.ts` — convergence en jeu,
différail, omission, résorption au silence, non-réapplication) + verrou
backend du merge générique. Suite complète 1558/1558, zéro régression
sur les garde-fous acte 13.

**Validation live deux-clients** (bridge + deux navigateurs, nouveau code
des deux côtés) : capture `PEER3` poussée en plein jeu — convergée sur
les clients avec moves actifs ininterrompus ; config OSC correctement
différée pendant le jeu puis résorbée au silence ; snapshot stable 10+
secondes au stop — **le poison du stop est éliminé**. La reproduction
initiale de l'écrasement s'expliquait par un onglet tournant le JS
d'avant-tranche (client legacy, poisonous par construction — non
représentatif d'un déploiement homogène).

Suites possibles, indépendantes : promotions tranche 2 (macros, graphes,
spatialFx — une ligne dans `LIVE_SAFE_SECTIONS` + validation chacune) ;
tracks candidat avec validation dédiée (auto-gating backend déjà en
place) ; corner case load-pendant-sync (flag force-include, option C de
l'arbitrage) ; signal UX « vous éditez une copie stale ».

## Acte 20-bis — frictions transport résorbées : la vue suit les seeks, la nav enchaîne

Les deux frictions résiduelles mesurées en acte 14 sont traitées dans
la foulée de la tranche B :

1. **La vue suit les seeks à l'arrêt.** Avant : navigation par
   événements ou ⏭/⏮ à l'arrêt → le curseur sautait, la fenêtre restait
   où elle était — « j'ai appuyé et rien ne s'est passé ». Désormais
   tout changement de curseur à l'arrêt (une navigation EXPLICITE par
   construction — seek ruler, saut d'événement, stop→zéro, chase TC)
   ré-ancre la fenêtre si le curseur sort du champ, même logique de
   page-flip qu'en lecture. Le toggle follow garde sa sémantique
   exacte — scopée « suivi du playhead en lecture » — la navigation
   explicite n'est jamais combattue, et le scroll manuel non plus
   (l'effet ne se déclenche que sur changement de curseur). Décision
   extraite en fonction pure `followScrollTarget` (scoreUtils) —
   l'effet timeline n'est plus qu'un câblage.
2. **La navigation par événements enchaîne immédiatement.** Avant :
   le curseur n'était posé qu'au retour du roundtrip IPC — deux clics
   rapides lisaient le même curseur stale et le second ne faisait rien.
   Désormais `seekScore` est optimiste : cursorMs (et les ancres
   d'estimation en lecture) sont posés dans la frame du geste, la
   confirmation d'event transport arrive à quelques ms près identique,
   revert exact si l'IPC échoue vraiment. Bénéfice collatéral : le
   curseur affiché réagit dans la frame au lieu d'un roundtrip plus
   tard, en lecture comme à l'arrêt.

Verrous : 7 tests (`scoreFollowSeek.test.ts`) — page-flip en lecture
inchangé, suivi à l'arrêt indépendant du toggle, non-combat du curseur
dans le champ, ré-ancrage à 20%, chaînage avant ET arrière de sauts
rapides. Suite complète 1565/1565.

**Validation live** (bridge + browser, full-feature-show) : ⏭ à l'arrêt
— curseur à 01:30 et la fenêtre montre la fin de partition ; ⏮ — retour
à zéro, la fenêtre revient ; trois clics next-event DANS LE MÊME TICK
depuis zéro → 00:06.00 (traversée de plusieurs bornes — impossible sans
chaînage) ; pas à pas 6→12→18→20→22 propre.

### Épilogue 2 — la relecture du cycle de vie révèle une course mourante (même jour)

Le point 4 de la liste (le cycle de vie après unisson « mérite une
relecture ») était formulé comme de la documentation. La relecture a
révélé un **bug latent** dans la mécanique d'adoption : l'instance clip
reverse-adoptée reste dans `list_active_moves` pendant tout son fade
(0.4s) — et la réconciliation forward, qui ne discriminait pas les voix
mourantes, pouvait « adopter » le tir manuel qui venait de supplanter
l'instance : **l'override console mort-né** dès que le poll tombait
dans la fenêtre. La survie observée en validation E7 était un artefact
du temps d'activation, pas une garantie.

Réparé : les victimes d'adoption reverse et les voix clip stoppées
opérateur sont marquées (`markFading` — le mécanisme né pour les
orphelins), la direction forward ignore les voix mourantes — une voix
en fade-out n'a pas d'autorité. Verrous tests + validation live :
frappe pendant clip → le mv survit à +150ms/+400ms/+1s/+3s ; wrap sans
re-fire → pas de sur-kill ; instance clip fraîche → adoption légitime
intacte. Le cycle de vie complet est documenté dans le design
(`score-sequencer.md` §Cycle de vie des instances) — transience de
l'override incluse, qui elle EST la doctrine.

## Acte 21 — le trou d'hydratation colmaté : keep-alive réel et la quirk Winsock (2026-12-18)

L'investigation partait du « Global graph push failed — TypeError:
Failed to fetch » observé en validation E7 : des IPCs mouraient en vol
pendant l'hydratation d'un show — en remote multi-opérateur, un show
chargé à distance pouvait être silencieusement incomplet.

**Mesure avant fix** : ~0.5-1% d'IPCs perdus en rafale légère depuis
le navigateur (1/200), jusqu'à 21% sous concurrence forte (python,
parallèle 20). Zéro échec en séquentiel — la panne est une creature
de la concurrence.

**La mécanique avait DEUX couches, dépilées en séquence** :

1. *One-shot sans le dire* — le serveur traitait une requête par
   connexion puis fermait, sans header `Connection: close`. HTTP/1.1
   signifie keep-alive par défaut : le navigateur remettait la socket
   morte dans son pool et y réécrivait le prochain IPC — RST en pleine
   écriture, pas de retry POST.
2. *La cause racine plus profonde* — Winsock PROPAGE le mode
   non-bloquant du listener aux sockets acceptés (contrairement à
   Unix). Le listener est non-bloquant (poll shutdown) → les sockets
   acceptés aussi → un read tombant entre deux segments d'une requête
   retournait WouldBlock, le parse avortait, la connexion mourait —
   même sans aucune réutilisation. En loopback la requête complète est
   souvent déjà bufférée au premier read, d'où la flakiness : ça ne
   mordait que sous charge.

**Le fix** : keep-alive RÉEL — boucle de requêtes par connexion, reset
`set_nonblocking(false)` à l'accept, `Connection: close` honoré dans
les deux sens, idle timeout 120s pour les threads. Le churn de
connexions disparaît structurellement — les deux classes de panne avec.

**Verrous** : requêtes séquentielles sur une connexion (le contrat),
requête segmentée octet par octet servie (la cause racine), 7 tests
bridge. **Validation live mesurée** : python pool 200/200, python sans
pool 100/100, navigateur réel 400/400 — et l'hydratation complète du
full-feature-show : `globalGraph` présent (la section exacte dont le
push mourait), 7 cues / 38 slots / 22 clips intacts.
