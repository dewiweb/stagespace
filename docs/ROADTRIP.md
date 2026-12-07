# ROADTRIP — validation nouvel utilisateur (session vierge, browser interne)

Exercice mené le 2026-12-07 : parcours de première découverte du produit en
session vierge (localStorage purgé), guidé **uniquement** par l'UI visible et
le manuel en ligne (https://dewiweb.github.io/stagespace/), via le dev bridge.
Règle de lecture : friction **produit** ≠ limite **d'environnement** ≠ erreur
**auto-infligée** — chaque finding est étiqueté.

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
