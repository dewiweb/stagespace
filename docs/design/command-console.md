# Design note COMMAND — la console à commandes (gma-like)

*Arrêtés owner 14 déc. 2026 — D1 dock, D2 pur, D3 vocabulaire natif,
D4 avec complétion. Chantier sur branche dédiée `feature/command-console`
— la feature peut se révéler inutile, le merge n'est pas acquis.*

## 1. L'anatomie copiée — les quatre composants grandMA

1. **La ligne de commande** — toujours visible, écho de ce qui est tapé,
   feedback inline (résultat ou erreur, en clair)
2. **Le pavé de commande** — numérique + touches-verbes. Les touches ne
   exécutent rien : elles *tapent dans la ligne* (D2). `Enter` exécute.
   Pavé et clavier sont deux entrées interchangeables vers le même buffer
3. **La fenêtre programmer** — le contenu tenu, en table lisible
4. **La sélection comme citoyenne** — `trk 1+3` + Enter ne fait que
   sélectionner ; un verbe sans sélection explicite s'applique à la
   sélection courante. Sélection et verbe sont deux gestes composables

## 2. Une seule sélection — le pont manipSelection

La sélection tapée EST `manipSelection` — la même que le marquee :

- `trk 1+3 ↵` remplit manipSelection → anneaux dans les viewers
- un drag souris ou un clic-droit multi s'applique ensuite au même groupe
- inversement : marquee puis `park ↵` fonctionne
- ni la command line ni la souris ne sont propriétaires

Les sélecteurs parlent **track_id** (vocabulaire opérateur, doctrine
namespace) — conversion obj_index interne à la dispatch.

## 3. Grammaire v1

```
commande      := sélection | phrase
sélection     := trk range                        — geste de sélection pur
phrase        := [entité cible] verbe [args]      — cible absente = sélection courante
entité        := trk | cue | pose | slot
cible         := range | nom | numéro
range         := num (("+"|"-") num)*             — "-" et "thru" équivalents (sucre)
```

### Verbes v1 — tous adossés aux `do*` existants ou stores

| Entité | Verbe | Args | Adossement |
|---|---|---|---|
| trk | pos | x y z | `doSetPosition` ×N |
| trk | park / unpark | — | `doPark`/`doUnpark` ×N |
| trk | release | — | clear manuel + unpark par source (menu multi) |
| trk | origin here | — | batch trackpos (positions émises, menu multi) |
| trk | throw | vx vy vz | `doThrow` ×N |
| trk | attention | — | `doAttention` (mono — erreur si sélection ≠ 1) |
| trk | off | — | clear position manuelle ×N |
| cue | go | — | `doCueGo` |
| cue | arm / recall | — | `doCueArm`/`doCueRecall` |
| cue | next / prev | — | `doCueNext`/`doCuePrev` |
| — | store | [nom] | capture programmer (held_only) — extraction §5 |
| — | update | — | update cue armée/courante — extraction §5 |
| pose | snap / goto | [dur] | `doPoseSnap`/`doPoseGoto` |
| pose | capture | — auto-nommée | `doPoseCapture` sur la sélection ou tout |
| slot | play / stop | — | `doSlot`/`doSlotStop` |
| slot | solo | — | `doSolo` ; `unsolo` global |
| — | clear | — | `release_all_held` — le programmer |
| — | explode / converge / orbit / front | [k] | `doGesture` |
| — | spatial | k | `doSpatial` |
| — | macro | nom v | `doMacro` |
| — | stop / panic | — | `doStop`/`doPanic` |
| — | soundcheck | [start\|stop\|next\|prev] | `doSoundcheck` |

Non-goals v1 : édition de graphes, score, osc mappings, zones création,
harness/rehearsal (verbes de test, pas d'opération). La grammaire est
extensible — un verbe = une ligne de table + dispatch.

### Erreurs — visibles, jamais silencieuses

Sélection vide pour un verbe qui en exige une, entité inconnue, index
hors patch, pose/cue introuvable : l'écho affiche l'erreur en clair
(rouge), la commande n'exécute rien de partiel. Un verbe batch qui
partiellement skippe (membre sans position émise pour `origin here`)
rapporte le compte — doctrine du menu multi.

## 4. Le dock (D1) — strip partout en live, profondeur rétractable

**Strip fermée** (défaut, une ligne ~32px en bas de Jeu/Conduite) :
input de commande + écho du dernier résultat + chevron d'expansion.

**Dock ouvert** : trois zones — table programmer à gauche, input/écho
au centre en bas, pavé à droite. Rétractable par le même chevron ;
l'état ouvert/fermé persiste (localStorage UI).

**Atelier** : non câblé en v1 — la valeur setup (batch origins) est
réelle mais l'intégration bottom-bar de l'atelier est à étudier ;
évalué en validation, ajout trivial si concluant.

### Le pavé (D2 pur)

```
┌─────────┬─────────┬─────────┬──────────────┐
│    7    │    8    │    9    │     trk      │
│    4    │    5    │    6    │     cue      │
│    1    │    2    │    3    │     pose     │
│    0    │    +    │    -    │     slot     │
│   pos   │  park   │ release │    clear     │
│  store  │ update  │   go    │    Enter     │
└─────────┴─────────┴─────────┴──────────────┘
```

Chaque touche **appende son texte** au buffer (+ espace de jonction
selon le contexte) — y compris Enter qui est la seule touche d'exécution.
Esc vide le buffer. Le pavé ne dispatche jamais rien lui-même.

### La table programmer

Le contenu tenu, en colonnes : entité · type · source · action release.
Positions manuelles **incluses** — la lacune du compteur FX est comblée
ici (le dock est la surface console, le programmer y est complet).

## 5. Extraction capture/update

`handleStoreCue`/`handleUpdateCue` vivent dans CuelistPanel — extraction
vers `utils/cueCapture.ts` (store complet + store programmer + update),
le panneau et la command line appellent le même utilitaire. Zéro
duplication de la logique CO5.

## 6. Complétion (D4)

Tokenisée, contextuelle — à chaque position du curseur :

- début de phrase → entités et verbes globaux
- après entité → cibles (numéros de tracks patchés, noms de cues/poses
  des stores, numéros de slots)
- après cible → verbes applicables à l'entité
- après verbe → hints d'arguments (ex. `x y z`, `[dur]`)

Affichage : liste au-dessus de l'input (le strip est en bas d'écran),
surlignage navigable ↑↓, `Tab` complète le candidat surligné (ou le
préfixe commun), `Enter` exécute la ligne. Quand la liste est fermée,
↑↓ = historique. `Esc` ferme la liste puis vide le buffer.

La complétion lit les données live (patch, cues, poses) — compléter
`pose m` propose `pose mesh` si la pose existe. C'est l'anti-muscle-
memory : la feature d'expert devient découvrable.

## 7. Sécurité live

- L'input est un champ texte — les raccourcis live y sont déjà inertes
  (doctrine existante), aucun conflit Space/Enter/Esc
- `panic` dans la command line = même `doPanic` que Esc — délibéré
- Le dock ne capture aucun raccourci global ; fermé il ne coûte qu'une
  ligne de layout
- Fenêtres détachées read-only : la command line y exécute — les verbes
  passent par les mêmes guards que les autres surfaces (le routing
  détachée existe dans liveActionsShared)
- Enregistrement rehearsal : les verbes passent par les `do*` — le `rec()`
  existant les capture gratuitement, la tape reste complète

## 8. Plan d'implémentation

| Étape | Contenu | Taille |
|---|---|---|
| C1 | Parser pur + tests (grammaire §3, erreurs typées) | S |
| C2 | Moteur de complétion pur + tests | S/M |
| C3 | Extraction cueCapture + dispatch commande → do*/stores | M |
| C4 | CommandLine — input, écho, historique, popup complétion | M |
| C5 | CommandPad + table programmer | M |
| C6 | Dock — strip + expansion, intégration Jeu/Conduite | S |
| C7 | Validation live sur le bridge + manuel | S |

## 9. Journal d'implémentation

### C1–C6 livrés *(14 déc.)* — la console existe, validée live

**C1 parser** — grammaire complète avec ranges espacées ou accolées
(`1+3-5`, `1 + 3`, `1 thru 3` — préjointure des tokens numériques,
les négatifs ne vivent qu'en position d'args), noms quotés, erreurs
typées. 39 verrous.

**C2 complétion** — moteur pur tokenisé : position initiale, cibles
vivantes (tracks patchées avec le vrai patch, cues position+nom, poses
quotées si espaces, slots), verbes applicables par entité, args nommés
(macro, soundcheck). 20+5 verrous.

**C3 dispatch** — extraction `cueCapture.ts` : le panneau et la console
partagent le même plumbing de capture (store programmer / update
scopé). Conversion track_id→obj_index systématique, aucune exécution
partielle sur cibles inconnues, la sélection tapée remplit manipSelection
(pont marquee vérifié live : les anneaux radar apparaissent). 22 verrous.

**C4 ligne** — buffer partagé (pavé et clavier interchangeables, D2),
jonction mots-espacés/chiffres-accolés, écho inline, historique ↑↓,
popup complétion navigable. Esc sans fuite (stopPropagation — jamais
de panic parasite). 12+10 verrous.

**C5 pavé + programmer** — le pavé tape (validé live : `trk` `2` `park`
construit, Enter seul exécute). La table programmer **comble la lacune**
relevée au chantier CONSOLE : positions manuelles et park y figurent
aux côtés des zones/modulations/canaux — le tout tenu enfin totalisé
au même endroit. 7 verrous.

**C6 dock** — strip d'une ligne en Jeu/Conduite fermée ; ouverte :
programmer à gauche, pavé à droite. Persistance localStorage.

**Bug réel attrapé en validation live** — l'écho optimiste mentait :
`pose capture` sur des tracks sans positions émises échouait côté
backend (toast rouge) pendant que l'écho affirmait « captured ».
Doctrine mensonge-d'interface : les `doPose*` sont devenus async
véridiques (rec() rehearsal conservé à l'intérieur), la dispatch attend
le résultat réel — l'échec est rouge et honnête, le succès compte les
tracks réellement capturées. Verrous de vérité ajoutés.

**Validé live** (bridge, Feature tour) : complétion exacte du patch,
sélection→verbe composé (`trk 1+3` puis `park` — la fluidité console),
erreur 99 sans exécution partielle, release par la table, cue arm/go/
recall, snapshot véridique, historique. 1309/1309 tests, tsc/lint/build
propres.

### Chantier H — homogénéité des états tenus *(14 déc., arbitrages owner)*

La command line a révélé — par l'entonnoir verbal qu'elle impose — les
trous d'homogénéité entre les types d'états traités. Arbitrages :

**H1 — le clear à deux portées** *(arbitrage owner, forme libre)* :
`clear` nu libère **la sélection** (positions manuelles/hold, canaux
tenus et modulations ciblées des objets sélectionnés) ; `clear clear`
— l'idiome du verbe doublé, comme `dd`/`yy` appliquent le verbe à la
portée maximale — libère le programmer entier (positions globales +
zones + modulations + canaux + stase attention). **Park survit aux
deux portées, toujours** — c'est sa raison d'être (« la version
renforcée », design console D3) ; l'écho le dit (« cleared 2 positions,
1 channel — 1 parked kept »). Doctrine tranchée en chemin : le clear
est une maintenance idempotente — une sélection valide sans rien de
tenu n'est pas une erreur, l'écho honnête suffit ; seule l'absence de
sélection (pas de portée) est une erreur, et elle enseigne le doublon.
Les **zones ne sont jamais scopées** — elles n'ont pas d'objet propre.
Le bouton release-all de la table partage la portée maximale (helper
commun `clearEverything`) — la table et le verbe ne divergent plus sur
ce qu'est le programmer. Ancien trou T1 comblé : `release_all_held`
backend ne couvre que zones/mods/canaux, la composition positions+tenu
vit désormais dans la couche dispatch, partagée.

**H2 — zone/mod entités de la grammaire** *(entité complète, owner)* :
`zone <nom|index> release|delete`, `mod <nom|index> release|delete` —
adressage par nom exact ou index 1-based (doctrine cue). L'unicité des
noms de zones est déjà garantie par ailleurs ; les entités sans nom ne
sont adressables que par index — la complétion ne peut pas inventer un
nom. Pas de sélection pure pour ces entités (A1 : réservée à trk/cue).

**H3 — polarité normalisée** *(normalisation complète, owner)* :
`disarm` nu désarme la cue armée (explicite, même si arm reste un
toggle) ; `attention` nu = off **déterministe** — la forme focus exige
désormais `trk N attention` explicite : un verbe global nu ne peut
dépendre de la sélection, l'inverse d'un état global est global ;
`soundcheck` nu devient un toggle start/stop (les formes explicites
start/stop/next/prev survivent). Ordre de résolution parser inversé
(globaux avant trk-nus) pour que `attention` nu soit global.

**Bug réel corrigé en chemin** — `trk N release` sur une stase attention
passait `-1` à `set_attention(Option<usize>)` : indésérialisable, la
libération échouait. Le clear attention est `null`. Verrou ajouté.

**Pad inchangé** — sa doctrine d'étroitesse (« les verbes du live, pas
l'exhaustivité ») couvre exactement zone/mod/disarm : entretien du
programmer, pas geste live. La complétion les enseigne au clavier.

### Visibilité optionnelle *(14 déc., condition owner de l'intégration main)*

L'intégration à main était conditionnée par l'owner à une visibilité
**au choix de l'utilisateur**. Forme arrêtée — le pattern existant des
prefs visualiseurs (T/I/Z), pas un mécanisme nouveau :

- **Menu View** — « Command console — dock in Jeu/Conduite », à côté
  de Expert graph editor (même famille : chrome d'interface par surface)
- **Touche Alt+C** *(corrigé après owner review — C nu risquait l'effet
  de bord d'une frappe perdue hors champ texte)* — toggle franc. Au
  rappel c'est une
  **invocation** : `summonConsole()` rend visible ET demande le focus
  (`focusSeq` observé par la ligne, curseur en fin) — la console
  appelée au clavier se pilote au clavier, taper suit le geste d'appel
  sans clic intermédiaire
- **Persistée** (`stagespace.commandConsole`, localStorage — même
  véhicule que dockOpen) ; **défaut visible** : la présence enseigne
  l'existence, le menu enseigne le contrôle — une feature cachée par
  défaut meurt d'obscurité, une strip d'une ligne coûte peu
- Point unique de rendu : `CommandDock` retourne null — les surfaces
  ne connaissent pas la pref

Le cheatsheet `?` documente C (sa liste doit rester en sync avec
useLiveShortcuts, doctrine du composant).

### Chantier A — alignement machine (OSC) *(14 déc., arbitrages owner)*

La command line a posé la question d'alignement des portes d'entrée.
Audit : l'OSC couvrait le live mais pas les verbes nés de la console
(release unifié, disarm, zone/mod, clear programmer, store/update) ;
le CLI est un outil dev/workflow niveau moteur, pas une console
d'opération — hors du champ d'alignement par nature.

**Forme arrêtée — les deux** :

- **`/stagespace/cmd <ligne>` — le passthrough** : la ligne entière est
  dispatchée par la grammaire console. Couverture totale, présente et
  future — la course à l'alignement est finie par construction.
  Fire-and-forget (nature OSC) mais **l'écho apparaît dans la ligne**
  si la console est visible — WYSIWYG machine : l'opérateur voit ce que
  le contrôleur a fait. Les commandes machine n'entrent jamais dans
  l'historique ↑↓ (le spam contrôleur ne pollue pas la pile) et ne
  touchent pas le buffer en cours de frappe (`runCommand` vs `execute`).
  La provenance réseau (`osc:addr`) est threadée jusqu'à la tape
  rehearsal — la dispatch accepte désormais un `from` paramétré.
- **Routes dédiées pour les verbes live critiques** — et elles
  *s'implémentent en funnelant dans la grammaire* (`runCommand`) :
  alignement PAR CONSTRUCTION, jamais deux sémantiques à converger :
  - `/stagespace/cue/disarm` — inverse explicite de cue/arm (le nom
    `/disarm` était pris — dry-run de sortie OSC, collision documentée)
  - `/stagespace/release <obj>` — libération unifiée par état, la même
    que le verbe console (conversion obj→track avant funnel)
  - `/stagespace/clear` — portée maximale du clear clear (park survit)
- **store/update couverts par le passthrough** (`cmd "store myscene"`)
  — arbitrage « alignement complet » satisfait sans route dédiée
  supplémentaire, la forme texte étant nativement la leur.

**Parse tolérant du passthrough** — les args fragmentés sont rejoints
par espaces : un contrôleur qui envoie `cmd store "ma scene"` en deux
strings reste compris.

Vérité d'implémentation : le CLI n'a pas été touché — son vocabulaire
moteur (zone-add/mod-add/channel/sample) répond à un autre métier.
