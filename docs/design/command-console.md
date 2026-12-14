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

*(vide — le chantier commence)*
