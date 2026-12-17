# Score — multitrack automation sequencer (design)

> **Status: design note.** Vision: the score is the *ultimate* level of
> show programming — a timeline where the show IS the structure, above
> the discrete cue machine of Conduite.
> Implementation status & phased plan live in
> [score-sequencer-plan.md](../archive/score-sequencer-plan.md).

## Why

The score is a **backend-executed multitrack sequencer** AND a
**recorder**: it plays the partition from the backend clock and
captures live busking into editable clips. It replaces the earlier
embryos — a frontend-timed `setTimeout` tape and a backend-clocked
command tape (S1, removed).

The user's framing: a **multitrack automation sequencer** (audio/video
sequencer metaphor) — its own surface, where you place moves and cues
as clips and write per-object / global-parameter / modulation
evolutions as continuous curves. It surpasses Conduite: Conduite is a
discrete state machine (cue→cue recall), the Score makes the show a
timeline.

References already in the repo: `RESEARCH_STATE_OF_ART.md` (IanniX
poly-temporal score, ossia score) and `dev-plan-spatial.md` A1.6
"diffusion score view" (marked long-term).

## Conceptual model

```
SCORE = transport + tracks + evaluation engine

Transport : play / pause / seek / scrub / loop / TC chase
Track     : typed lane holding clips or automation
Clip      : { t_start, duration, payload } placed on a track
Automation: { param_ref, keyframes[], interpolation } on a track
```

### Track types

| Track | Payload | Backed by (existing primitive) |
|---|---|---|
| `slots` | Move clips `{slot_id, fade}` — start/stop at timestamps | `activate_move` / `stop_slot`, `hold`/`anchor current` chaining |
| `cues` | Recall markers `{cue_id}` on a conductor lane | `cue/recall`, atomic recall, `pre_wait` |
| `macros` | Automation `{macro, keyframes}` — speed, scale, shift, yaw, radius… | `/stagespace/macro <name> <v>` (already continuous) |
| `modulations` | Envelopes / routing switches on the signal graph | `SignalMap`, `ChannelModulation` rules |
| `objects` | Per-object params: manual position curves, park windows, attention | `/stagespace/position`, `park`, `attention` |
| `gestures` | One-shot ballistic events at a timestamp | `/stagespace/gesture`, `throw` |

Ces types décrivent les *payloads* de clips. Le modèle de pistes a
depuis évolué (voir §Surface) : les pistes sont **par objet + master**
plutôt que par type — un type de clip détermine sur quelle piste il
peut vivre (objet → sa piste, global → master, cue/marker → master
ou piste dédiée).

### Automation data

```ts
interface Keyframe { t: number; v: number; ease?: 'linear'|'smooth'|'step' }
interface AutomationLane {
  target: string;            // e.g. 'macro:speed', 'obj:3:pos.x', 'mod:gain'
  keys: Keyframe[];          // sorted
  interp: 'linear' | 'smoothstep' | 'step';
}
interface ScoreClip {
  id: string;
  trackIds?: number[];       // override de couverture — absent = suit
                             // l'entité vivante (réassignations propagées)
  start: number;             // seconds, score time
  duration: number | null;   // null = event/marker
  curves?: Record<string, Keyframe[]>;  // t relatif clip (per-move)
  payload: SlotClip | CueMarker | GestureShot;
}
interface Score {
  id: string; name: string;
  duration: number;
  loop?: { start: number; end: number };
  laneStates: Record<string, LaneState>; // overrides des pistes dérivées
  clips: ScoreClip[];
  masterCurves?: Record<string, Keyframe[]>; // t absolu (macros globales)
  tc?: { fps: number; offset: number };  // reuses the TC engine
}
```

Persistence: `Score` joins the `.hfg` envelope (document, not runtime)
→ dirty tracking, save/load, autosave apply unchanged.

### Loop semantics — two distinct notions (S2.x)

- **In-clip loop** (`MoveSlot.loop_mode = 'loop'`, existing): the
  *trajectory* cycles continuously for the whole clip duration. One
  spawn, no re-articulation. A 30 s slot clip of a looped circle =
  30 s of uninterrupted orbiting.
- **Clip repeat** (`repeat_every_ms`, S2.x): the *clip itself*
  re-fires — the scheduler materializes bounded copies at
  `start + k·every` inside the clip's window (`duration_ms`, required).
  Each copy is a fresh spawn/pulse: re-anchored, re-faded —
  rhythmic re-articulation, not continuous motion. With
  `anchor: current` each copy chains from where the previous one
  ended → evolving patterns. Iteration movement-ids are suffixed
  (`sc-{clip}-{k}`) → deterministic deactivation, seek-safe (a seek
  landing mid-iteration starts it with `time_offset`). Expansion is
  materialized at play time (bounded to 4096 iterations) — no infinite
  scheduler, no unbounded worker fan-out.

The distinction matters musically: internal loop = continuous gesture;
clip repeat = the same *phrase* reiterated. A future "pattern clip"
(nested clip group that tiles) generalizes this to multi-lane phrases
(moves + cues + markers repeated together) — S3+ territory.

### Transport — pause ≠ stop, navigation par événements

Le transport distingue deux haltes, à la sémantique magnétophone/DAW
classique :

- **Pause** (toggle ⏵/⏸, Space) — halte à la position : chaque curseur
  gèle à son point exact (`freeze_cursor` — rebase de `seek_ms` avant
  coupure d'horloge ; sans ce rebase la position rapportée retombait au
  dernier locate et la reprise reculait). Le play suivant re-spanne les
  clips à cheval avec leur offset exact — la reprise est musicalement
  continuée, pas recommencée.
- **Stop** (■) — halte + retour à zéro : le geste « reset » de la
  répétition. À l'arrêt, il ne fait que revenir en tête.

Navigation « edit point » des NLE : **↑/↓** (ou les boutons |◁/▷|)
sautent à la borne de clip la plus proche — starts + fins des clips à
durée définie, toutes lanes confondues (`eventBoundaries` /
`prevEventMs` / `nextEventMs` dans `scoreUtils.ts`). En lecture le saut
est un scrub (le backend re-spanne au point d'arrivée) ; à l'arrêt un
simple locate. Les familles de repères restent distinctes : ↑/↓ =
événements, `,`/`.` = marqueurs, ←/→ = pas fin au snap, Home/End =
extrêmes de partition.

A third level landed in S2.y: **transport loop** (`loop_region` —
the `loop` field above). The whole arrangement wraps `[start,end)`
with hard-cut semantics: cycle moves are deactivated at `loop_end`,
the cursor re-bases, a fresh event list is generated. Events before
`loop_start` play once on the first pass → intro-then-loop.

### Cues on the timeline — lane CONDUCTOR + barrière d'état

Deux catégories ontologiquement différentes cohabitent sur la timeline :

| | Contenu continu (lanes) | Événements-barrières (globaux) |
|---|---|---|
| Entités | moves, courbes d'automation | cue recall, stopAll, panic |
| Composition | s'empilent dans le temps ; conflits tranchés par les règles de lane (`stacked`/`exclusive`) | **cassent** la composition — transition atomique instantanée |
| Portée | couverture par objet (`trackIds`) | tout le runtime |

Une cue est par nature la deuxième catégorie : `recall_cue_inner` est
une transition d'état **atomique et globale** — crossfade de l'output
layer entier (`begin_transition`), kill des moves non listés (mode
Full), respawn des `active_move_ids`, hot-swap des graphs, suppression
OSC-IN pendant fade+500 ms. La représenter "sur des lanes d'objets"
serait un mensonge sémantique : sa couverture réelle déborde toute
piste (et `track_indices` vide = **tous** les tracks, pas aucun).

**Modèle retenu — la cue reste une référence atomique :**

- **Lane CONDUCTOR** (la piste du chef d'orchestre) — pas `obj-N`.
  Une cue n'appartient pas à un objet, elle appartient au show.
  C'est la traduction timeline de la setlist de Conduite.
- **Blast radius visualisé** : le clip cue dessine son empreinte sur
  les lanes en dessous — lanes tuées (Full) ou touchées
  (Tracking/scope). `track_indices` vide → empreinte sur **toutes**
  les lanes.
- **Durée affichée = `fade_duration`** (le crossfade) — un tail, pas
  une fenêtre de clip : la cue n'a pas de fin propre, c'est un point.
- **Sémantique barrière côté backend** : au fire, `lane_active` est
  *released* — les moves score sont tués (Full) ou mergés (Tracking),
  le score perd l'autorité jusqu'au prochain clip. Les
  `active_move_ids` respawnés par la cue — connus statiquement dans
  le snapshot — sont enregistrés pour le cleanup au wrap/stop → pas
  de fuite entre cycles de loop, déterminisme garanti.
- **`pre_wait` / `follow` / `timecode` bypassés** : ce sont des
  sémantiques de *setlist* (timers frontend). Sur un score, la
  timeline EST le timing — le tir est instantané au timestamp du clip.
  Même cue, comportement différent Conduite (timing interne joué) vs
  Score (timing externe imposé) — c'est voulu, pas un bug.

**"Exploser la cue → clips"** (`flattenCueClip`, menu contextuel /
toolbar `◆ flatten` / MenuBar Edit) — *bounce to tracks* non
destructif : le clip cue est remplacé par l'arrangement contenu dans
son snapshot, la cue d'origine reste intacte dans la cuelist et
rappelable en Conduite. Matérialisé :

- `moves[]` → **nouveaux slots en banque** (`‹cue›·‹move›`, graphe /
  signal / end-mode / anchor / fades / loop du snapshot conservés,
  couverture `obj→track` convertie) + un clip slot **en suivi live**
  à l'instant du clip cue (durée = `move.duration`).
- `macros` + `spatial_macros` → keyframes **GLOBALFX** à l'instant du
  clip (les 8 champs `MacroSnapshot` + `radius_scale`/`height_offset`
  → param ids identiques).
- `manual_positions` → clip **`positions`** (marqueur par piste, la
  donnée est portée par le clip en `track_id`, convertie `obj_index`
  à la résolution — même chemin backend que `/stagespace/position`).
- `signal_graph` → clip **`modGraph`** sur la lane MODULATION (le clip
  porte le graphe ; au tir : compile + hot-swap de la SignalFn globale,
  même chemin que `update_signal_graph`).
- `global_graph` → clip **`postGraph`** sur la lane **SPATIALFX** (le
  clip porte le graphe post-process ; au tir : parse →
  `extract_graph_effects` → `compile_post_process` → swap de la
  `post_process_fn` + `set_graph_effects` + stratégie du node `Merge` —
  même chemin que `recall_cue` étape 1). C'est la moitié **déclarative**
  des zones/modulations (nodes `Zone`/`Velocity`), disjointe des tables
  manuelles `cue.zones`/`cue.channel_modulations` : matérialiser les
  tables sans le graphe perdrait silencieusement la moitié déclarative.
- `channel_modulations` → clip **`chanMods`** sur SPATIALFX — la table
  de règles cinématiques **manuelles** (clear + install au tir, même
  chemin que le recall) ; la moitié déclarative (nodes `Velocity`)
  revient via `postGraph`.
- `zones` → clip **`zones`** sur SPATIALFX — la table de zones
  **manuelles** (clear + install) ; les zones des nodes `Zone` du
  graphe reviennent via `postGraph`.
- `per_track_depths` → keyframes **`depth`** des lanes objet (courbes
  éditables, temps absolu → `set_track_depth` au tick — absent = 1.0)
- `object_channels` → keyframes **`gain`/`spread`/`distance`/`presence`/
  `yaw`/`aperture`/`lfe`** des lanes objet (mêmes noms que
  `SpatialChannel` → `set_object_channel`)

Ces types de clip sont les **exceptions au modèle par référence** :
le clip porte sa donnée (pas d'entité vivante correspondante —
matériau matérialisé, éditable indépendamment de la cue).

**"Arrangement → cue"** (`★ cue` dans le transport,
`snapshotScoreAt` → `store_score_cue`) — l'inverse exact du flatten :
l'état de la partition **au curseur** est matérialisé en nouvelle
cue (aucune capture runtime live — tout est évalué depuis le doc).
La boucle cuelist↔score est fermée : arranger une cue aplatie puis
la re-capturer produit le snapshot modifié.

- clips `slot` couvrant le curseur → `moves[]` (`MoveSnapshot`
  complets, reconstruits via `buildSlotActivation` — même chemin que
  la résolution des clips). Sémantiques du scheduler respectées :
  lane **exclusive** = le clip le plus tardif couvrant la lane tue
  le move des précédents ; **stacked** = coexistence ; **mutée** =
  la couverture du clip est restreinte aux tracks non mutées.
- `positions` + courbes `pos.*` → `manual_positions` (obj_index,
  courbes écrasant la table clip).
- `zones`/`chanMods` derniers tirés + courbes `zone:…`/`mod:…` à t →
  `zones`/`channel_modulations` (mêmes patchs que
  `eval_spatial_fx_param`).
- `postGraph`/`modGraph` derniers tirés → `global_graph`/`signal_graph`.
- macros de slot (appliquées au lancement du dernier clip survivant)
  + courbes GLOBALFX à t → `macros`/`spatial_macros`.
- courbes `depth`/canaux des lanes objet → `per_track_depths` (trous
  à 1.0 — défaut du recall) / `object_channels`.

Ce qui n'est **pas** un état n'est pas snapshoté — rapporté dans
`skipped` du toast : événements conductor (gesture/park/attention…),
clips cue imbriqués, courbes clip-scoped (elles vivent sur le worker
spawné — le cue recrée le seed du slot), courbes MODULATION (valeurs
SignalOsc, pas un champ de cue), `spatial` (compresseur — pas un
champ de cue).

**TC chase** (bouton `TC` du transport ou `/stagespace/score/chase
<0|1>`) — le transport score suit le timecode entrant
(`/stagespace/timecode`, même flux que les cues) : TC garé = locate
(le curseur suit, pas de lecture), TC qui roule = démarrage du
transport à la position TC (auto-play), en lecture = rebase quand la
dérive dépasse le deadband (~80 ms — en dessous, le bruit TC ne
justifie pas un seek). Flag runtime persisté (localStorage), jamais
dans le doc.

**Preflight** (`✓ check` dans le transport, `validateScore`) —
résolution sèche de la partition, aucun effet : **erreurs** (ça ne
jouera pas — slot/cue orphelin, partition vide, boucle inversée) et
**avertissements** (ça jouera autrement qu'attendu — couverture vide
ou entièrement mutée, tracks hors du patch OSC, clip au-delà de la
durée, courbes sur paramètres inconnus ou sans table à patcher
(`zone:i:` sans clip `zones`, `mod:` sans `chanMods`), courbes
clip-scoped sur un clip non-slot). Rapport en modale, erreurs
d'abord.

### Lane SPATIALFX — surcouche d'effets

La lane `spatialfx` (entre GLOBALFX et MODULATION) porte le périmètre
de l'onglet FX de l'Atelier en timeline : les clips `postGraph` /
`zones` / `chanMods` installent la **structure** (pipeline, tables de
contraintes et de règles — install clear+set comme le recall), et ses
courbes en temps absolu modulent les **scalaires** de ces définitions :

- `ksmooth` → `set_kinematic_smoothing` (lissage cinématique global)
- `zone:<i>:<field>` → patch en place de la zone `i` de la table
  courante (`update_zone`) : `falloff`, `strength` (des effets
  repel/attract/dampen/vortex), `enabled` (step, v ≥ 0.5). `i` est
  **positionnel** — le dernier clip `zones` tiré fixe l'ordre.
- `mod:<src>><ch>[@<obj>][#<n>]:<field>` → patch en place de la n-ième
  règle matchant `(source, channel, object)` (`update_modulation`) :
  `scale`, `offset`, `min`, `max`. La clé est stable entre les
  réinstallations de table ; `#n` départage les triplets en doublon.

**La courbe réécrit la définition, jamais l'influence** — une zone est
une contrainte évaluée par le merge à chaque frame depuis les positions
réelles (SDF → influence → lerp des canaux / déplacement). Le score
automatise « la zone grandit, se durcit, se coupe » ; le merge garde
« qui est dedans et à quel point ». Clé/index inconnu → skip honnête
(une courbe ne module qu'une contrainte installée).

Les **courbes des lanes objet** (`depth` + canaux + `pos.<axis>`) sont
une troisième couche de courbes du score — temps partition absolu
comme GLOBALFX/MODULATION, mais par lane `obj-<trackId>` : cliquer
l'en-tête de lane les édite en zone haute ; la lane mutée est skippée
à la résolution ; les lanes sont converties `track_id → obj_index` au
chargement (règle namespace). Ce sont de **vrais paramètres runtime**
— jamais dérivés d'un graphe (les nodes `PerTrackDepth` lisent les
depths, les canaux sont émis en OSC en sortie).

Les courbes **`pos.x` / `pos.y` / `pos.z`** écrivent une
`manual_position` au tick — trajectoire authored, le geste que la
conduite ne peut pas reproduire. Les axes sans courbe gardent la
position courante (manual_position si posée, sinon dernière émise) —
takeover partiel sans saut. Fin de courbe = **hold** : la dernière
valeur écrite persiste comme une position manuelle posée à la main
(un clip `manualClear` la relâche).

**Partition courbes-seules** : le transport joue dès qu'il y a du
contenu (clip OU courbe non vide) et vit jusqu'au **dernier keyframe**
— une prise qui n'est qu'une trajectoire enregistrée joue sans aucun
clip, et la queue d'une courbe au-delà du dernier clip continue
d'écrire.

### Lane OSC — orchestration externe

La lane `osc` fait du score le chef d'orchestre du **show entier**,
pas seulement du spatial : ses clips émettent des messages OSC
arbitraires vers le matériel externe (lumières, vidéo, consoles,
autres machines). Clip instantané édité dans le panneau `clip` (zone haute) :

- `addr` — l'adresse OSC (`/light/go`, `/video/cue/12`…)
- `args` — mini-langage à tokens : `42` → int, `1.5` → float,
  `"texte"`/`'texte'` → string, `true`/`false` → bool
- `target` — cible override `host:port` ; vide = la sortie OSC du
  show (le renderer spatial)

Au tir, le backend encode le paquet (`rosc`) et l'émet en UDP,
fire-and-forget comme le reste du scheduler. **Gardes** : `osc_armed`
(dry-run = rien ne part), et les adresses `/stagespace/*` pointées
vers notre propre port d'entrée sont refusées — un clip qui
re-déclencherait le show-control bouclerait (footgun, pas feature).
Adresse vide → clip sauté (`validateScore` le signale en erreur,
adresse sans `/` ou cible malformée en avertissement).

#### Automation OSC — les sous-pistes continues (implémenté 2026-12, branche dev)

Les ponctuels ne disent que des impulsions. L'automation est le
versant **continu** de la lane : des **sous-pistes keyframées**, une
par adresse, évaluées au tick du scheduler (~20 Hz) comme tous les
autres scopes de courbes et émises en OSC **delta-filtré** — un
paquet ne part que si la valeur wire a changé ou si le heartbeat ~1 s
est dû (un récepteur redémarré retrouve l'état tenu — même doctrine
que le delta-send positions). Un plateau de courbe ne coûte donc
rien ; une rampe suit au tick. Le delta est comparé **après
formatage** : une rampe lente en `int` ne répète pas les valeurs
inchangées par l'arrondi.

**Modèle** — `oscCurves : adresse → { target?, valueType, min?, max?,
keyframes }` dans le document. La clé est l'adresse seule (mono-arg)
au format extensible `/addr#idx` : le jour du multi-arg, l'assemblage
par index se branche sans migration. La courbe EST la sous-piste —
l'effacer supprime la sous-piste entière. End-mode clé `osc:<adresse>`
(hold/release comme les autres lanes).

**Typage par sous-piste** — choisi à la création, éditable ; il
détermine le formatage wire du f64 samplé :

| `valueType` | wire | mécanique |
|---|---|---|
| `float` (défaut) | f32 | continu canonique — les récepteurs stricts n'implémentent souvent pas f64 |
| `int` | i32 | arrondi à l'émission — grandMA/Resolume exigent des int stricts |
| `bool` | bool | seuil à 0.5 — sensé avec l'interpolation step |

String/blob/timetag ne sont **pas automatisables par nature** — pas
de continu — ils restent du domaine ponctuel. Note de cohabitation :
les ponctuels gardent leurs types historiques (f64/i64) — les deux
mondos vivent sur des adresses distinctes.

**Plage d'édition** — `min`/`max` bornent l'éditeur de courbe (le
clamp est éditorial, l'émission n'est jamais clampée) : défaut 0–1,
int 0–255 ; un volume en dB −60/+12 ou une fréquence se règlent par
sous-piste.

**Création et édition** — lane OSC sélectionnée : champ de saisie de
l'adresse (+ sélecteur de typage) dans la colonne paramètres, Enter
crée la sous-piste. Rangée par adresse ; strip de métadonnées au-
dessus de l'éditeur (typage, plage, cible `host:port` — vide = sortie
OSC du show, suppression). L'éditeur de courbe est celui de toutes
les lanes — keyframes, bezier, snapping, marquee, end-mode. Le
dopesheet collecte les rangées `lc:osc:<adresse>` ; la lane timeline
montre l'aperçu-points. Undo granulaire courbe + undo document des
métadonnées, couverts comme partout.

**Gardes et doctrine** — mêmes règles que le ponctuel : `osc_armed`
(dry-run = silence total, la partition tourne), refus du loopback
`/stagespace/*` vers notre port d'entrée. Maître seul (doctrine S4) ;
le filtre delta est thread-local — un seek/play recrée le thread et
tout se ré-annonce, ce qui est la sémantique voulue (le récepteur
retrouve l'état à la nouvelle position). Lane mutée → automations et
ponctuels silencieux au même geste. Pas de rec : aucun verbe live
n'émet d'OSC — l'automation est de l'authoring pur, comme toutes les
courbes.

### Lane CONDUCTOR — événements gestuels & contrôle

À côté des barrières (`cue`, `stopAll`, `panic`), la lane conductor
porte les **événements one-shot** d'opérateur — mêmes chemins backend
que les commandes OSC `/stagespace/*` (le score est un contrôleur de
plus, pas un runtime parallèle) :

| Clip | Effet au tir | Cibles |
|---|---|---|
| `gesture` | `gesture(name, strength)` — impulsion balistique explode/converge/orbit/front | tous les objets émis |
| `throw` | `throw_object(obj, vel)` par objet | couverture |
| `park` | `park_object` — fige + exempte des recalls | couverture |
| `unpark` | `unpark_object` par objet | couverture |
| `manualClear` | `clear_manual_position` par objet | couverture |
| `attention` | `attention_focus(1er couvert)` ; couverture suivie (aucune cible) → `attention_release` | couverture |

**Couverture = cible** : pour ces clips, `trackIds` n'est pas un
blast radius visuel mais la liste sémantique des objets visés —
`undefined` (suivi) = tout le patch à l'instant du play ; une liste
gelée = ces objets ; les lanes objet mutées excluent leurs cibles
(« lane mutée = le score n'y touche pas »). Les cibles sont
**toujours matérialisées** à la résolution — jamais un `objects: []`
que le backend lirait « clear global » : une couverture entièrement
mutée saute le clip (exception `attention` : couverture suivie →
`release` explicite, la forme « tout » du contrôle). Le mute de la
lane conductor saute tout l'événementiel. `strength`/`vel` s'éditent dans le panneau `clip`.

**Panic tue le transport** : `panic` (opérateur Esc, OSC
`/stagespace/panic`, ou clip `panic` du score) invalide la
génération de la timeline — le scheduler meurt, rien ne peut
re-tirer après un arrêt d'urgence. `stopAll` (`honor_end_mode`) ne
touche PAS le transport : un clip stopAll du score ne se suicide
pas, le score reste souverain de sa composition.

**Actions live — le score appuie sur le bouton** : les verbes de
l'opérateur qui n'ont pas de chemin backend direct vivent dans les
`do*` frontend. Le payload `LiveAction { name, arg }` re-émet
`score-live-action` vers l'UI, dispatchée vers les mêmes fonctions
que le show-control OSC :

| Clip | Action | Vocabulaire |
|---|---|---|
| `soundcheck` | sonde cyclique par objet (`start`/`stop`/`next`/`prev`, éditable) | `/stagespace/soundcheck` |
| `solo` | coupe les autres slots jouants puis joue le slot `n` (oscIndex) | `/stagespace/solo` |
| `unsolo` | rejoue les slots stoppés par le dernier solo | `/stagespace/unsolo` |
| `view` | bascule la surface opérateur (atelier/conduite/jeu/score) | `/stagespace/view` |
| `cueArm` | arme une cue sans la tirer (`cueId` → `cue_number` à la résolution) | `/stagespace/cue/arm` |
| `cueGo` | tire la cue armée (ou la suivante) | `/stagespace/cue/go` |

Ces clips vivent sur la lane **conductor** (mute = skip). `cueArm`
d'une cue supprimée saute honnêtement (`validateScore` erreur) ;
`solo` sans slot à l'oscIndex demandé est warné.

**Jeu — progression read-only** : la top bar de la surface Jeu
affiche `ScoreProgress` (curseur animé `▶ mm:ss / total`, barre de
progression, prochains événements façon « next cue », ⟳ si loop) —
l'opérateur voit l'avancement de la partition sans pouvoir l'éditer.

## Transport — sémantiques professionnelles

Le transport partage **une seule machine de rebase** —
`spawn_score_thread` + `kill_score_moves` + le miroir `tl.active`
(move_id → clip_id, lanes, fade, courbe) publié par le scheduler à
chaque événement :

- **`score_timeline_stop`** = le stop des autres modes : les moves
  `sc-*` sont désactivés selon leurs **fades et end_mode déclarés**
  (`honor_end_mode` — un `hold` écrit sa position tenue). Les moves
  opérateur ne sont jamais touchés (dual authority).
- **`score_timeline_seek` en lecture** = scrub : tous les moves
  score sont coupés net (fade 0, ids libérés), le scheduler repart
  au nouveau curseur — les clips chevauchant le point d'arrivée
  repartent avec leur offset de spanning. Arrêté : simple rebase.
- **`score_timeline_update`** = hot-swap de la partition **pendant
  la lecture** (édition live débouncée côté frontend). Le frontend
  calcule `dead_clip_ids` (clip.id disparu ou JSON modifié —
  `ScoreClip` est Deserialize-only) ; le backend coupe net les
  moves des clips morts et **hérite les moves des clips inchangés**
  via `tl.active` → pas de coupure audible. Les `EndMove` et les
  courbes des moves hérités continuent normalement.
- **`score_timeline_set_loop`** est live-safe : le scheduler relit
  `loop_region` à chaque événement — un changement s'applique dès
  le prochain événement/wrap, sans respawn.
- **`score_timeline_load`** = reset complet : stop + kill net des
  moves score + curseur à 0.

**Horloge virtuelle accumulative** (`VirtualClock`, runtime) — le
temps du move est `phase += dt × effective_speed` (vitesse = taux),
plus `t_real × speed` (vitesse = warp). Conséquences : le fader
speed et les courbes `speed` clip-scoped produisent un vrai
accelerando/ritardando continu (plus de téléportation ni de
rewind quand la courbe descend), `speed = 0` suspend le temps du
move, `speed < 0` rembobine progressivement puis tient à 0, la fin
oneshot (`phase ≥ duration`) est monotone et la parité pingpong
reste continue. L'`offset` (seek TC, spanning) reste additif —
c'est lui le scrub, pas le fader speed.

## Recorder — le séquenceur enregistre aussi

`doRehearsal record/stop` capture le busking (mêmes `do*` que
l'opérateur et l'OSC — Conduite, Jeu, GUI) en entrées horodatées
enrichies de **refs typées** (`RecRef` : slotId/cueId/trackIds/
positions résolus à l'enregistrement). Au stop, `recordingToScore`
matérialise la prise en clips + courbes **éditables** :

- `doSlot`/`doSlotStop` s'apparient en clips bornés ; `doGo`/`doSolo`
  = stop-all + play ; panic/stop/cue Full ferment les clips ouverts ;
  la fin de prise ferme le reste au dernier événement.
- Positions → courbes **`pos.x/y/z`** des lanes objet : un drag
  enregistré devient une trajectoire keyframée éditable (pas un clip
  figé) ; un placement isolé = un point constant. Macros → courbes
  GLOBALFX (linéaires) ; `spatial` → courbe SPATIALFX (`spatial` =
  compresseur global, même chemin que `/stagespace/spatial`).
- Actions non convertibles (trackpos, config…) → `skipped` remonté
  à l'opérateur — jamais perdu silencieusement.
- La lecture score ne se ré-enregistre pas elle-même : la capture vit
  dans la couche action (`doXxx`), la lecture passe par le store —
  seul le geste opérateur entre dans la prise.

Explicitement **non matérialisé** — rapporté à l'opérateur (toast +
`skipped`), jamais silencieusement perdu : `osc_mappings` (table
OSC-IN — config système, cas d'usage timeline discutable), `graph`
(legacy, quand `moves[]` est vide). La cue les conserve. Un clip cue
dont rien n'est matérialisable est **conservé**, pas effacé.
Modèle du clip imbriqué de DAW : référence vivante par défaut, flatten
quand on veut éditer l'intérieur — jamais l'inverse.

### Punch-in unifié — le transport EST le magnétophone (implémenté 2026-12)

Le modèle historique à deux modes (append en fin +500 ms / overdub à
la position de lecture) est **abandonné** au profit du modèle
magnétophone/DAW unifié — l'enregistrement est un **état du
transport**, pas une couche détachée :

- **La prise se matérialise toujours là où était le curseur au moment
  du rec** — « append en fin » n'est plus un mode : c'est un curseur
  parqué en fin de partition, un geste opérateur, pas une logique
  cachée. L'ancre est lue sur le curseur **live** interpolé
  (`liveMasterCursorMs`) — le `cursorMs` du store, rafraîchi seulement
  aux events, serait stale de plusieurs secondes en lecture continue.
- **Transport arrêté + rec → le transport roule depuis le curseur**,
  même sur partition vide : le flag runtime `rolling` (jamais
  sérialisé — session, pas document) lève le garde « partition vide »
  des deux étages (commande play ET spawn interne — les deux doivent
  rester en phase, la désynchronisation a été le bug live inaugural)
  et fait survivre le scheduler à la fin du contenu ; retombé, la mort
  naturelle reprend.
- **Le canvas de la timeline grandit devant le curseur** pendant la
  prise (bonds de +5 s quand le curseur approche à 2 s du bord) —
  sinon le playhead tomberait hors de la timeline rendue exactement
  là où la prise écrit. Mécanisme : heartbeat transport 500 ms émis
  par le scheduler dans la queue rolling (la cadence naturelle des
  events — wrap/mort/panic — ne tire jamais dans le vide) → funnel
  `_setTransport` → extension.
- **⏹ clôt la prise ET arrête le transport** — même geste, même
  finalité. Le bouton rec du transport Score n'a **pas** de ticker
  elapsed propre : la transport clock est l'unique horloge (le ticker
  n'existait que comme pansement du curseur figé — symptôme, pas
  choix).
- Capture matérielle : toute action slot opérateur (pads, transport
  Jeu, tables, inspector, Space) transite par `doSlotById`/
  `doSlotStopById` — un seul point d'instrumentation, gardes partagées
  (`recallBusy` compris). Les slots **preview** (audition sans sortie)
  n'écrivent jamais dans la prise.

Limites assumées, documentées au fil du code : capture horodatée en
wall-clock (un seek, un wrap de boucle ou du varispeed TC en cours de
prise désaligne le matériel capté du curseur visible) ; matérialisation
**additive** — pas de punch-in « replace » de plage, le chevauchement
se nettoie à l'édition.

### REC dans la surface Jeu — ré-évaluation design (2026-12-15, en discussion)

**La demande** : un bouton rec score directement dans la surface Jeu —
c'est là que se joue ce qui doit être enregistré.

**L'argument de fond est solide.** Le punch-in est une décision
*musicale* — elle se prend en réaction à ce qui sonne MAINTENANT.
Le flux actuel (Jeu → surface Score → ⏺ → retour Jeu) coûte deux
changements de surface et quelques secondes au pire moment possible :
l'instant de la décision. Quand l'opérateur est de retour dans Jeu,
le moment est passé.

**Analyse des dangers — honnête :**

1. **Stop accidentel** — bénin : la prise se matérialise tronquée,
   le modèle est additif, rien n'est détruit, on re-punch. La décision
   historique « l'indicateur ne stoppe jamais » datait de quand il
   était une information *passive* ; s'il devient un contrôle
   *délibéré*, le toggle est le modèle magnétophone standard — un
   bouton, une fonction, pas de confusion modale.
2. **Start accidentel** — le vrai point : le punch-in LANCE le
   transport score. Sur partition vide : sans conséquence. Sur
   partition chargée : output-affecting — des clips peuvent tirer.
   Mais c'est intrinsèque au modèle punch-in, pas au placement du
   bouton : le même accident existe depuis la surface Score. La
   mitigation est la discipline de placement (petit bouton, hors des
   zones d'action panique) et la connaissance du contrat par
   l'opérateur — rec = le transport roule.
3. **L'invisibilité de l'ancre dans Jeu** — dans Score, on voit où la
   prise atterrit ; dans Jeu, non. Pour le flux busking courant
   (partition fraîche, curseur à 0 ou parqué en fin) le modèle fait
   automatiquement ce qu'il faut ; pour l'overdub de précision, le
   positionnement du curseur reste de toute façon un geste de surface
   Score. Les deux surfaces sont complémentaires, pas concurrentes.

**Orientation validée et implémentée** (2026-12-15) — après analyse
systémique exhaustive qui a d'abord déterré quatre trous structurels,
réparés AVANT le bouton (leur portée dépassait la question du
placement) :

**T1 — le STOP du transport contournait le recorder.** Les trois
chemins opérateur (bouton transport, menu Show, Space en surface
Score) appelaient `stopScore()` nu : pendant une prise, le transport
s'arrêtait mais la capture continuait en wall-clock — la
matérialisation projetait du temps mort, corruption silencieuse de la
prise par le bouton le plus basique du transport. Tous passent
maintenant par `doScoreTransportToggle` — le chemin canonique qui
honore le contrat magnétophone (stopper en enregistrement clôt la
prise, même geste même finalité).

**T2/T3 — la prise avait un problème d'ownership.** `doRehearsal`
était la seule action live sans `routeDetached` : un punch depuis la
fenêtre run détachée armait la capture dans la fenêtre où rien ne
s'exécute — prise vide silencieuse, indicateur pulsant quand même.
La doctrine des actions show est maintenant appliquée à la prise :
**la fenêtre principale est propriétaire unique** (l'exécution des
actions y transite déjà — la capture vit au même endroit), les
détachées forwardent le punch (`rehearsal:<action>` sur le fil
conduite) et affichent l'état synchronisé (`recorder:state` aux
transitions + heartbeat 500 ms — elapsed et compteur exacts, la
propriétaire ne se ré-écoute jamais). Limite honnête documentée :
les remotes navigateur exécutent localement par nature — en
multi-instance navigateur, chaque console porte sa propre prise
(cohérent avec le modèle d'exécution, à connaître).

**T5 — show load pendant une prise.** Le load remplace les slots/cues
que les entries accumulées référencent (refs vivantes) — la
matérialisation aurait écrit des refs mortes dans le nouveau show.
Refus net au point de convergence (`loadShowEnvelope` — couvre menu,
OSC, new show, sync) avec toast clair, NACK compris pour le
contrôleur OSC. L'opérateur clôt la prise d'abord.

**Le bouton lui-même** :

- L'indicateur est devenu un **contrôle toggle persistant** — ⏺ dimmé
  au repos (découvrable), rouge pulsant pendant la prise avec
  **elapsed et compteur d'actions captées**. Le compteur répond à
  l'aveuglement de la prise hors Score : en Jeu il n'y a pas de
  curseur qui déroule, l'argument « elapsed = pansement symptomatique
  » ne s'y applique pas — sans lui, le premier feedback était le
  toast de matérialisation, trop tard pour réagir.
- **Punch-out découplé dans Jeu** (`stop-live`) — l'arbitrage central
  de l'analyse : le couplage magnétophone « stopper la prise arrête
  le transport » est un modèle de studio qui suppose l'opérateur
  devant la bobine. En Jeu ce couplage est invisible — arrêter de
  capter y arrêterait les clips de la partition en cours, la scène
  changerait sans avoir été voulue. Le punch-out Jeu clôt la prise
  et matérialise, le transport roule, le rolling de soutien est
  désarmé (la partition retrouve sa physique — sur busking de
  partition fraîche le transport s'arrête naturellement là où la
  prise s'est matérialisée, prêt pour le punch suivant). La surface
  Score garde le couplage magnétophone — les deux comportements sont
  contextuels, pas contradictoires : studio là où la bobine est
  visible, live là où la musique ne doit jamais s'arrêter pour une
  raison d'enregistrement.
- Placement : la zone indicateur près du readout CUE — inchangé,
  c'était déjà le locus de l'état d'enregistrement.

**Questions ouvertes** :

- Symétrie **Conduite** (les recalls de cues y sont capturables, même
  argument) — hors scope initial, à réévaluer à l'usage.
- Raccourci clavier du punch — la touche est encore plus rapide que
  le bouton pour une décision d'instant ; non tranché.
- **Horizon documenté** : la vérité profonde du live est que la
  décision de capturer vient souvent APRÈS le moment (« c'était bien
  — si seulement je l'avais enregistré »). Le punch-in ne peut pas
  servir ça. Une **capture rétroactive** — ring buffer des dernières
  N minutes d'actions (déjà typées et cheap — ce ne sont pas des
  signaux) matérialisable a posteriori — est la vraie réponse de la
  capture de performance ; elle résoudrait aussi la volatilité de la
  prise (crash = perte intégrale aujourd'hui) par construction, et
  changerait la nature du bouton : REC deviendrait une confirmation
  a posteriori plutôt qu'un pari sur l'avenir. Feature séparée à
  étudier.
- Capture wall-clock vs score-time : seeks, wraps de boucle et
  varispeed TC en cours de prise désalignent le matériel capté du
  curseur visible (limite assumée — l'horodatage en score-time est
  envisageable puisque `liveMasterCursorMs` est accessible à la
  couche action, au prix de la gestion des discontinuités).

### Write-through recording — l'architecture cible du REC (2026-12-15, arbitrée)

L'audit expectation-first du 15 déc (et le roadtrip qui l'a motivé) a
mis le doigt sur le fait que la matérialisation différée au punch-out
est la source structurelle des deux failles majeures du recorder.
L'orientation arbitrée : **la timeline se peuple DES ÉVÉNEMENTS
PENDANT la prise, pas au punch-out** — écriture directe, pas capture-
puis-projection.

#### Pourquoi — trois propriétés que le write-through dissout structurellement

1. **T7 dissous par construction, pas par patch.** Le problème wall-
   clock n'existait que parce que la matérialisation différée tentait
   de *reconstruire* après coup la position score-time — impossible à
   travers wrap/seek/varispeed. En écriture directe chaque action est
   estampillée du curseur score-time À L'INSTANT où elle arrive
   (`liveMasterCursorMs`, déjà interpolé) — il n'y a plus rien à
   reconstruire. Un geste joué à la position X de la boucle s'écrit à
   la position X, point — boucle, seek et TC compris.
2. **La volatilité se dissout largement.** Le document score EST la
   persistence : chaque action y atterrit immédiatement, la sync la
   pousse au backend dans la foulée — un crash ne perd plus que les
   dernières fractions de seconde, pas la prise intégrale.
3. **Bonus musical : le live-looping véritable.** Sur une boucle, au
   second passage tu entends ce que tu as écrit au premier — le
   paradigme pédale de loop, qui est l'usage musical naturel d'un
   enregistreur dans un séquenceur bouclé. La matérialisation différée
   ne pourra jamais le faire : rien n'existait avant le punch-out.

**L'infrastructure est déjà en production** : `useScoreTape` hot-swappe
toute mutation du document vers le backend qui joue
(`score_timeline_update` — les clips inchangés survivent). Le write-
through est le même chemin d'écriture, déclenché par les actions
opérateur au lieu des drags éditeur. Tranche bornée, pas refonte.

#### La contrainte anti-usine-à-gaz : un seul mode, une seule règle invisible

PAS de modes d'enregistrement au lancement. Le cas « je refais ce
passage raté » est un cas de composition — il a déjà sa réponse dans
l'éditeur de score (éditable en live via hot-swap). Un mode Replace en
performance serait destructeur par nature ; s'il s'avère nécessaire à
l'usage, il viendra plus tard avec sémantique d'effacement live (on
entend le trou qu'on punch — sinon la promesse est rompue PENDANT la
prise). Ne pas le construire préventivement, c'est précisément ne pas
construire l'usine à gaz.

**L'analyse des events concurrents** (existant vs enregistré) :

- *Cas 1 — contenu différent, tracks différentes* : superposition pure,
  trivial, rien à faire.
- *Cas 2 — contenu différent, tracks partagées* : le combat runtime
  (bump/crossfade) pendant la prise est le même qu'à la relecture —
  cohérent avec la promesse, rien à faire.
- *Cas 3 — MÊME slot re-joué à l'unisson de sa copie* : le geste le plus
  naturel du monde (jouer AVEC la boucle). L'analogie pédale de loop
  casse exactement ici : chez elle les couches sont des streams audio
  indépendants et l'empilement épaissit ; ici les instances rivales
  pilotent les MÊMES objets avec des départs à quelques ms d'écart —
  flam, bouillie géométrique à chaque passage. L'opérateur n'a jamais
  voulu dupliquer : il jouait avec la boucle.

**La règle invisible — dedup d'unisson** : re-frapper le même slot dans
une fenêtre de tolérance (~200 ms) d'un clip existant du même slot =
renforcement, pas duplication — no-op d'écriture. Une règle, pas un
mode : invisible, jamais configurée, elle encode exactement l'intuition
musicale. Sans elle l'additif s'auto-détruit en trois passages ; avec
elle l'opérateur accompagne sa boucle en confiance.

**Fait runtime à établir avant implémentation** : que se passe-t-il
aujourd'hui quand on déclenche manuellement un slot dont une instance
clip est déjà en jeu — coexistence, bump, ou skip ? La réponse détermine
le reste du besoin dedup et la sémantique d'adoption (le clip qui
spawne face au move manuel encore vivant).

#### Le test de la page de manuel — le design est racontable

La preuve que « un seul mode + une règle invisible » est le bon niveau
de complexité : la page utilisateur se tient en huit phrases sans un
seul concept technique. « Enregistrer ce que tu joues : tant qu'il est
rouge, ce que tu joues s'écrit dans la partition à l'endroit exact où
tu l'entends. La règle d'or : ce que tu entends est ce qui s'écrit. Tu
peux jouer AVEC la boucle sans la doubler. Enregistrer n'efface jamais
rien. Arrêter d'enregistrer n'arrête pas la musique. Raté ? Ctrl+Z,
la prise disparaît d'un coup ; un détail à corriger, la timeline
s'édite directement, même pendant la lecture. » Si la page avait eu
besoin d'un paragraphe « choisissez votre mode », le design se serait
dénoncé lui-même.

#### « Tous les gestes comptent » — le vocabulaire de capture complet

L'attendu utilisateur est absolu : une courbe d'automation des params
bougés pendant la prise DOIT s'écrire — c'est le comportement de base
de tout outil musical, pas un luxe. État des lieux :

- *Déjà capté* : positions manuelles (courbes pos.x/y/z — un drag
  devient une trajectoire lisse éditable), compresseur spatial, macros
  via OSC/conduite, tout le vocabulaire de déclenchement (slots, GO,
  cues avec sémantique Full/Tracking, panic, stop-all, park, throw,
  gestes composés).
- *Trou 1 — bypass macros* : les panneaux macros (Global Transform,
  toolbar viewer 3D) appellent `setMacros` directement — même classe
  de trou que le GO-souris (fermé le 15 déc). À router par la couche
  action.
- *Trou 2 — modulation nommée* : aucun chemin de capture.
- *Trou 3 — params de nodes, le trou de fond* : toucher un param dans
  l'onglet Params de Jeu est aujourd'hui de la LUTHERIE EN DIRECT —
  `updateNodeData` édite la définition du slot, la nouvelle valeur
  devient la base permanente de l'instrument. Il n'existe pas de plan
  performance pour les params. « Enregistrer l'automation » suppose
  donc d'abord d'inventer le geste, puis de le capter.

**Le substrat de lecture est déjà complet** : les courbes de clip
ciblent `param:<node_id>:<key>` (côté backend score/curves.rs), en
valeurs absolues, résolues au fire sur le canal de deltas
(`base + delta` par slot de param, lock-free, stable à travers les
recompilations via `__fe_id`). Rejouer une automation de param marche
aujourd'hui — personne ne peut encore l'enregistrer.

**Convention latch** — la seule décision, et elle ne fait pas de mode :
à la fin du geste la valeur de base garde la position finale, comme un
potard physique reste où on l'a laissé. Le touch-auto-return, si le
besoin émerge, sera un réglage, pas une architecture.

**La frontière** : la surface captée = les params exposés en surface
Jeu (l'app a déjà dessiné sa surface de performance). L'éditeur nodal
profond reste de la lutherie — non pas parce que capter serait
impossible, mais parce qu'aucun opérateur n'y balaie un param en
performance.

#### Mécanique

- **Transaction undo** : une prise = une unité d'undo. Les écritures de
  la prise groupées en une transaction ouverte au punch-in, fermée au
  punch-out. Jeter une prise = Ctrl+Z — plus découvrable que n'importe
  quel geste de discard dédié (que le modèle magnétophone n'a jamais eu).
- **Le buffer capture ne meurt pas, il change de rôle** : de zone de
  staging il devient journal de transaction (undo) — et future matière
  du ring buffer rétroactif.
- **Le punch-out devient trivial** : fermer les clips ouverts (durées),
  clore la transaction. Plus de cliff de matérialisation.
- **Courbes streamées** : append incrémental de keyframes pendant le
  geste (le hot-swap est débouncé) ou finalisation en fin de geste —
  les deux marchent, à trancher à l'implémentation.
- **La capture rétroactive repositionnée** : non pas opposée mais
  complémentaire — le punch-in est write-through intentionnel ; le ring
  reste le filet volatil jusqu'à « garde ça ». Les deux partagent le
  même primitif : l'estampille score-time à l'instant de l'action.

#### Séquence de migration — état d'avancement (15 déc, tranche 1 livrée)

1. ✅ Fait runtime double-trigger établi — **coexistence** : ids manuels
   `mv-<ts>` uniques, ids clip `sc-<clip>[-cycle]` disjoints, aucun
   bump ni skip ; les pads ne reflètent jamais les instances clip.
   Découverte décisive en passant : un clip à cheval du curseur spawn
   **avec offset** (`Ev::Fire(i, k, seek - fire_at)`) — phase-aligné,
   donc la passation peut être seamless pour un moteur déterministe.
2. ✅ Estampille score-time — chaque action captée écrit au curseur
   `liveMasterCursorMs()` de l'instant du geste ; l'horodatage mural
   ne sert plus qu'au journal (`writeThroughTake.ts`).
3. ✅ Write-through — les actions écrivent clips/courbes au fil de la
   prise, la timeline se peuple pendant le jeu, le hot-swap existant
   propage. 10 tests `writeThroughTake.test.ts` ; les 12 tests
   historiques de la matérialisation différée passent tels quels —
   l'état final est identique, ils deviennent tests d'équivalence.
4. ✅ Dedup d'unisson — règle invisible, 200ms, linéaire ET circulaire
   dans la boucle armée ; porte sur toute la partition (préexistants
   et prise en cours, un seul mécanisme).
5. ✅ Transaction undo — suspension de la capture undo document+courbes
   pendant la prise, snapshot pré-prise poussé au punch-in : Ctrl+Z
   retire la prise entière d'un coup. Punch-out = clôture, la
   matérialisation différée est retirée (le convertisseur
   `recordingToScore` survivra pour le ring rétroactif).
6. ✅ Vocabulaire étendu — tranche 2 livrée (15 déc) :
   - *Trou 1 réparé* — le bypass macros ET le bypass drag 3D (découvert
     en cours de route, même famille : `useInputSpine` invoquait
     `set_manual_position` directement) passent par la couche action :
     `doMacroStream` / `doPositionStream` — capture write-through +
     pacing possédé par l'action, plus de double vérité. 7 tests
     `gestureStreaming.test.ts`. Bonus : l'ancre de tenue — deux gestes
     séparés par un trou n'interpolent plus une dérive fantôme (la
     valeur tient — latch naturel — la courbe le dit).
   - *Trou 2 fermé* — modulation nommée captée : l'édition live d'une
     règle (ModulationInspector) écrit les champs automatisables
     scale/offset/min/max en keyframes `mod:<src>><ch>[@<obj>][#<n>]:<field>`
     sur SPATIALFX — clés sémantiques stables, formes canoniques
     `from_str` du playback. 8 tests `modulationCapture.test.ts`.
     Limites : min/max null (borne retirée) inexprimable dans une
     courbe {t,v} ; l'identité (name/source/channel/object) reste de
     la lutherie non captée.
   - *Trou 3 fermé* — params-gestes captés : le balayage d'un param
     dans le drawer Params de Jeu passe par `doParamGesture` — capture
     en courbe `param:<node_id>:<key>` DANS le clip ouvert du slot
     (temps relatifs au clip, valeurs absolues) + exécution par le
     chemin lutherie existant (updateNodeData — le latch est le
     comportement natif : la base garde la valeur finale). La frontière
     est dessinée par l'appelant : la surface Jeu capture, l'Inspector
     Edit de l'atelier reste lutherie pure. 7 tests `paramGesture.test.ts`.

**Arbitrages de la tranche 2** (décisions d'implémentation) :

- *Le plan performance des params n'est pas encore inventé* — le
  balayage live passe toujours par le hot-swap recompile débouncé
  (status quo que les opérateurs vivent déjà). La capture, elle, écrit
  l'intention absolue — la RELECTURE est lisse par construction
  (deltas per-frame). Reste à faire : le canal deltas en live
  (`param_deltas` du runtime exposé par IPC) pour que le geste live
  soit aussi lisse que sa relecture — la promesse « ce que tu entends
  est ce qui s'écrit » n'est qu'approchée pendant le balayage.
- *Overdub sur clip préexistant non capté* — le sweep d'un slot joué
  par un clip des passages précédents (pas rouvert dans la prise) est
  audible mais non écrit : la cible serait ambiguë (quelle instance ?)
  et modifier du matériau préexistant demande sa propre sémantique.
  Incrément futur — c'est le workflow looping central, à faire.
- *Zones* — même famille que les modulations (inspecteur live, clés
  playback `zone:<i>:<field>` existantes) mais non captées : les clés
  sont positionnelles (fragiles) et le drag de centre de zone n'a même
  pas de champ dans le keyspace playback. À arbitrer séparément.

**Limites connues de la tranche 1** (mesurées en validation live bridge) :

- *Les clips ouverts ne se rendent pas dans les lanes* — le rendu de
  l'arrangeur suppose une durée ; pendant la prise le clip existe au
  document (compteur « 1 clip(s) » correct) mais reste invisible
  graphiquement jusqu'à sa fermeture. La promesse « la timeline montre
  la prise qui se forme » n'est donc que partiellement tenue — tranche
  de visualisation à venir (rendu « clip ouvert jusqu'au curseur »).
- *L'undo d'une prise ne tue pas les moves orphelins* si le transport
  est arrêté (le hot-swap ne tire qu'en lecture) — le clip instance
  finit sa course ou meurt au prochain stop/play. Console = override.
- *Les pads ne reflètent pas les instances clip* — après le handover,
  le pad est sombre alors que la voix du slot joue encore (le stop
  reste fonctionnel — complétion vocale implémentée). Un état de pad
  « joué par le score » est l'intégration attendue d'une tranche future.
- *Course au bord de wrap* — un tir manuel <1s avant le fire du clip
  peut élire le mauvais gagnant à l'adoption (v1 réactive frontend).
7. ✅ Adoption — « un même slot ne pilote jamais deux fois le même objet »,
   symétrique newest-wins : l'instance clip supplante le manuel vivant
   (handover seamless), le tir manuel supplante les instances clip
   (console = override, la boucle reprend au passage suivant). v1
   frontend réactive (`scoreClipAdoption.ts`, fade 0.4s) — promotion
   backend atomique possible ultérieurement. Limite connue : la course
   au bord de wrap (tir manuel <1s avant le fire) peut élire le
   mauvais gagnant — acceptable en v1.

#### Cycle de vie des instances — la transience de l'override manuel (acte 14, documenté)

La séquence observée en overdub — « frappe à l'unisson → la musique
continue → au bout du clip existant, silence complet » — est la lecture
exacte de la mécanique, pas une anomalie. Le cycle complet, pas à pas :

1. **Le score joue** — instance `sc-<clip>` du slot S en vol.
2. **La frappe manuelle** (`doSlotById`) — deux effets synchrones :
   `playSlot` pose `slot.movementId` et spawn `mv-*` ;
   `manualSpawnAdoptsClipInstances` fade la voix clip en vol (0.4s).
   **La console est l'override — immédiatement, en plein vol, pas au
   prochain passage** : la voix clip ne finit pas sa phrase.
3. **La règle d'unisson côté écriture** — si la frappe tombe dans la
   tolérance (~200ms) du clip existant, rien ne s'écrit : renforcement,
   pas duplication. Le document reste ce qu'il était.
4. **L'override vit** — l'instance manuelle porte la musique. En
   console pure elle jouerait jusqu'au stop ; ici elle vit dans un
   monde où la partition tourne.
5. **La partition reprend ses voix** — au prochain fire du clip
   (passage de boucle) ou à la réévaluation du hot-swap, une instance
   clip fraîche paraît ; la réconciliation forward fade l'instance
   manuelle. **L'override est transient par construction — borné par
   le prochain fire du clip.** Le geste de renforcement était un
   moment, pas une addition permanente ; s'il doit durer, il doit être
   écrit dans la partition — or la règle d'unisson n'écrit rien
   (c'est son rôle : jouer AVEC la boucle sans l'épaissir).
6. **Le silence observé** — si le clip ne reboucle pas (fin de
   timeline, clip one-shot), la voix clip adoptée meurt à la fin du
   clip et l'instance manuelle a déjà été absorbée : plus rien.
   Cohérent avec la doctrine — le document est la composition, la
   console ne dépose rien en permanence contre lui.

**La course mourante — réparée (acte 14)**. La relecture a révélé un
bug latent dans cette mécanique : l'instance clip reverse-adoptée reste
dans `list_active_moves` pendant tout son fade-out (le retrait backend
n'a lieu qu'à la fin du fade). Sans discrimination, la réconciliation
forward la voyait encore — et elle « adoptait » le tir manuel qui
venait de la supplanter : l'override console mourait à la naissance
dès que le poll tombait dans la fenêtre de 0.4s (la survie observée en
validation était un artefact du temps d'activation, pas une garantie).
Désormais les victimes d'adoption et les voix clip stoppées opérateur
sont marquées (`markFading` — le mécanisme existant né pour les
orphelins) et la direction forward ignore les voix mourantes : **une
voix en fade-out n'a pas d'autorité d'adoption**. Verrous :
`scoreClipAdoption.test.ts` (voix mourante ignorée, voix fraîche
adoptante, marquage des victimes).

## The engine — backend-evaluated

The score is **evaluated inside the merge/runtime at the 60 Hz tick**,
never in JS:

- `ScoreRuntime` holds `cursor_t` (score clock), active clips, and
  evaluates automation curves each tick → writes macro values, manual
  positions, modulation params exactly like OSC-IN would (same command
  paths → same validation, same merge inputs).
- Clip boundaries emit the same commands the operator/OSC would send
  (`activate_move`, `cue/recall`, `slot/stop`…) — the score is *another
  controller*, not a parallel runtime.
- Commands: `score_timeline_load`, `score_timeline_play`,
  `score_timeline_stop`, `score_timeline_seek`, `score_timeline_set_loop`,
  `score_timeline_update` (hot-swap), `score_timeline_state`;
  state emitted as `score-timeline` events (cursor, playing, loop) →
  webview is a view, not the clock.
- TC chase: `cursor_t` can be *driven* by incoming timecode (existing
  `/stagespace/timecode/chase` machinery) — the score becomes the
  SMPTE-synced master plan of the show.
- Determinism: same input score + same t ⇒ same output; replay/tests
  can step the clock.

Conduite relationship: a `cues` track recalls cues at timestamps —
Conduite remains the *manual recovery* surface when the show deviates.
The score is the written plan; the console is the override.

## Surface

Fourth surface `SCORE` (`Atelier | Jeu | Score | Conduite`?) — a
composition mode, not a move-editing tool. Deux zones (décision de
design 2026-11-23) :

### Zone basse — la timeline à pistes

- Ruler + TC readout, transport cluster (play/pause/seek/loop, chase)
- **Les pistes SONT les objets** (implémenté S3) — une piste par
  `track_id` patché, **dérivées de la config** (pas des entités
  persistées — le doc ne stocke que leurs overrides mute/mode dans
  `laneStates`) **+ une piste "master"** pour tout ce qui s'applique
  à l'ensemble :
  - Master : courbes de macros globales (speed, scale, shift_xyz,
    yaw/pitch/roll, radius_scale, height_offset — merge,
    `/stagespace/macro`), markers stop/panic, à terme gestures,
    spatial k, attention.
  - Pistes objets : les clips move/cue qui les pilotent (copies
    liées — voir ci-dessous), à terme position manuelle (x/y/z
    courbes), park windows, throw/impulsions.
  - Une piste dont le `track_id` n'est plus patché mais qu'un clip
    couvre → **piste fantôme** (⚠, le clip y est muet).
- **Terminologie** : « piste » (pas « track » — collision avec les
  `/track/N` OSC) et « clip » pour les blocs posés sur les pistes.
  Renommage `ScoreTrack` → `ScoreLane` envisagé tant que la feature
  est jeune.
- **Clips superposés sur une piste** — `lane_mode` par piste :
  - `stacked` (pistes objets) : deux clips qui se chevauchent = deux
    moves simultanés dont les sorties se composent dans le merge —
    le chevauchement est une intention, la piste grandit
    verticalement (style éditeur vidéo / take lanes).
  - `exclusive` (cues, markers, master) : last-wins, le modèle
    console actuel — deux recalls simultanés ne veulent rien dire.
- **Couleur propre par type de clip** (slot / cue / marker / gesture /
  automation) + état visuel : clip « orphelin » (slotId/cueId
  supprimé) signalé en édition (hachuré/bord rouge), pas seulement
  en toast au play — `scoreResolve` remonte déjà ces erreurs.
- **Fades visibles dans le clip** (poignées triangulaires aux bords,
  comme un séquenceur A/V) : `fade_in_ms`/`fade_out_ms` clip-local
  optionnels (`None` = hérite du slot). Le chevauchement des fades
  entre deux clips consécutifs est un crossfade réel — l'ancien
  move s'éteint en fade pendant que le nouveau spawne. Fade shapes
  (lin/log/S) plus tard via `fade_shape`.
- ~~"record to score"~~ → **livré** : le recorder capture le busking
  en refs typées puis matérialise clips/courbes dans la partition
  (voir §Recorder — supersedes the old rehearsal tape, supprimée).

#### Règle, transport & repères (livré — interactions séquenceur)

La règle est une surface d'interaction complète, pas un affichage :

- **Graduation adaptative** — majeures labellisées (~80-160 px) +
  mineures, l'espacement suit le zoom (`rulerTicks`).
- **Scrub** — drag sur la règle = seeks répétés (throttle ~30 ms),
  **y compris en lecture** : `score_timeline_seek` rebase le
  transport backend en vol.
- **Région de boucle interactive** — poignées de bornes (ew-resize)
  et corps translatable, snap de grille ; les champs `de`/`à` du
  transport restent synchronisés avec les drags.
- **Marqueurs** (`markers[]` dans le doc, persistés `.hfg`) —
  repères nommés `M1`, `M2`… : `M` pose au curseur, drag déplace,
  clic droit → renommer (inline) / supprimer ; `,`/`.` ou les
  boutons `⏮`/`⏭` du transport naviguent au marqueur
  précédent/suivant.
- **Snap configurable** — `snapMs` dans le store (persisté,
  sélecteur transport `libre`→`1 s`) — alimente le drag des clips,
  fades, marqueurs, bornes de loop **et** le dopesheet.
- **Follow** — auto-scroll du playhead en lecture (page-flip :
  ré-ancre à ~20 % du bord quand le curseur sort du champ,
  persisté localStorage).
- **Clavier** (surface score, hors saisie) — `Home`/`End` bornes
  de partition, `←`/`→` nudge au pas de snap (`Shift` ×10), `L`
  toggle loop pleine partition, `I`/`O` bornes de boucle au
  curseur, `M` marqueur, `,`/`.` navigation, `S` split du clip
  sélectionné, `Delete`/`Backspace` suppression.

**Formations multi-objets — tranché (copies liées)** : un clip porte
sa **couverture** (`clip.trackIds` — les track-objets qu'il pilote)
et se rend **en copie liée sur chaque piste couverte** : une seule
entité clip, éditer un exemplaire (déplacer, fades, courbes) édite
tous les rendus. Sémantiques :

- **Slot** : la couverture est l'**assignation effective** du move —
  par défaut **suivie en live** (`trackIds` absent → dérivée de
  `slot.trackIds` à chaque rendu/play : une réassignation dans
  l'Atelier se propage au score automatiquement). Le panneau `clip` peut
  **geler** la couverture (toggle ⇄ → `trackIds` explicite = override
  local du clip : retirer un objet filtre les `osc_ids`/
  `track_indices` du spawn, en ajouter un étend le move). Le toggle
  ramène au mode suivi — la synchronisation avec les autres modes
  reste le défaut, l'override l'exception.
  Un seul spawn par itération (`sc-<clipId>`), enregistré dans toutes
  ses pistes — coupé si l'une d'elles (exclusive) reçoit un clip.
- **Cue** : la couverture est **dérivée du snapshot** (union
  `track_indices` scope + moves stockés + `manual_positions`,
  obj→track_id via la config courante) — info visuelle, le recall
  reste global.
- **Couverture vide** → le clip se rend sur la piste master (le
  contenu non-assigné/global reste visible) et est skippé au play.
- **Copie liée vs indépendante** : rendre le même clip sur N pistes
  = lié (couverture) ; dupliquer = copie indépendante dont la
  couverture peut diverger.

### Déliage — deux liens distincts (implémenté)

Un clip entretient deux liens, déliables séparément :

- **Couverture** (copies liées sur les lanes) → `Détacher T<n>`
  scinde le clip : l'original reçoit un override = couverture
  effective minus T<n> (suivre l'entité en excluant une piste est
  impossible par construction), un nouveau clip naît sur `[T<n>]`
  avec les mêmes placement/fades/courbes — **même entité**, le
  contenu reste synchronisé. Variante `Détacher T<n> → nouveau
  move` : le nouveau clip suit un **clone du slot** né assigné
  `[T<n>]` (nom `‹slot› ▸ T<n>`) — divergence de contenu possible,
  le move apparaît dans la banque (visible dans tous les modes).
- **Référence** (entité partagée) → `Rendre unique` clone l'entité
  et repointe la ref : slot → clone du move en banque
  (`‹slot› ▸ unique`) ; cue → duplication dans la cuelist
  (`‹cue› copy`, insérée après la source, `cue_number` null — à
  réassigner, deux cues au même numéro rendraient
  `/stagespace/cue/recall <n>` ambigu). En mode suivi le clip suit
  désormais le clone — le suivi live survit, seule la cible
  change. Le badge `lié ×N` indique combien de clips partagent
  l'entité.

Trois portes pour les mêmes verbes (même code, pas trois chemins) :

1. **Menu contextuel** (clic droit — `ui/ContextMenu`) : sur un
   rendu de clip (le couple clip×lane donne la piste), un en-tête
   de lane (mute/mode/ajout), le corps vide (ajouter à cet instant)
   et la ruler (bornes de loop).
2. **Toolbar** (`ScoreToolbar`) : ✂ split au curseur (`S`), ⧉ dup,
   ⌫, détacher ▾ (dropdown par piste), ⬡ unique ×N, toggle
   suivi⇄gelé.
3. **MenuBar global** : menu Show score (play/stop, désarmer la
   loop, stop all, panic) + section score dans Edit (mêmes verbes
   sur la sélection — qui vit désormais dans `useScoreStore` :
   `selectedClipId`/`selGlobalLane`).

### Zone haute — panneau contextuel (dopesheet / params / courbes)

La zone haute est un **panneau contextuel à 4 états** (refonte
2026-11-26 — l'ancien bandeau inspector du bas est supprimé, son
contenu remonte ici) :

- **Rien sélectionné → dopesheet éditable** : vue d'ensemble de
  TOUTE l'automation — une rangée par courbe (lanes GLOBALFX/
  SPATIALFX/MODULATION + lanes objet `obj-N` + courbes clip-scoped)
  et une rangée d'événements par lane porteuse de clips (conductor,
  osc…). Keyframes ◆ déplaçables : drag horizontal = retime, vertical
  = valeur (plage du ParamDef) ; les ◆ événements déplacent le clip.
  Click rangée = sélection du contexte (bascule vers l'éditeur de
  courbe), click ◆ = sélection + seek. Scroll horizontal synchronisé
  avec la timeline du bas.
- **Clip sélectionné → rangée `clip`** : les paramètres du clip
  (couverture/réassignation, début/durée/fades/repeat, champs par
  type de ref — force de geste, vélocité de throw, addr/args/cible
  OSC, action soundcheck, n de solo, surface de view) s'éditent dans
  la zone droite — ex-inspector remonté.
- **Clip slot → courbes clip-scoped** : modèle *clip envelopes*
  (Live) plutôt que *track automation* — un sélecteur liste les
  courbes éditables du clip (graphe/transform/merge + enveloppe)
  + éditeur visuel de keyframes, évaluées pendant la fenêtre du clip.
- **Lane sélectionnée → courbes de lane** : GLOBALFX (macros merge),
  SPATIALFX (scalaires zones/règles), MODULATION (valeurs nommées),
  lanes objet (depth/canaux/pos.*).

- **Courbe vs fades** : les fades restent des poignées de bord de
  clip (articulation), les courbes sont les paramètres continus.

- **Params de lecture du slot** (fiche clip, livré) — le bloc
  « lecture (slot) » affiche les réglages hérités :
  `loopMode`/`direction`/`endMode`/`anchorMode`/`speed`. Le clip ne
  snapshotte rien — la request est reconstruite depuis le slot à
  chaque résolution (play / hot-swap). **Transport arrêté = le bloc
  est éditable** (mêmes actions que le drawer Playback — le slot est
  partagé avec Jeu/Atelier et tous les clips qui le référencent) ;
  **en lecture = gelé en lecture seule**, avec indicateur ambré
  « s'appliquera au prochain play » quand le slot a bougé depuis la
  dernière résolution (`pendingSlotIds` — diff par identité des
  slots pendant `playing`, cleared au play/hot-swap). Avertissements
  affichés : `hold` = résidu après la fenêtre, `anchor ≠ origin` =
  non-déterministe (l'ancre capture la position au fire).
- **Enveloppe éditable** — l'éditeur trapèze a deux poignées
  draggables : pic de fade-in (`fadeInMs`, clampée à la fenêtre) et
  fin de tail (`fadeOutMs`), snap grille, échelle figée pendant le
  drag. Côté timeline, le wedge de tail tombe du bord haut vers le
  bas et est **masqué pour les slots `endMode: hold`** (pas de
  fade-out joué — la représentation suit `honor_end_mode`). Un
  clip oneshot plus long que la durée naturelle de son move
  (durée graphe ÷ speed) montre une **borne de fin naturelle** :
  zone assombrie au-delà du point où le move meurt tout seul.

## Phases

| Phase | Scope | Notes |
|---|---|---|
| **S1 — backend tape** | ~~timed command tape~~ → **supprimée** : remplacée par le recorder→clips (§Recorder) — plus de tape parallèle, une seule timeline | Done — le concept S1 n'existe plus |
| **S2 — clip timeline** | `slots` + `cues` lanes, Score model in the envelope, surface with ruler + clip editing | The "written linear show" case |
| **S3 — automation** | pistes objets (+ master), courbes clip→macros per-move & master→macros globales évaluées au tick, keyframe editor | En cours : lanes objets + courbes livrés ; reste position/park/throw clips |
| **S4 — TC & poly-temporal** | TC chase as clock source, loop regions, multiple cursors / relative speeds (IanniX territory) | Open — design with RESEARCH_STATE_OF_ART §IanniX |

## Open questions

- ~~Clip overlapping semantics on one lane~~ → **tranché** : par
  piste, `lane_mode: stacked | exclusive` (voir §Surface).
- Automation vs operator takeover: priority rules (park/freeze/manual
  interactions — manual must stay sovereign, like OSC). Proposition :
  pendant la fenêtre du clip la courbe écrit en continu, sauf si
  l'objet est parké ou en position manuelle — l'opérateur garde la
  priorité absolue.
- **Fin de courbe = hold ou revert ?** Même question que `end_mode`
  pour les moves — la valeur écrite par la courbe tient-elle après
  la fin du clip (console) ou revient-elle ? Réutiliser la notion
  end_mode serait cohérent.
- **Fade_out dans la fenêtre ou en tail ?** Aujourd'hui `EndMove`
  tire à `end_ms` et le move s'éteint pendant le fade, au-delà du
  bord du clip (visuellement : un tail). Alternative type audio :
  `EndMove` à `end - fade_out` pour que l'objet atteigne sa position
  finale exactement au bord. Choix conservé pour l'instant :
  tail model.
- Does a score own the setlist (clips spawn slots) or reference it
  (clips point at existing slots — simpler, S2 choice)? Tranché S2 :
  référence — reste valable.
- ~~Placement des formations multi-objets~~ → **tranché S3** :
  copies liées sur chaque piste couverte (voir §Surface).
- Loop region × TC chase interaction
