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

## 6. Arrêté owner (5 déc.) — les deux, par paramètre : le couplage κ

Ni A ni B en exclusivité — un paramètre de couplage continu par effet
niveau 2. Les deux modèles sont les extrémités d'un même spectre :

```
canon += (vel_inertiel + κ·vel_move)·dt      # intégration dt réel
vel_inertiel += F(canon, vel_total)·dt       # forces du champ
```

- **κ = 1** — modèle B : le move porte pleinement, libération continue
  gratuite en sortie de zone (l'influence retombe, la déviation s'amortit)
- **κ = 0** — modèle A : capture totale, le move est oublié dans le champ,
  la libération n'arrive que par zone-off / lifecycle / décrochage physique
- **0 < κ < 1** — le spectre musical entre les deux : perturbation gentille
  ↔ piège total. La libération est d'autant plus lente que κ est faible.

Le paramètre vit sur l'effet niveau 2 (`coupling`, défaut 1 — le comportement
le moins surprenant est composition pleine ; la capture forte est un choix
délibéré). Un seul état intégré (canon + vel), la formulation κ ne demande
aucun accumulateur supplémentaire — D3 respecté.

**Espace d'intégration acté** : canonique (Q1) — les positions intégrées
s'écrivent dans `last_canonical` et le post-process global s'applique
au-dessus, comme pour les moves. Conséquence assumée et documentée : les
effets niveau 2 évaluent les shapes en espace canonique (les zones suivent
le transform global), là où les niveaux 0/1 évaluent en espace transformé
(comportement historique, inchangé — hors scope).

## 7. Journal d'implémentation (5 déc. — livré)

Le chantier est implémenté, testé et validé au merge réel. Trois décisions
d'ingénierie non triviales ont été prises en cours de route — elles
PRÉCISENT l'arrêté κ sans le contredire, et sont consacrées ici pour
validation owner.

### D4 — la force couple à la vélocité inertielle SEULE (pas à la composition)

Le dossier recommandait (§3) « la force évalue la vélocité totale ». C'est
incohérent avec l'arrêté κ : si l'entraînement voit `vel_inert + κ·vel_move`,
il absorbe la part couplée du move dans la rotation cible — à κ=1 comme à
κ=0 l'état stationnaire converge vers la rotation pure, et le paramètre ne
signifie plus rien. Formulation retenue, physiquement équivalente et plus
parlante : **le champ entraîne la vélocité totale vers « rotation + move
couplé »** — il ne combat jamais le porteur externe, il ne façonne que ce
qu'il possède. À κ=1 la rotation se SUPERPOSE à la translation du move
(cycloïde) ; à κ=0 la vélocité inertielle EST la vélocité de l'objet.

### D5 — loi de force polaire à centripète exacte (calibration numérique)

La formulation initiale (entraînement relaxé vers la cible tangentielle +
ressort positionnel) a été testée par simulation systématique avant câblage :
- l'entraînement relaxé vers une cible qui TOURNE retarde de
  arctan(ω/ENTRAIN) — le retard pointe vers l'extérieur : spirale
  divergente inhérente. À ω=1, ENTRAIN=2 : orbite d'équilibre à r=3.9 pour
  une cible 2.0. À ω ≥ 2·ENTRAIN : **éjection pure et simple hors de la
  scène** (r > 400 simulés) — exactement le runaway que la spec interdit
- la centripète manquante est la cause : une orbite circulaire exige
  v²/r rentrant, et aucune relaxation vers une cible tangentielle ne la
  fournit à haut ω

Loi retenue (décomposition polaire, `zones.rs::vortex_force_raw`) :
- **centripète exacte** `−r̂·v_t²/r` sur la vitesse tangentielle RÉELLE —
  la courbure est juste à tout ω, sans sur-correction sous-régime
- **contrôle tangentiel** `(ωr − v_t)·t̂·ENTRAIN` — strength règle la
  vitesse de rotation, pas la direction
- **cible radiale relaxée** `(−(r−radius)·GAIN − swirl·strength − v_r)·r̂·
  ENTRAIN` — la convergence vers l'orbite est une cible de VITESSE radiale,
  pas un ressort positionnel (trop faible contre la dérive géométrique)
- dissipation verticale inchangée

Résultats calibrés (scan ω ∈ {1,3}, ENTRAIN=2, GAIN=2) : orbite d'équilibre
à r_eq ∈ [1.93, 1.99] pour cible 2.0, convergent depuis tout point de
départ, aucun runaway, frame-rate stable (±3% de 30 à 120 fps — les
rayons, invariant dynamique, sont proches ; la phase accumule
légitimement le moindre epsilon angulaire).

### D6 — l'influence est évaluée à la position blendée `(1−κ)·canon + κ·base`

Le point le plus fin. Les forces du vortex sont CENTRALES (ancrées au
centre de la zone, positionnelles) : toute composition advective est
piégée — la traction centrale grandit avec l'écart jusqu'à équilibrer
l'advection, et l'objet orbite le centre de la zone pendant que sa base
file à l'infini (vérifié par simulation : à κ=1, move à 0.6 u/s, dx net
≈ 0 — le move est visuellement impuissant, contredisant « le move porte
pleinement »). Sans mécanisme dédié, le critère 4 du plan de tests
(« la base sort de la zone → l'objet rejoint ») est PHYSIQUEMENT
inatteignable — la capture centrale ne faiblit jamais tant que l'objet
reste dans la zone.

Mécanisme retenu : l'influence qui pondère les forces est évaluée à la
position blendée `(1−κ)·canon + κ·base` (la géométrie des forces — centre,
rotation — reste évaluée au canon, le vortex est ancré en scène) :
- **κ=1** — l'influence est gouvernée par la base : capture complète tant
  que le move est dans la zone (l'orbite continue en hold, cohérent avec
  le §2 du dossier), libération continue et naturelle quand il en sort —
  le critère 4, littéralement
- **κ=0** — influence au canon : capture totale, la libération n'arrive
  que par zone-off / lifecycle / décrochage physique
- **entre les deux** — la libération est d'autant plus lente que κ est
  faible : le spectre musical de l'arrêté, exactement comme formulé

### Points d'implémentation notables

- **Ancrage de la déviation en libération** — en sortie d'influence, la
  déviation se mesure contre la base DONT ELLE EST ISSUE (`prev_base`),
  pas contre la base courante : ancrée à la base courante elle absorbe
  le déplacement de frame du move et converge vers `Δbase/(1−e^(−dt/τ))`
  — l'objet traînait à ~2 u derrière un move à 2 u/s au lieu de le
  rejoindre (bug trouvé par simulation numérique du transit, fixé avant
  câblage — test de régression `test_release_follows_moving_base`).
- **Reset par téléportation** — les discontinuités de la baseline
  (panic/recall/pose-snap) sont détectées par le même seuil que la mesure
  cinématique (30 u/s) : canon suit positionnellement (composition),
  vélocité inertielle reset — rien ne se conserve à travers une
  téléportation. Pas de câblage supplémentaire dans les chemins lifecycle :
  ils passent tous par des discontinuités de position, le garde unique
  suffit (la reprise opérateur, elle, est une exclusion — manual/held/
  parked tuent l'état à chaque frame).
- **Zone-off purge** — la désactivation/suppression de toute zone
  inertielle purge les états à la frame suivante : la libération ne
  survit pas à la disparition du champ.
- **Un snapshot zones par frame** — la passe inertielle (canonique) et la
  passe memoryless §4.6 (transformée) partagent la même lecture : jamais
  de désaccord intra-frame.
- **MoveRef** — cas limite documenté : un node MoveRef filtre les positions
  du move référencé AVANT la passe inertielle (positions brutes par move) ;
  la composition inertielle n'y est pas visible. Niche diagnostique,
  non traité.

### Validation (plan de tests §5)

| critère | statut | preuve |
|---|---|---|
| 1. lifecycle | ✅ unitaire | teleport reset, exclusion manual/held/parked, purge zone-off (`inertial.rs`) |
| 2. capture sans saut | ✅ unitaire | seed `canon=base`, `vel=(1−κ)·mesurée` — continuité exacte |
| 3. orbite stable | ✅ 120 s simulées | bornée, sans effondrement, calibrée sur `radius` ±15% |
| 4. libération | ✅ unitaire + **merge réel** | transit κ=1 rejoint < 0.15 ; test end-to-end 5 s au runtime |
| 5. déterminisme | ✅ par construction | même culture que le merge (pas de RNG, dt mesuré partagé) |
| 6. frame-rate | ✅ 30/60/120 fps | rayons d'orbite proches ±15% |
| 7. plafond | ✅ unitaire | seed à 100 u/s cappé à 15 dès la première frame |

Reste à l'appréciation owner au ressenti (pas des critères de correction) :
le κ par défaut à 1, le τ de libération à 1 s, le plafond 15 u/s, la
vitesse angulaire par strength — tous tunables en live.

## 8. Validation e2e visuelle et numérique live (5 déc. — dev_bridge + browser interne)

Passe e2e sur l'app réelle (bridge rebuildé avec le code F3, dist frais,
show exemple régénéré chargé, Orbit Ensemble en jeu — orbite rayon 2 dans
la sphère vortex r=2.5) :

| constat | preuve |
|---|---|
| zones à effets live dans le backend | `list_zones` retourne vortex_inertial + wind intacts après chargement du .hfg régénéré |
| vortex visible au rendu | sphère wireframe dans le viewer 3D, objets tourbillonnant capturés |
| stabilité en régime | rayon borné sur 15 s mesuré (max ~3.5 u, moyennes 1.6-1.8) — cycle limite, pas de divergence |
| continuité | aucune téléportation dans l'échantillonnage fin — mouvement frame-à-frame continu |
| recall de cue | exécuté end-to-end avec le fichier régénéré (crossfade observé) |

### Enseignements non triviaux — pour l'éprouvé owner

1. **La composition orbit × vortex est perpendiculaire dans le show exemple.**
   Les orbites du catalogue de presets sont verticales (plan xz — z est la
   hauteur, convention maison) ; le vortex tourne en xy (horizontal). Il
   tire les objets HORS de leur plan d'orbite — oscillation en profondeur
   mesurée, look chaotique-3D dramatique. Ni bug ni démo plane de
   capture/libération : un choix esthétique à éprouver. Si une lecture plus
   lisible est voulue, une orbite plane xy dans le slot showcase suffit
   (param `plane` du Circular) — décision owner, pas encore tranchée.
2. **Le loom monte haut** — 400-650°/s en régime sur orbite r=2 +
   strength 2.5, pointe à ~1150°/s pendant le crossfade de recall. La
   mesure s'inflate aux petits rayons, mais l'énergie de la composition
   (entraînement 2/s, κ=1) est forte — confirme que strength/κ/τ sont à
   calibrer au ressenti en conditions réelles.
