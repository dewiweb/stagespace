# S4 — Poly-temporel : design et plan de tranches

*Statut : design proposé, fork owner ouvert. Écrit à la lumière de
l'audit TC chase (S4-AUDIT) et du rebase deux étages livré (S4-REBASE)
— dont la mécanique varispeed est exactement la brique que le
poly-temporel réutilise.*

## Ce que dit la référence

IanniX (RESEARCH_STATE_OF_ART §1.3, point 6) : « time, space and cursor
speed are independent dimensions — the same path can be traveled at
multiple simultaneous speeds by different cursors ». La partition n'est
pas lue une fois par un transport unique : elle est traversée par N
curseurs indépendants, chacun avec sa position, sa vitesse, sa
direction. Ce que ça donne musicalement en spatial :

- **Canon temporel** — le même matériel lu à 1× et 2× simultanément,
  décalé : technique de composition classique (augmentation/diminution)
  appliquée aux trajectoires spatiales
- **Strates de vitesses** — une couche lente majestueuse et une couche
  nerveuse rapide issues de la MÊME partition écrite une seule fois
- **Déphasages vivants** — deux curseurs à vitesses très proches
  (1.00× / 1.01×) créent un battement de phase long, le matériel se
  recombine continuellement sans jamais se répéter

## L'existant — ce qui est déjà prêt

Le rebase deux étages a laissé une architecture étonnamment propice :

- `clock_rate` existe déjà — la dérivation `seek + elapsed × rate` est
  canonique et partagée. Un curseur EST un triplet
  `(seek_ms, started_at, rate)` — le poly-temporel n'a pas à inventer
  l'horloge, elle est déjà varispeed-native
- le scheduler relit l'ancrage partagé à chaque tick — plus aucune
  capture de curseur au spawn
- les moves score sont déjà namespacés (`sc-<clip>-<iter>`) et le
  merge compose naturellement plusieurs moves concurrents sur des
  objets distincts

## Les trois options — le fork

### Option A — Transports parallèles (« deux decks »)

N instances complètes `(partition, transport)` indépendantes — la même
partition chargée deux fois, ou deux partitions différentes. Modèle DJ.

- ✅ mentalité opérateur limpide, zéro interaction entre instances
- ✅ chaque transport chase ou pas, boucle ou pas, indépendamment
- ❌ le canon sur MÊME partition exige de dupliquer la partition —
  éditer l'une ne modifie pas l'autre, la composition canonique se
  désynchronise à la première édition. C'est exactement ce que le
  poly-temporel veut éviter
- ❌ UI : deux timelines complètes — lourd

### Option B — Curseurs multiples sur partition partagée (IanniX)

Une partition, N curseurs la traversant indépendamment. Chaque curseur
tire les événements qu'il croise ; les clips tirés spawent des moves
namespacés par curseur.

- ✅ la composition canonique est structurelle — éditer la partition
  modifie TOUTES les lectures, c'est le sens même du dispositif
- ✅ la référence de recherche littérale (IanniX territory, dit S4)
- ✅ varispeed-ready : un curseur = le triplet horloge déjà canonique
- ⚠️ la sémantique des courbes temps-absolu devient polyvalente —
  chaque curseur écrit les mêmes lanes, last-write-wins au tick :
  il faut une doctrine (ci-dessous)
- ⚠️ UI : plusieurs playheads — mais une seule partition éditée

### Option C — Ratio temporel par lane

Un transport, chaque lane porte un coefficient. Pas du poly-temporel —
c'est du rate-scaling de contenu. Ne livre ni canon ni déphasage
indépendant. Écarté.

## Recommandation — Option B, et la doctrine des écritures

**Option B.** Le cœur de valeur est la lecture multiple du MÊME matériel
— l'option A ne le livre pas structurellement. La complexité réelle de
B est bornée par la mécanique horloge déjà en place.

**Doctrine des écritures concurrentes** (le point qui demande décision) :

- **Moves de clips** — composition naturelle au merge : deux curseurs
  tirant le même clip spawnent deux moves distincts (`sc-<cursor>-…`),
  qui se composent spatialement comme n'importe quels moves concurrents.
  Sur lane `exclusive`, l'exclusivité s'applique PAR curseur (un curseur
  ne coupe que ses propres moves — sinon le curseur rapide massacrerait
  la couche lente, l'inverse du but)
- **Courbes lanes absolues** (globalfx/modulation/spatialfx/objets) —
  écriture au tick en temps absolu partition : avec N curseurs, la
  dernière évaluation gagne à chaque tick = noise. Doctrine proposée :
  les courbes absolues appartiennent au **curseur 1 (maître)** — seul
  lui les évalue. Les autres curseurs ne tirent que les clips. Simple,
  prévisible, et correspond à la pratique (l'automation absolue est le
  « temps du show », les curseurs additionnels sont des strates de
  matériel). Alternative plus tard : mapping lane→curseur explicite
- **End-mode hold/release, fades, hot-swap, TC chase** — inchangés,
  s'appliquent au curseur concerné ; le chase ne s'applique qu'au
  curseur maître dans v1

## Plan de tranches

| Tranche | Contenu | Taille |
|---------|---------|--------|
| **PT1 — modèle** | `ScoreCursor { id, seek_ms, started_at, rate, loop_region }` — la timeline porte `cursors: Vec<ScoreCursor>` au lieu du triplet plat (migration interne, wire inchangé pour le curseur maître). Refactor pur, comportement 1-curseur identique — tous les tests existants doivent passer sans modification | M |
| **PT2 — scheduler multi-curseurs** | le thread itère les curseurs : événements par curseur, ids moves namespacés `sc-<cursor>-<clip>-<iter>`, exclusivité lane par curseur, courbes absolues au seul maître. Le transport UI ne montre que le maître | L |
| **PT3 — IPC + UI minimale** | `score_cursor_add/remove/rate/seek` — le second playhead en lecture seule superposé à la timeline, création/suppression depuis la toolbar. Pas d'édition par curseur dans v1 | M |
| **PT4 — show file + chase** | persistence des curseurs dans le doc score, chase TC du curseur maître branché sur son clock_rate propre | S-M |

PT1+PT2 sont le cœur — livrables sans fork supplémentaire une fois
l'option B arrêtée. PT3/PT4 sont de la surface.

## Ce qui n'est PAS dans v1

- Direction reverse par curseur (build_events assume le temps croissant
  — le reverse est un chantier d'événements à part entière)
- Curseurs non-linéaires (accélération, bounce) — la brique rate
  constante suffit au canon/déphasage
- Édition différenciée par curseur — la partition est unique, c'est
  le principe
- Chase TC multi-curseurs — le maître seulement
