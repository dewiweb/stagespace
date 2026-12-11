# ROADMAP — Stagespace

> **Document vivant unique.** Fusionne et remplace les roadmaps historiques
> au 1er déc. 2026 : `post-0.7.0/roadmap.md`, `dev-plan-spatial.md`,
> `score-sequencer-plan.md` — conservées comme archives de design, plus
> jamais mises à jour. Les items forward de `ROADMAP_GRAPH_GLOBAL.md` et
> `PLUGINS_WASM.md` sont également rapatriés ici (ces docs restent les
> références de design de leurs features).
>
> **Règles de vie :**
> 1. Fermer un chantier = mettre à jour ce fichier **dans le même commit**
>    (les roadmaps historiques sont mortes d'avoir été des apéritifs).
> 2. Tout item indique sa taille (S/M/L/XL) et son origine.
> 3. Un item barré indique le commit ou la date de clôture.
> 4. L'état « livré » signifie vérifié dans le code, pas écrit dans une
>    doc — l'audit du 1er déc. a montré plusieurs items 🔲 en réalité ✅.

> **Audit de resynchronisation du 5 déc. 2026** — le fichier n'avait pas
> été mis à jour depuis CO2 (`225bcf8`) : CO5 était livré et validé e2e,
> S-POS exécuté dans le scheduler, D3 implémenté, B1.1 largement écrit,
> et le chantier viewer-interaction-reboot (tranches 1–6 + 4 chantiers
> backend, ~35 commits) était intégralement absent. Vérifié au code,
> item par item. La règle 1 (« mettre à jour dans le même commit »)
> avait été transgressée par quatre commits de suite — d'où ce rattrapage.

---

## État des lieux au 1er déc. 2026

**Architecture** : hybride P1–P5 livrée (MergeRuntime, workers parallèles,
graphe post-process global, zones, VectorField). Plugins WASM phases 1–5 +
ABI v2. Zones first-class closes (Z1–Z4) + UX live inspector (création un
clic, édition sticky, targeting TrackGrid — `1fcce80`).

**Conduite** : la mécanique live est largement écrite — throw, gestures,
attention, spatial compressor, soundcheck, rehearsal tape, log opérationnel
(ShowLogPanel), ingest PSN, `AnchorMode::Follow` dans le worker. **Non
validée bout-en-bout** pour la plupart.

**Séquenceur** : cœur runtime solide et sous-estimé par sa propre doc —
exécution backend survivant à la webview, loop region, fades, lane modes,
automation lanes objets/param/transform/globalfx/modulation, blend modes,
seek-while-playing, split/duplicate de clips.

---

## Jalon courant — 1.0.0 « champs de force »

Le jalon déclaré de la roadmap post-0.7.0. F1 est livré (wind, rail,
turbulence — `460fb55`), les zones sont désormais manipulables en live.
Reste :

| # | Item | Taille | Notes |
|---|------|--------|-------|
| ~~F2~~ | ~~Lifecycle éphémère/épinglé~~ — **absorbé par le chantier CONSOLE (CO4/CO5), décision owner 1er déc.** : la sémantique `live_only` est remplacée par la couche Live automatique+géographique ; le readback d'attribution vit dans CO1 | — | post-0.7.0 F2 + Z5 |
| ~~F3~~ | ~~État vélocité au merge + vortex inertiel~~ — **✅ clos (5 déc.)** : lifecycle vélocité mesurée fixé (`8c68570` — reseed sur discontinuité, plus de spike fantôme) ; vortex inertiel premier champ niveau 2 livré — état `(canon, vel, prev_base)` par objet au merge, intégration dt réel, couplage κ par effet (arrêté owner), loi polaire à centripète exacte calibrée numériquement, influence évaluée à la position blendée `(1−κ)·canon + κ·base`, plafond 15 u/s, exclusion manual/held/parked, purge zone-off. 20 tests intégrateur + 7 tests loi + test end-to-end au merge réel. Décisions d'implémentation D4/D5/D6 consacrées dans le dossier — **à éprouver owner au ressenti** (κ défaut 1, τ libération 1 s, plafond 15 u/s) | — | post-0.7.0 F3 |
| ~~A1.4~~ | ~~Régénération des shows exemples~~ — **✅ clos (5 déc.)** : le générateur existait déjà (`scripts/generate-example-show.ts`, vite-node, SHAPE_PRESETS réels) mais était périmé (nodes Zone/Velocity pré-Z2, ids datés non reproductibles) — l'artefact commité était repatché à la main, exactement la fossilisation décrite. Générateur modernisé : graphe global natif Z2, ids canonisés `<Type>-<scope>-<idx>` byte-reproductibles, zones à effets — vortex inertiel niveau 2 (sphère centrale) + vent niveau 1 (box latérale), cues Ensemble/Fields capturant les zones. Vérif CI : job frontend régénère et refuse tout drift. **Reliquat** : les 5 autres shows exemples (conduite-epilogue, grid-dj, orbe, sillage, traverse) restent hand-authored — migration au pipeline si leur maintenance le demande | — | post-0.7.0 |
| ~~X1~~ | ~~Polish zones résiduel~~ — **✅ clos (5 déc.)** : hit-zone déjà résorbée par la migration Blender `eafbbdb` du 1er déc. (champ unifié h-5 scrubable partout, plus aucun range HTML ~6px) ; plage strength désormais par effet — rail borné à 1 (clamp backend), autres effets à 10 en scrub, saisie libre au-delà | — | session UX 1er déc. |

## Chantier CONSOLE — le workflow cue lumière *(nouveau, arrêté 1er déc.)*

*Décision owner 1er déc. 2026 : adopter le modèle du workflow console
lumière. Absorbe et remplace le reste de F2 (readback/attribution) et la
sémantique `live_only` telle qu'implémentée — la discussion de design a
montré que le flag à la création est de la paperasse invisible : la
distinction partition/geste doit être automatique pour la protection,
géographique pour la durée, délibérée au moment de la capture.*

Le modèle console, transposé à la composition spatiale :

| # | Item | Taille | Notes |
|---|------|--------|-------|
| CO1 | **Inspection du contenu des cues** — ouvrir une cue et voir ce qui a été enregistré : moves avec slots/fades, zones avec valeurs, modulations, positions par track, macros — lisible, navigable. Aujourd'hui une cue est une boîte noire | M | **✅ livré (1er déc.)** — `CueInspector` keyed sur la cue armée (armer = examiner, le geste console complet avec les fantômes), hiérarchie édition > examen, expansion inline conservée en quick-peek. La correction de doctrine initiale (examen = inspector, pas invention d'un second modèle) est documentée dans la design note |
| ~~CO2~~ | **Extraction de composants** — copier une zone, un état de move, une position d'une cue → vers l'état live, vers une autre cue, ou comme entité autonome | M | **✅ livré (1er déc., `225bcf8`) — clos par audit (8 déc.)** : trois destinations à sémantiques distinctes — live (`extract_cue_to_live` backend, entités nées tenues : extraire EST le toucher), bibliothèque de moves (MoveSnapshot figé → MoveSlot de premier rang, graphe complet), autre cue (chirurgie immutable, upsert par id stable). 6 tests. Reste : **éprouvé owner** |
| CO3 | **Recall partiel** — rappeler un sous-ensemble de la cue : seulement les zones, seulement certaines tracks, seulement les positions. Le scope actuel (8 flags de catégories) est le primitif — à affiner en sélection par composant | M-L | **✅ livré (1er déc.)** — `recall_cue_partial` : sélection par composant dans l'inspector, upsert pur (jamais de clear, jamais de kill — le « dynamic Tracking » de D2), dominance programmer maintenue sans exception, crossfade output-layer hérité. Testé : zone live hors sélection survit, tenue non écrasée même sélectionnée |
| CO4 | **La couche Live = le programmer généralisé** — toucher = tenir, tenue domine les recalls jusqu'à libération explicite. Pas de récence ni d'heuristique : un état visible, pas une durée (modèle console réel grandMA/ETC). Remplace la sémantique `live_only` — migrée par alias serde | M-L | **✅ livré (8 déc.)** — `held` sur zones/modulations, dominance au recall testée, release IPC, capture relâche le programmer, visibilité complète (barre programmer, badges rows, teinte viewer orange). Le programmer existe, domine, se voit et se relâche |
| ~~CO5~~ | ~~Capture-time review~~ — **✅ livré et validé e2e (début déc.)** — capture paramétrée backend (scope ×3, Store, release — `d944a83`), boîte à outils frontend capture ×3 + update ×2 (`3763334`), checkboxes de scope pilotant la capture (`e2d51c9`), matrice de validation e2e entièrement verte (`3af515d`). Le tri est fait au moment de la capture par le choix du mode + les catégories cochées, pas par une revue bureaucratique — conforme à la design note | — | ~~dépend CO1~~ |

Design note écrite : `design/console-cue-workflow.md` — le modèle console
réel (programmer) y est arrêté, avec le journal d'implémentation. Ordre
réel suivi : **CO4 d'abord** (le programmer est le cœur sémantique — Store
et la protection au recall en dépendent), puis CO1 → CO3/CO2 → CO5.
CO4, CO1, CO3, CO2 **et CO5 sont clos — le chantier CONSOLE est
intégralement livré** (validation e2e `3af515d`). Le programmer a trouvé
son rôle de source du Store (capture_scoped/held_only/release portés par
la requête, filtrage au plus près du runtime).

## Chantier conduite — la confiance opérationnelle

*Origine : dev-plan-spatial axes B/C. La mécanique est écrite, la tour de
contrôle manque — c'est le trou show-critical.*

| # | Item | Taille | Notes |
|---|------|--------|-------|
| ~~B1.1~~ ✅ | **Bannière stream health** — **clos (6 déc.)** : `StatusBar` affiche l'âge des trames PSN au ms (`flowHealth.psnAge`, ●/✕ seuil 2 s), l'état armed, l'âge des commandes show-control et le taux d'erreur OSC en tonalité critique. **Lock TC livré (6 déc.)** — `last_timecode_rx` dédié dans osc_receiver, `get_last_timecode_age`, chip `TC ●/✕` permanent (lock < 1 s, pulsation au-delà), type `FlowHealth` partagé slice/payload, book live-safety à jour | ~~XS~~ | était **prioritaire** — le vestige TC l'est d'autant moins |

*Le point de reprise B1.1-TC a été exécuté dans la foulée — voir la ligne clos ci-dessus.*
| ~~B1.2~~ ✅ | **anchor:follow validé end-to-end (6 déc.)** — la distance suiveur→cible reste constante au rayon orbital pendant que la cible bouge (0.494 mesuré). **Défaut trouvé et corrigé** : cible perdue → l'orbite sautait vers l'origine statique ; désormais sticky sur la dernière position connue (continuité live). Refus-dit : cible hors mapping → toast explicite au lancement (UI) / refus net (CLI). Exposition Playback tab : existait déjà dans le LiveDrawer (la note roadmap était périmée). Encodé durablement : test 26 e2e CLI + commandes CLI `--anchor/--target`, `positions`, `wait` | ~~S-M~~ | |
| ~~B1.3~~ ✅ | **PSN validé par émulation spec (6 déc.)** — et l'audit avait raison de douter : le parser historique n'était **pas conforme v2** (header fixe 12 octets inventé, chunks top-level plats, size non dépacké, signatures inversées) — face à un vrai flux BlackTrax il aurait produit du garbage. Parser réécrit conforme spec 2.03 (arbre de chunks, bit has_subchunks, TRACKER_LIST imbriquée) + émetteur synthétique conforme + batterie : multi-trackers, frames fragmentées, truncation à chaque octet, sizes corrompus, trackers apparaissant/disparaissant, survie du flux à la corruption — 12/12 tests. **Groupe multicast corrigé** : 236.10.10.10 (spec) au lieu de 236.0.0.1 | ~~S-M~~ | |
| ~~B1.4~~ ✅ | **Confidence view** — **livré au code (6 déc.)** — scope `Conf` du LiveDrawer : par objet, source de contrôle en chips palette (park/psn/hold/freeze/manual/move/track), depuis-quand (control_since lazy, ré-armé à chaque transition, purgé des disparus), fraîcheur tracker PSN par objet en tonalité santé (< 1s neutre, < 2s degraded, au-delà critical — un tracker figé = position fantôme visible). Per-tracker last-seen dans le receiver, commande `get_confidence_view`, test transitions/purge/vieillissement. **Reste : éprouvé owner** | ~~M~~ | dev-plan-spatial B1.2 |
| ~~B1.5~~ ✅ | **Media sync out** — **livré au code (7 déc.)** en variante **timecode OSC** (décision owner : pas de MTC/LTC, la régie parle OSC) — `{prefix}/tc <secs:float> <smpte:string>` vers la cible media-sync, émis à chaque tick du scheduler (≤50 ms) pendant la lecture, silence à l'arrêt (un chaser suit le transport, pas une horloge libre). SMPTE au fps TC configuré. Test d'intégration réel : stream continu monotone validé au socket + extinction. **Reste : éprouvé owner** | ~~M~~ | dev-plan-spatial |
| ~~B1.6~~ ✅ | **Play surface** — **livré au code (7 déc.)** — l'audit a montré la surface largement livrée (pad wall tap/hold-inversion/solo, big SETLIST GO + Panic, dashboard PerformView, log ShowLogPanel) ; les deux gaps réels de l'étude comblés : **états fading** (pulse fade in/out — le fade-out laissait le pad visuellement arrêté alors que le son bouge encore ; store `slotFades` réactif posé au dispatch, supersede re-play propre ; limite documentée : les fades OSC/console ne pulsent pas) + **badges M/T** (manual « you are holding this object » / tracké PSN — la donnée confidence coulait déjà). 8 tests. **Reste : éprouvé owner** | ~~L~~ → S-M réel | dev-plan-spatial C1.4 |

## Chantier séquenceur — composable

*Origine : score-sequencer-plan.md. Le cœur joue les partitions, on ne les
compose pas encore confortablement — le reste est de l'édition.*

| # | Item | Taille | Notes |
|---|------|--------|-------|
| ~~S-CRV~~ ✅ | **Outils courbes** — **livré au code (6 déc., `340e263`)** — custom canvas arrêté (react-timeline-editor ne fait pas bezier). Bezier évalué par bissection backend + miroir frontend exact, tangentes smooth auto + drag colinéaire, marquee/multi-select groupé, snap togglable, copy/paste clampé, undo score-scoped par cible. **Reste : éprouvé owner au ressenti** (signes/sensibilités) | ~~L~~ | |
| ~~S-EDT~~ ✅ | **Édition de clips complétion** — **livré au code (6 déc.)** — copy/paste profond Ctrl+C/V au curseur (offsets relatifs préservés), multi-select shift+clic + déplacement groupé + copy/delete multi-aware, ripple edit en toggle DAW (move-only v1). **Reste : éprouvé owner + ripple resize/grouped à affiner à l'usage** | ~~M~~ | |
| ~~S-REC~~ ✅ | **Record→tracks** — **livré au code (6 déc.)** — audit : la conversion tape→clips lanes objets et la fin de la duplication existaient déjà (11aa550, f12e674) ; le gap réel comblé : **overdub aligné** — enregistrer pendant que la partition joue matérialise la prise à l'ancre curseur (pas en fin), hors lecture = append comme avant. Limitation v1 consignée : seek en cours d'enregistrement désaligne. **Reste : éprouvé owner** | ~~M~~ | |
| ~~S-POS~~ | ~~**Clips position/park/throw**~~ — **✅ livré (audit 5 déc.)** — `ScoreClipPayload::Throw/Park/Pose` dans `score/types.rs`, exécution réelle dans le scheduler (`rt.throw_object`, même chemin que `/stagespace/throw`), picker par familles (poses goto + park + throw) avec paramètres éditables dans l'inspector | — | |
| ~~S-END~~ ✅ | **End-mode des courbes** — **livré au code (6 déc.)** — hold/release par courbe de lane (map `<lane>:<param>` additive, zéro casse wire). Sémantique arrêtée : **release, pas revert** — la courbe se tait passé son dernier point, le paramètre est relâché au contrôle live (un snap retour serait un saut, l'ennemi). Hold = réécriture à vie qui écrase la reprise opérateur à 50ms — le commentaire legacy promettait la reprise de main, release la rend vraie. Toggle hold/rel dans l'éditeur. **Reste : éprouvé owner** | ~~S~~ | |
| S4-AUDIT ✅ | **Audit TC chase — fait (6 déc.)**. L'existant est fonctionnellement complet : locate vs rolling distingués (premier paquet = locate, pas de faux départ), auto-start du transport à la position TC quand ça roule, protection partition-vide, rebase de dérive au-delà du deadband 80ms, préférence persistée. **LE gap trouvé** : le rebase passe par `score_timeline_seek` qui **tue tous les moves score et respawn le thread** — correct pour un locate franc, violent pour la gigue réseau routinière d'un flux TC réel (un spike de 80ms = massacre audible de tous les moves en cours). La bonne évolution, préalable au poly-temporel : **rebase à deux étages** — soft (petite dérive : ajuster l'horloge sans tuer les moves, discontinuité de phase mineure vs mort+respawn) / hard (locate franc : comportement actuel). Attention : le curseur du scheduler est capturé au spawn (closure) — un soft-rebase impose de relire la base partagée, mécanisme à concevoir (le rebouclage loop écrit `tl.seek_ms` mais le thread tourne sur ses propres ancres). | — | |
| S4-REBASE ✅ | **Rebase deux étages — livré au code (8 déc.)**. Le gap de l'audit est comblé : la dérive TC ne massacre plus les moves. **Varispeed** — `clock_rate` sur la timeline, dérivation canonique `seek + elapsed × rate` partagée par scheduler et report (le curseur du thread n'est plus capturé au spawn : il relit l'ancrage partagé à chaque tick, le ré-ancrage s'applique sans respawn). Soft (80 ms – 2 s) : `score_timeline_set_rate`, ré-ancrage atomique à position exacte — le curseur ne saute JAMAIS, aucun événement loupé ni re-tiré, aucun move tué. Hard (> 2 s) : le scrub violent reste la bonne réponse aux locates francs. Loi proportionnelle rate − 1 = drift/1000 bornée ±15 % (spatial, pas audio — imperceptible), constante de temps ~1 s. Resets au stop/seek. Tests : continuité exacte du curseur au ré-ancrage, respect du rate, slew ×2 mesuré sur le stream réel sans interruption (pente vérifiée), routing deadband/soft/hard et loi frontend. Reste : **éprouvé owner** — la convergence se regarde sur un vrai flux TC | — | |
| S4 | **Poly-temporel** — **option B arrêtée par owner (8 déc.), PT1-PT3 livrés au code** : `docs/design/score-polytemporel.md`. Curseurs multiples sur partition partagée — le canon temporel existe. **PT1** modèle `ScoreCursor` (migration interne, invariant 1-curseur) · **PT2** scheduler un-thread-par-curseur avec namespacing `sc~<id>-` (test du canon : deux curseurs tirent la même partition indépendamment, exclusivité lane par curseur prouvée) · **PT3** IPC `score_cursor_add/remove/set_rate/seek` + UI (chips transport rate-aware, playheads cyan superposés, seek non-massacrant par génération propre). Doctrine implémentée : courbes absolues au seul maître, entrée canonique en tête de partition, kill/seek scopés par namespace. **PT4** persistence — arrangement curseurs (ids+taux) dans le show `.hfg`, restauration atomique `score_cursors_replace` (tout-ou-rien validé, curseurs conservés non coupés, positions jamais restaurées) ; chase maître vérifié câblé par construction (le slew écrit `master_mut` depuis PT1). Fix au passage : `curveEndModes` (S-END) et `markers` n'étaient ni sauvegardés ni dirty-trackés — réparé. **S4 livré au code de bout en bout — reste éprouvé owner** (le canon s'écoute : strates 1×/2×, déphasage 1.00/1.01) · **Priorisation arrêtée (11 déc.)** : feature gelée — elle fonctionne, elle reste, mais aucun investissement additionnel (la valeur d'usage ne justifie pas le coût de maintenance dans le scheduler, sous-système le plus fragile — analyse chiffrée ROADTRIP acte 7). La priorité va aux bugs actuels et à la consolidation UX/UI. L'usage artistique réel (canon de vitesses) serait mieux servi par une opération d'*édition* « dupliquer l'arrangement à rate r » aplatissant en clips ordinaires — candidat basse priorité. Si une refonte du scheduler s'impose (ex. S5-b), le retrait du multi-curseur est défendable : usage nul, coût de retrait minimal. | L-XL | |

## Chantier boxing (axe A) — le son avant le spectacle

*Origine : dev-plan-spatial axe A. Horizon moyen terme.*

| # | Item | Taille | Notes |
|---|------|--------|-------|
| ~~A-TRAJ~~ ✅ | **Bibliothèque de trajectoires** — **livré au code (7 déc.)** — le métier ajouté à la galerie : **tags** perceptuels/usage sur les 56 presets (vocabulaire contrôlé, ratchet testé — la catégorie dit la structure, les tags disent la qualité), **aperçu** sparkline par carte échantillonné offline via `sample_compiled_trajectories` (cache module, double projection top+front — un helix ne passe plus pour un cercle), **organisation** : browser modal recherche nom/description/tags + chips catégories dénombrées, remplace le `<select>` à plat du picker. **Reste : éprouvé owner** | ~~M~~ | |
| ~~A-DIST~~ ✅ | **Distance reality layer** — **clos par audit (7 déc.)** — la couche était déjà livrée de bout en bout : exagération géométrique compensant la compression perceptive (Zahorik), gain 1/(1+a·r), air-EQ presence e^(−air·r), canal distance brut vers le renderer (DRR/reverb-send — c'est lui qui connaît sa salle), slider master 0-100% dans Settings → Salle, book documenté. Le gap réel comblé : **zéro test** sur la maths perceptuelle — extraction en fonction pure `apply_distance_reality` (norme canonique, pas le payload venue-mapped — sémantique préservée) + 4 tests : exagération lointain/proche-plancher, gain monotone exact au modèle, air-EQ sans invention de canal, distance brute. **Reste : éprouvé owner — c'est un réglage à l'oreille** | ~~M~~ | |
| ~~A-PERC~~ ✅ | **Perceptual meters** — **livré au code (7 déc.)** — module pur `perceptualMeters` : vitesse angulaire au point d'écoute (MAMA — bandes imperceptible/lisible/flou, seuils craft documentés), looming (vitesse radiale, deadband perceptuel anti-bruit), vection (cohérence rotationnelle du champ, signe cross-product). 11 tests à valeurs exactes (orbites synthétiques — la vitesse angulaire indépendante du rayon, c'est le point MAMA). **Surface** : les cartes du browser de trajectoires — chip °/s coloré par bande + loom ≥0.3 m/s + vection, même sampling offline que les sparklines (cache partagé `presetSampling`, zéro passe backend en plus). **Évolution documentée** : meters du move tel que configuré (taille/vitesse réelles, position d'écoute réglable) dans le contexte d'édition — la maths est prête, la surface reste à choisir. **Reste : éprouvé owner** | ~~M-L~~ → M réel | |
| ~~A-VENUE~~ | **Auto-venue adaptation** — remapping d'un show sur une géométrie de salle différente. Le « differentiator #1 » du plan spatial | L | **livré au code (8 déc.)** — sémantique boîte englobante (décision owner) : le scale se dérive par axe de deux boîtes — dimensions de la salle (machine) ÷ géométrie de composition (voyage dans le `.hfg` en `referenceVenue`). Renderer-agnostique (mètres physiques, conversion profil). Offset/yaw manuels par nature. Cercle→ellipse assumé = « remplir la salle ». Reste : **éprouvé owner** |
| ~~A-BINA~~ ✅ | ~~Binaural bounce pour répétition casque~~ — **clos hors-scope (décision owner 8 déc.)** : le rendu binaural ferait de stagespace un processeur audio (thread temps réel, DSP, HRTF — un second moteur à maintenir), contraire à la frontière posée par l'owner : **stagespace est un moteur de positions, jamais un processeur audio**. Le cas d'usage « répétition casque sans la salle » est déjà couvert sans rien construire : les positions OSC alimentent n'importe quel renderer externe à sortie binaurale (SPAT prelisten, mode casque Holophonix, patch dédié) tournant sur la machine de répétition — positions-only est une force, pas un manque | — | |

## Dette technique consciente — file parallèle

*À caser en fin de chantier ou quand ça mord. Ne pas en faire un chantier.*

| # | Item | Taille | Origine |
|---|------|--------|---------|
| ~~D1~~ ✅ | ~~`PositionBuffer::read_stale` + watchdog crash worker~~ — **clos par audit (8 déc.)** : `read_stale` est un non-item tranché par le design lui-même (le buffer garde la dernière frame, la lecture stale est implicite). Le watchdog est livré **bien au-delà du spec** : détection zombie dans la boucle merge (frame count gelé, grace allongée premier-write, retrait honorant end_mode hold), superviseur backend dédié `supervisor.rs` (audit C5/C7) — réaper réel des workers zombies (stop + retrait avec test d'identité Arc — un id réutilisé n'est jamais tué par erreur), events `move-stale-killed` + `active-moves-update`, **restart du thread merge** sans dépendre du frontend (backoff 2 s, `merge-restarted`/`-failed`). Tests dédiés `supervisor_tests.rs` | — | ROADMAP_GRAPH_GLOBAL |
| D2 | OSC mapping : destination `modparam:`, matching multi-segments `#`, valeurs dérivées delta/velocity | M | **✅ livré** — les trois volets : `modparam:<rule>:<field>` (scale/offset/min/max patchés cow en place, résolution par id stable OU nom propre — indice affiché dans l'inspector cinématique), `#` zéro-ou-plus-segments non capturant (backtracking, indices des `*` invariants), aspects Δ/Δ-t par mapping (dérivation sur la brute avant transform — `smooth` répond au bruit de vélocité). Testé : 14 tests backend + 7 frontend |
| ~~D3~~ | ~~Learn-by-demonstration pour le mapping OSC~~ — **✅ livré (audit 5 déc.)** : mode learn dans `OscMappingsPanel` (« bouge le fader, l'adresse se remplit toute seule », `learnAddOscMapping`). ⚠️ si l'intention originelle visait autre chose qu'un learn d'adresse classique (démonstration de valeurs ?), reformuler l'item | — | ROADMAP_GRAPH_GLOBAL |
| D4 | Shapes de zones additionnelles (cylindre, half-space) + zones temporelles — **si un cas d'usage réel émerge, pas avant** | M | ROADMAP_GRAPH_GLOBAL P4 |
| D5 | Plugins : icône palette, tests de rendu palette/params, job CI wasm | S | **✅ livré** — les quatre volets du spec : `icon.svg` lu du bundle au chargement (cap 64 KB, skip_deserializing — un auteur ne peut pas l'injecter par le JSON), packer `--icon`, rendu palette en `<img>` data-uri (pas de script possible), icône lemniscate end-to-end (fixture rafraîchie) ; 6 tests de rendu palette/params panel ; job CI `plugin-examples-wasm` (build wasm32 des 3 exemples + `--check` des manifestes) ; section plugins AGENTS.md |
| D6 | Contradiction sémantique du geste/axe `front` — gelée, à trancher un jour | — | post-0.7.0 B5 |

## Pistes de recherche — sans engagement

- ABI plugins stateful (pré-requis éventuel de physics-in-plugins)
- Granularité par-viewer des prefs de visibilité, si l'usage la réclame

---

## Phasage

**Ordre arrêté** (décision owner 5 déc.) : pas d'échéance spectacle —
l'objectif est la **production-readiness**, construite de bas en haut :
d'abord ce qui est proche et corrige des défauts, ensuite l'opérabilité,
le long chantier en fin. La question « moteur vs spectacle » est tranchée
par cet ordre-là : les deux, dans l'ordre de maturité. Le séquenceur reste
le chantier le plus long et absorbe les fins de phase des deux autres.

1. ~~**Chantier CONSOLE** — CO1→CO5~~ — **CLOS (audit 5 déc. — validation e2e `3af515d`)**
2. **1.0.0 champs de force** — ~~F3~~ ✅, ~~A1.4~~ ✅, ~~X1~~ ✅ (F2 absorbé par CONSOLE) — **🎉 TAGGÉ v1.0.0 (6 déc.)** — éprouvé owner validé, CI verte (reproductibilité des shows exemples passée en vraie CI), release draft avec 6 artifacts + notes. Reste : clic Publish du owner.

### Point de reprise 1.0.0 — checklist d'éprouvé owner (5 déc.)

Aucune étape de développement ne bloque le tag : le gate est uniquement
l'éprouvé au ressenti. À la reprise, lancer le bridge et toucher :

```
cd tauri-app/src-tauri && cargo test --test dev_bridge -- --ignored --nocapture
# browser → http://localhost:4173 — le show exemple charge depuis le modal
# (rebuild dist si frontend modifié entre-temps : cd tauri-app/frontend && npm run build)
```

**Checklist F3 vortex** (dossier `docs/design/f3-inertial-fields-dossier.md` §7/§8) :
- [ ] jouer Orbit Ensemble (orbite rayon 2 dans la sphère vortex r=2.5) — le ressenti de la capture/libération est-il musical ?
- [ ] curseurs si à ajuster : `INERTIAL_ENTRAIN`/`INERTIAL_RADIAL_GAIN`/`MAX_INERTIAL_SPEED` dans `rust-engines/src/zones.rs`, `coupling`/`swirl`/`radius` par zone dans l'inspector — commits de constantes, trivial
- [ ] question esthétique tranchée ou non : composition perpendiculaire orbit-vertical × vortex-horizontal (chaos dramatique actuel) vs orbite plane xy lisible (`plane` du Circular dans le slot showcase du générateur)

**Checklist viewer reboot** (plan `docs/design/viewer-interaction-reboot-plan.md`) :
- [ ] seuil picking trajectoire 0.15 (tap sur ligne → désignation) — zoom avant/arrière
- [ ] signe rotation Ctrl / mapping échelle Alt (tranche 4c)
- [ ] drag zone jamais éprouvé en live
- [ ] feedback press-and-hold tranche 6 (emissive probablement trop faible)
- [ ] fade-poursuite 1 s + non-clignotement swap-on-ready

**Mécanique de release — exécutée (6 déc.)** : merge fast-forward spine → main, bump 0.9.0 → 1.0.0, tag v1.0.0 poussé, workflow release vert en 20 min, 6 artifacts (dmg/app macOS aarch64, AppImage/deb, msi/setup.exe Windows), notes françaises injectées dans le draft. La vérif CI de reproductibilité est passée en vraie CI — vigilance levée. Reliquats connus post-éprouvé : signe/sensibilité rotation polaire à affiner au ressenti (constantes), drag zone éprouvé machine uniquement, fade-poursuite durée fixe 1 s (idée différée : curseur utilisateur), release groupé de constellation (ctrl+tap centroïde ?).
3. ~~**Confiance conduite** — B1.1–B1.3~~ ✅ **clos (6 déc.)** — TC lock, anchor:follow sticky, PSN conforme spec
4. **Séquenceur composable** — S-CRV, S-EDT, S-REC, S-END
4. **Après 1.0.0** — redéfinir selon l'usage réel avant d'ouvrir la
   phase boxing ou S4

---

## Clôturé — récapitulatif d'archive

*Le détail reste dans les docs d'origine (archives de design). Ceci est la
preuve que la méthode « un chantier, une clôture » fonctionne.*

- **Post-0.7.0** (exécutée en 9 lots, sept.–nov. 2026) : A2 modulation
  (scope Move/Global, ModChips, clic-droit Modulate) · A3 toggles
  visibilité (T/I, overlays, menus) · A4 infra documentaire (mdBook,
  Pages, lint images, 4 conduites) · A5 transform per-move réelle ×
  globale clarifiée · A6 track IDs (ranges, picker visuel) · B1–B9
  (poseramp, findings e2e, plugins manifests, resync, copie canonique
  modulation…) — 0.8.0 et 0.9.0 livrées
- **Zones first-class** : Z1 identité stable · Z2 migration + adressage
  `zone:<name>:<field>` · Z3 retrait des nodes graph · Z4/Z5 manipulation
  directe + readback — UX live inspector, création un clic, édition
  sticky, targeting TrackGrid (déc. 2026, `6ccf320`→`1fcce80`)
- **Champs niveau 1** : wind, rail, turbulence (`460fb55`) — validés live
  (fit de cercle de Kasa)
- **Live play (dev-plan-spatial C)** : throw, gestures (explode/converge/
  orbit/front), attention, spatial compressor, source de contrôle par
  objet, ingest PSN, `AnchorMode::Follow` — écrit, validation en chantier B
- **Boxing base** : soundcheck cyclique, rehearsal tape, log opérationnel
- **Séquenceur cœur** : exécution backend résiliente, loop region, fades,
  lane modes, automation lanes, blend modes, seek-live, split/duplicate
- **Viewer interaction reboot** (déc. 2026, branche `viewer-interaction-spine`,
  `e632899`→`d8e1bed`) : épine d'arbitrage par cible + machine à gestes pure
  (tr. 1) · refus-dit provenances verrouillées (tr. 2) · marquee shift+drag
  union (tr. 3) · désignation de formation + handle translation + verbes à
  étendue ctrl/alt rotation/échelle polymorphes + drag zone + proxy
  trajectoire au tap (tr. 4a–d) · mort du mode manipulate, palette
  Select/Assign/Draw (tr. 5) · press-and-hold 300 ms en surface Jeu (tr. 6) ·
  backend : fade-poursuite au release, centroïde offline VI2, swap-on-ready,
  trajectoire nominale sans tracks. Reste : validations owner au ressenti —
  voir `design/viewer-interaction-reboot-plan.md`
- **Architecture** : hybride P1–P5, plugins WASM ABI v2, transform deux
  scopes, CLI + E2E, bridge headless/remote

## Archives de design (ne plus mettre à jour)

| Document | Rôle désormais |
|---|---|
| [`archive/post-0.7.0/roadmap.md`](archive/post-0.7.0/roadmap.md) | archive — le modèle d'exécution par lots |
| [`archive/dev-plan-spatial.md`](archive/dev-plan-spatial.md) | archive — la vision qui a guidé les axes A/B/C |
| [`archive/score-sequencer-plan.md`](archive/score-sequencer-plan.md) | référence de design du séquenceur (partiellement obsolète — l'état réel est ici) |
| [`design/ROADMAP_GRAPH_GLOBAL.md`](design/ROADMAP_GRAPH_GLOBAL.md) | référence de design de l'architecture hybride |
| [`design/PLUGINS_WASM.md`](design/PLUGINS_WASM.md) | référence de design du système de plugins |
