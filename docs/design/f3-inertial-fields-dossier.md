# Dossier d'implémentation F3 — champs inertiels (niveau 2)

*Écrit le 5 déc. 2026, avant toute implémentation — la note de design
`archive/post-0.7.0/design-note-champs-de-force.md` a tranché la direction
(D2/D3/Q1 validées owner 30 nov.) mais laisse une fourche de composition
non résolue. Ce dossier la met au jour et propose un arrêté.*

## 1. Ce qui est déjà arrêté (hérité de la note — pas à re-ouvrir)

- **D2** — les trois niveaux coexistent comme des modes, pas une hiérarchie
- **D3** — état inertiel minimal : vélocités seulement, pas d'accumulateurs
  secondaires, pas de mémoire de champ
- **Q1** — WYSIWYG canonique : la vélocité inertielle écrit dans la position
  canonique (visible readback/3D, cohérente entre moves) — une inertie
  invisible serait un mensonge d'interface
- **Lifecycle** — panic : reset · recall : reset · reprise opérateur
  (manual/hold/park) : exclusion + reset · end-of-move hold : reset ·
  arm/disarm : aucun effet
- **Déterminisme** — séquence d'événements live identique → positions
  identiques ; intégration en dt réel mesuré, jamais de pas fixe implicite
- **Containment obligatoire** — plafond de *vitesse*, pas de déplacement
- Le vortex inertiel est le premier champ niveau 2 : force tangentielle +
  correction radiale, « vraies orbites, capture/libération », params
  strength/radius/swirl

## 2. La fourche non résolue — composition inertie × move

Le move est *kinématique* (il dicte une position par frame), le champ
inertiel est *dynamique* (il intègre des forces). Les deux ne peuvent pas
dicter la position en même temps — il faut choisir comment ils composent.

### Modèle A — capture totale
Dans le champ, l'inertie possède l'objet : la position canonique intègre
`vel·dt`, les forces du champ, et le move est *oublié* tant que l'objet
y est. Problème de la libération : le move n'a plus aucune prise — si sa
trajectoire sort de la zone, l'objet n'en sort pas (sa position ne suit
plus le move, l'influence ne retombe jamais). La capture devient
permanente jusqu'à zone-off/opérateur/panic. Il faudrait inventer des
règles de re-convergence (quand, comment, snap ou blend) que la note ne
spécifie nulle part.

### Modèle B — composition additive (recommandé)
L'objet = baseline du move + déviation inertielle, en permanence :
```
base   = sortie du merge (ce que le move veut, memoryless, recomputé)
canon += vel·dt ;  vel += F(canon, vel)·dt   # déviation intégrée
final  = base + (canon − base₀)              # la déviation est lue dans canon
```
L'état est exactement celui de D3 : une position canonique persistante +
une vélocité par objet — la déviation n'est pas un accumulateur
additionnel, elle se *lit* dans canon par différence avec la base.

Conséquences heureuses :
- **La libération est gratuite et continue** — si le move emporte la base
  hors de la zone, l'influence retombe, les forces s'éteignent, la
  déviation s'amortit (traînée), l'objet rejoint sa trajectoire sans
  aucune règle additionnelle. « capture/libération » émerge du physique.
- **C'est la logique de la note elle-même** (§7) : « la trajectoire amène
  l'objet dans le champ, le champ le dévie, le merge compose » — dans le
  modèle A il n'y a précisément *pas* composition, le move n'existe plus
  dans le champ.
- La fin de move en hold est cohérente : la base gèle, l'orbite continue
  tant que la zone agit — l'inertie survit à la fin du geste, ce qui est
  exactement le propos musical d'un champ inertiel.

## 3. Points d'intégration vérifiés au code (cartographie)

- **Les zones agissent aujourd'hui en espace transformé** (post-macros
  globaux, `loop_core` §4.6) comme déplacement memoryless — et la position
  canonique est calculée AVANT (§641-654) : les zones n'écrivent jamais
  le canon. Pour le niveau 2, Q1 impose l'inverse : l'intégration doit se
  faire en amont, dans l'espace canonique. → *point d'attention : les deux
  espaces coexistent, trancher si les zones niveau 2 vivent en canonique
  (recommandé — le display suit par le transform) ou si on inverse le
  pipeline.*
- **Le seed de capture** — à l'entrée dans un champ niveau 2, la vélocité
  inertielle doit naître de la vélocité *mesurée* (KinematicState existe
  déjà et tourne dès qu'une zone le demande) : continuité, pas de saut.
  Question d'implémentation : la force évalue-t-elle la vélocité totale
  (move + déviation) ? — recommandé, c'est la vélocité physique de l'objet.
- **Throw** — le précédent inertiel du système : intègre dans les positions
  manuelles (espace absolu, pas de composition). Confirme que l'intégration
  en dt réel est la culture du codebase.
- **Les resets lifecycle** se branchent dans les chemins existants :
  panic (`deactivate_all`), recall (réinjection des snapshots), set/clear
  manual position (reprise), transitions end-of-move (`end_modes`).
- **Fix vélocité mesurée livré en amont** — KinematicState détecte les
  téléportations (>30 u/s instantané) et réensemence au lieu de lisser
  un spike fantôme : protège les champs niveau 1 existants (wind/rail)
  et fournit un seed propre au niveau 2.

## 4. Containment (rappel spec)

- Plafond de vitesse inertielle (constante, tunable owner comme
  RELEASE_FADE_SECS) — jamais d'objet emporté hors scène de façon
  irrécupérable. Recommandation : 15 u/s, à éprouver au ressenti.
- Le vortex inertiel borne naturellement l'orbite par sa correction
  radiale — à vérifier en test d'intégration (capture stable, pas de
  spirale divergente).

## 5. Plan de tests (avant implémentation — méthodologie)

1. lifecycle : panic/recall/reprise/hold → vélocité nulle, pas d'inertie
   fantôme (le tableau de la note §4b est le contrat)
2. capture : objet entrant à vitesse mesurée non nulle → pas de saut de
   vélocité à la prise
3. orbite stable : sous vortex inertiel, rayon d'orbite borné en régime
   permanent (pas de divergence sur 60 s simulés)
4. libération : la base sort de la zone → déviation amortie, l'objet
   rejoint la trajectoire
5. déterminisme : même séquence d'événements → positions identiques à la
   précision machine
6. frame-rate independence : intégration en dt mesuré — trajectoires
   proches à 30/60/120 fps simulés
7. plafond de vitesse : forcé au-delà du cap → jamais de runaway

## 6. Question owner unique

**Le modèle B (composition additive) est-il acté ?** — il est la lecture de
la note poussée à son terme, mais il décide du comportement artistique de
tous les champs niveau 2 à venir : un move traverse toujours le champ
(les forces perturbent), jamais l'inverse (l'inertie n'annule pas le move).
