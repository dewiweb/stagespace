# Design note A1.1 — Champs de force environnementaux

Préalable à tout code du jalon 1.0.0. Écrite à partir de l'analyse du code
au 30 nov. 2026, de la roadmap post-0.7.0 (A1) et de l'audit FX du 29-30 nov.
Document de décision — D1-D4 actées, Q1 tranchée (WYSIWYG canonique),
ordre F1-F5 validé par l'owner le 30 nov. 2026.

---

## 1. Ce qui existe déjà — trois briques isolées qui ne demandent qu'à converger

**A. Les effets positionnels de zones** (`zones.rs`, merge) — `repel`,
`attract`, `dampen`, `vortex` : déplacements **memoryless** `f(pos)`,
blendés par l'influence SDF, appliqués au merge sur tout objet non tenu
par l'opérateur. Sans mémoire, sans intégration : retirer la zone arrête
tout net, aucune dérive possible, déterminisme trivial. Plafonnés à
`MAX_ZONE_DISPLACEMENT = 8` unités/frame.

**B. Le nœud `VectorField`** (`engines/vector_field.rs`) — vortex/sink/
source/flow/noise/drawn avec steering inertiel complet : vraie simulation
intégrée, mais **fermée** — c'est un *générateur* de mouvement pour ses
propres objets (engine node, `PhysicsEngine`/`SubOnly`), pas un champ qui
affecte le mouvement des autres. Le mode `drawn` (vecteurs dessinés à la
souris, interpolés IDW) est une UX remarquable qui mérite de survivre.

**C. Le contrat de déterminisme résolu** (`swarm.rs` et toutes les sims) —
intégration incrémentale de fenêtre `[sim_t → t]`, rewind déterministe au
seek arrière, RNG seedé à l'init, état partagé entre recompiles
(`EngineStateStore`, warm-start au hot-swap). **C'est la vraie frontière
technique — toute sim future doit respecter ce contrat**, la physique
elle-même est facile.

**Le constat** : les champs de force environnementaux ne sont pas une
invention ex nihilo — ils sont la généralisation stateful des effets de
zones, sur un substrate (SDF, falloff, objets, couches) déjà en production.

---

## 2. La distinction fondatrice : environmental vs closed-sim

| | **Closed-sim** (existant) | **Environmental** (la cible 1.0.0) |
|---|---|---|
| Exemple | `VectorField`, `swarm` | effets de zones actuels |
| Le champ/sim *génère* le mouvement de ses propres objets | ✓ | — |
| Le champ *modifie* le mouvement d'objets qui ne lui appartiennent pas | — | ✓ |
| Random access temporel (seek, preview) | requis — contrat swarm | non applicable (merge temps réel) |
| Où vit la logique | engine node du graphe, scope Sub | merge runtime, post-merge |

La vision Blender qui nous manque est la colonne environmental : le champ
est **dans la scène**, il affecte tout ce qui la traverse — un move
circulaire, une trajectoire spline, un jeté ballistique, peu importe leur
généalogie. C'est exactement la sémantique des zones spatial FX
(gain/spread) transposée au mouvement — le parallèle noté dans la roadmap
est confirmé par le code : les zones *sont* déjà environnementales pour les
canaux et les déplacements memoryless.

**Décision proposée D1** : les champs de force environnementaux sont des
**extensions du substrate Zone**, pas un système parallèle. Forme SDF,
falloff/influence, filtrage objets, ordre de composition — tout y est.
`ZoneEffect` passe de « déplacement memoryless » à une famille élargie
incluant des champs intégrés.

---

## 3. Le spectre physique — trois niveaux, pas deux

L'analyse du merge révèle que le vrai design space a trois niveaux, pas
simplement « memoryless vs stateful » :

### Niveau 0 — déplacement positionnel memoryless (existant)
`disp = f(pos)` — déflexion instantanée, aucune accumulation.
- vortex actuel : rotation rigide autour du centre, tant que l'objet est dans la zone
- **ne peut pas créer d'orbite** : l'objet est dévié pendant la traversée, point

### Niveau 1 — force memoryless dépendant de la vitesse *mesurée*
`disp = f(pos, vel_mesurée)` — la cinématique est déjà mesurée frame par
frame au merge (le système kinematics du spatial FX !). Drag, friction,
magnétisme proportionnel à la vitesse — riche musicalement, **toujours sans
intégration ni état** : la force répond instantanément au mouvement réel.
Exemples : zone de mélasse (drag ∝ v), coussin d'air (damping vertical),
rail magnétique (force ∝ v le long d'un axe).

### Niveau 2 — force intégrée, inertie vraie
`v' = v + F(pos, v)·dt` — orbites, accumulation de turbulence, comportement
organique. **Exige un état par objet au merge** — le pas architectural
significatif (voir §5).

**Décision proposée D2** : les trois niveaux coexistent comme des modes, pas
comme une hiérarchie. Le niveau 0 est le mode sûr par défaut — déterminisme
trivial, aucune question de lifecycle. Le niveau 1 couvre une large surface
musicale pour un coût nul (la mesure existe déjà). Le niveau 2 est le vrai
chantier 1.0.0 — c'est lui qui demande le contrat de déterminisme.

---

## 4. Le problème architectural central du niveau 2 : où vit l'état ?

Une sim closed échantillonne `f(obj, t)` — random access, contrat swarm.
Le merge est **temps réel séquentiel** — il n'y a ni seek ni preview du
passé. Conséquences :

**a) L'intégration au merge est naturellement séquentielle** — pas besoin
du rewind déterministe de fenêtre. Mais le pas de temps est celui des
frames (60 fps nominal, pas garanti) — l'intégration doit être en `dt`
réel mesuré, pas en pas fixe implicite, sinon le comportement dépend du
frame rate.

**b) L'état cinématique vit au merge, par objet** — `velocities: HashMap<
usize, Vector3>`. C'est un état *nouveau* dans une architecture jusqu'ici
memoryless côté positions (hors anchors/holds). Questions de lifecycle
immédiates :

| Événement live | Comportement proposé |
|---|---|
| **Panic** | vélocités remises à zéro — panic = retour aux origines, point. Un objet qui garde son inertie pendant un panic est dangereux |
| **Cue recall** | reset de l'état champ — le recall est une reconstruction déterministe ; la physique repart des positions du snapshot |
| **Reprise opérateur** (manual/hold/park) | l'objet est exclu des effets (règle existante des zones — « un effet ne déplace jamais ce que l'opérateur tient ») **et sa vélocité est resettée** — sinon la reprise suivante hérite d'une inertie fantôme |
| **Fin de move** (end: hold) | vélocité resettée — hold = gel, pas glisse |
| **Arm/disarm** | aucun effet — le merge tourne dans les deux cas, la physique aussi (cohérent avec la sémantique dry-run : tout se calcule, rien ne part) |

**c) Déterminisme** — redéfini pour le contexte temps réel : même séquence
d'événements live → mêmes positions. Pas de RNG non seedé (turbulence :
bruit spatial seedé, fonction pure de (pos, t) — pas de générateur d'état).
L'horloge est celle du merge, monotone.

**Décision proposée D3** : état inertiel minimal — *vélocités seulement*,
réintégrées dans la position canonique de l'objet à chaque frame. Pas
d'accumulateurs secondaires, pas de mémoire de champ. Plus l'état est
petit, plus les questions de lifecycle ont des réponses simples.

**Q1 — tranchée (owner, 30 nov.) : WYSIWYG canonique.** La vélocité
inertielle écrit dans la position *canonique* de l'objet — visible au
readback et dans le 3D, cohérente entre moves. Une inertie invisible serait
un mensonge d'interface, exactement le genre que l'audit de vérité a passé
des semaines à éliminer. Conséquence : les champs inertiels *écrivent* dans
l'état positions — l'interaction avec anchors/throws/last_canonical est un
point d'attention explicite de F3, pas un détail.

---

## 5. La question des couches — design vs performance (ex-option C)

L'audit FX du 29-30 nov. a mis au jour la double implémentation zones :
nœuds graphe (déclaratif, cue-scopé, subset de features) vs panneau
(dessin 3D, features complètes, dernier mot à l'évaluation). Sans rôles
distincts, c'est une duplication ; avec les champs de force en ligne de
mire, **la clarification devient structurante** — un champ inertiel est
précisément le genre d'objet dont on veut savoir s'il appartient à la
partition ou au geste live.

**Modèle proposé — deux couches aux lifecycles distincts :**

| | **Couche design** | **Couche performance** |
|---|---|---|
| Nature | la partition spatiale du show | l'overlay de l'opérateur |
| Édition | graphe (nœuds) ET panneau — même substrate | panneau uniquement |
| Persistence | show + cues (snapshot) | éphémère par défaut, « épingler » explicite pour la verser au design |
| Évaluation | d'abord | ensuite — **dernier mot assumé et visible** |
| Readback | attribué « design » | attribué « live » — fini les valeurs fusionnées invisibles |

**Ce que ça change par rapport à aujourd'hui** : les zones manuelles
actuelles sont cue-capturées (donc design, contrairement à leur UX
d'overlay). La bascule vers « éphémère par défaut » est un changement de
sémantique breaking — **adopté sans migration (owner, 30 nov.) : l'app est
en développement, aucun utilisateur en production, la rétrocompatibilité
n'est pas une contrainte à ce stade.**

**Relation aux champs** : un vortex inertiel en couche design = élément de
la partition (cue-scopé, déterministe au recall). En couche performance =
geste de l'opérateur (« je pose un tourbillon ici, maintenant ») — et la
question du reset devient triviale : l'overlay disparaît, l'inertie avec.

**Décision proposée D4** : adopter le modèle de couches comme fondation
1.0.0 — indépendamment du sort exact des nœuds graphe Zone/Velocity
(déprécier, parité, ou référence partagée : chantier C proprement dit,
remis sur le tapis comme convenu). La note ne tranche pas C ; elle pose
que les champs naissent dans un monde à couches, quel que soit le sort
des nœuds existants.

---

## 6. Catalogue proposé

| Champ | Niveau | Description | Params clés |
|---|---|---|---|
| **attract / repel** | 0 (existant) | déplacement radial ∝ influence | strength, falloff |
| **vortex** | 0 (existant) | rotation rigide plan horizontal | strength |
| **dampen** | 0→1 naturel | lerp vers centre (0) ou drag ∝ v mesurée (1) | strength |
| **wind / flow** | 1 | force directionnelle constante dans la zone, réponse ∝ v pour le réalisme (traînée) | direction, strength, gust (modulation temporelle seedée) |
| **turbulence** | 1→2 | bruit spatial seedé `noise(pos·scale, t)`, memoryless en niveau 1 (buffet instantané), intégré en 2 (accumulation organique) | scale, strength, seed, octaves |
| **vortex inertiel** | 2 | force tangentielle + correction radiale — vraies orbites, capture/libération | strength, radius, swirl (spirale entrante/sortante) |
| **attracteur ponctuel inertiel** | 2 | gravité 1/d² bornée + slingshot possible | mass, softening |
| **rail / conduit** | 1 | force le long d'une direction ∝ v — guidage magnétique | direction, strength |
| **drawn field** | 1→2 | vecteurs dessinés à la souris interpolés IDW — l'UX du VectorField fermé transposée à l'environnemental | points, idw_power |

Le niveau 1 « depend de la vitesse mesurée » est la surprise méthodologique
de cette note : la mesure cinématique existe déjà au merge pour les
modulations de canaux — **le niveau 1 est gratuit architecturalement**, et
il couvre wind/turbulence-buffet/rail/dampen-v, soit la moitié du catalogue.

---

## 7. Place dans le graphe — la réconciliation avec A1.2/A1.3

La roadmap originale imaginait le premier champ « comme nœud composite du
graphe » (A1.2) et la composabilité « somme vectorielle dans le graphe »
(A1.3). L'analyse environmental vs closed-sim déplace cette vision :

- **Un nœud de graphe ne peut pas être environmental** — le graphe définit
  le mouvement de *ses* objets (Sub) ou post-process tous les mouvements
  (Global). Le nœud Zone actuel est Global/PostProcess/pass-through — les
  champs environnementaux vivent à ce niveau, pas dans les engines.
- **La composition champ × trajectoire n'a pas besoin de somme vectorielle
  explicite** — elle est implicite et physique : la trajectoire amène
  l'objet dans le champ, le champ le dévie, le merge compose. C'est le
  modèle zones actuel et c'est le bon : la « somme » est le déplacement
  blendé par influence, plafonné à MAX_ZONE_DISPLACEMENT.
- Ce qui reste vrai d'A1.3 : plusieurs champs superposés doivent composer
  proprement — c'est exactement la sémantique multi-zones existante
  (blend par influence, ordre des couches).

**Révision proposée de la roadmap** :
- A1.2 devient : « attracteur/vortex inertiel (niveau 2) sur le substrate
  zone — état vélocité au merge, lifecycle recall/panic »
- A1.3 devient : « composition multi-champs — vérifier/étendre le blending
  par influence pour les champs intégrés, ordre des couches »
- Nouvel A1.1.5 intermédiaire possible : « champs niveau 1 (wind, rail,
  turbulence-buffet) — zéro état, validation du substrate ». **C'est le
  vrai premier pas recommandé** — il éprouve l'architecture sans le risque
  du stateful.

---

## 8. Risques et non-goals

**Risques identifiés :**
- *Frame-rate dependence* (niveau 2) — intégration en dt mesuré obligatoire,
  tests à fps variés
- *Inertie fantôme* — tout oubli de reset au recall/reprise/panic produit
  un objet « possédé » — le tableau du §4 est le contrat à tester
- *Plafond de déplacement* — MAX_ZONE_DISPLACEMENT est pensé pour du
  memoryless ; l'inertiel demande un plafond de *vitesse*, pas de
  déplacement par frame
- *La tentation du real-time chaos* — un champ inertiel mal borné peut
  emporter un objet hors scène de façon irrécupérable en live. Containment
  obligatoire (cf. `bounds`/`containment` du VectorField fermé)

**Non-goals explicites (1.0.0) :**
- Collisions inter-objets au niveau environmental (swarm le fait en closed-sim)
- Champs déformables/animés par modulation de paramètres (viendra naturellement
  avec le système de modulation existant — pas besoin de le spécifier ici)
- Extension ABI plugins pour sims stateful (chantier séparé, non requis)

---

## 9. Plan proposé

| Étape | Contenu | Taille |
|---|---|---|
| F1 | Champs niveau 1 : wind, rail, turbulence-buffet — extension de `ZoneEffect`, mesure cinématique existante, zéro état nouveau | M |
| F2 | Couches design/performance : attribution readback, lifecycle éphémère/épinglé (sans toucher aux nœuds graphe — C reste sur le tapis) | M |
| F3 | État vélocité au merge + lifecycle (panic/recall/reprise) + vortex inertiel — le premier vrai champ niveau 2 | L |
| F4 | Catalogue niveau 2 complété (attracteur ponctuel, turbulence intégrée, drawn field environmental) | M |
| F5 | Documentation annexe D + véracité (le workflow établi : audit visuel, captures, annexe à jour) | S |

F1 avant F3 est l'ordre délibéré — **ordre et catalogue validés par l'owner (30 nov.)** : éprouver le substrate sans risque,
puis attaquer l'état. F2 est indépendant et peut glisser avant ou après
F1 — mais les champs inertiels (F3) exigent que la question des couches
soit au moins tranchée conceptuellement, d'où cette note.

---

## 10. F2 — modèle arrêté : intervention live vs contenu de scène

*(Arrêté en session avec l'owner, implémenté dans `8449117` + extension modulations.)*

**Le concept unifié** : toute entité opérateur (zone, modulation) est soit du
**contenu de scène** (capturée dans les cues, restaurée au recall), soit une
**intervention live jetable** — busking. Le système connaissait déjà cette
dualité sans la nommer : un objet **parké** survit aux recalls et au panic —
c'est la même sémantique pour les positions, implémentée ad-hoc.

**Les décisions :**

1. **Contenu de scène par défaut** — une zone/modulation créée dans le panneau
   FX est capturée dans les cues. C'est le bon défaut : ces entités sont le
   plus souvent de la partition spatiale designée, pas du busking, et le
   panneau est une meilleure surface de sculpture que l'éditeur de nodes
   (feedback visuel immédiat).
2. **`live_only` en opt-out** — le flag exclut l'entité des captures de cues
   ET la fait survivre aux recalls (clear sélectif `clear_*_keep_live`).
   Le scénario justifiant le concept : un recall de cue *pendant* une
   intervention live ne doit pas détruire le travail de l'opérateur.
3. **Le .hfg capture tout** — le fichier show embarque l'état de travail
   complet, zones live_only incluses avec leur flag. L'utilisateur trie à
   l'usage. L'asymétrie est cohérente : le cue est un snapshot d'*état de
   scène* (live_only n'en fait partie par définition), le show est le
   *document* complet.
4. **Le graphe reste la couche design structurelle** — les nodes Zone/Velocity
   extraits du graphe sont du design par définition (`live_only: false`
   hardcodé à l'extraction) : le busking jetable ne vit que dans la couche
   panneau.
5. **En live, l'interaction première** est activer/désactiver et tweaker les
   paramètres des entités existantes — l'automatisation par courbes existe
   déjà partiellement dans le score (`zone:<i>:<field>`, `mod:<key>:<field>`).

**Reste à faire dans F2 :** l'attribution readback par couche — chaque valeur
effective attribuée à sa couche responsable (graphe/panneau/modulation/
automation). Indispensable à mesure que les paramètres s'automatisent.
