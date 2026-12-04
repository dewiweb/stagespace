# Viewer — re-conception des interactions (2026-12, reboot)

Document de travail de la re-conception UX/UI des viewers, après
l'abandon de la branche `viewer-interactions-vi1`. Référence d'inventaire :
`viewer-interaction-review.md` (audit complet, resté valide — ce document
ne re-inventorie pas, il relit).

## 1. Le verdict et le verbatim

**Verdict owner** : la branche VI1–VI7 était « une énorme fausse bonne
idée » — abandonnée non mergée. La re-conception repart de l'état
pré-branche (main) en **gardant les modes** Select/Manipulate/Assign/Draw
comme socle acquis.

**Verbatim de l'origine** : « j'avais laissé le main sur la réflexion des
sélections multiples. L'audit a alors révélé que le viewer avait été
designé par couches successives sans réellement d'homogénéisation des
comportements entre les modes. »

## 2. Le diagnostic retourné — la médecine est devenue la maladie

L'audit avait correctement diagnostiqué le mal : le viewer est un
empilement de couches sans homogénéisation — la caméra n'est pas au même
endroit selon les modes, le marquee n'existe que dans un mode, le clic
droit a deux sémantiques inversées, Shift porte trois familles de sens.

Mais sa prescription a reproduit la maladie : VI1–VI7 ont **ajouté** —
gizmo TransformControls permanent, compas de navigation, layers-verrous,
curseurs-verbes — au lieu de **retirer** les divergences. Le résultat :
un viewer couvert de machinerie, alors que la partie 3 de l'audit
elle-même posait que « le produit est silencieux ». L'impasse n'invalide
ni l'inventaire ni le diagnostic — elle invalide la logique additive.

**Le prisme de la re-conception** : pour chaque geste, une seule réponse
à la question « que fait-il, dans chaque mode, sur chaque type d'objet ».
Chaque divergence doit être **justifiée par la finalité du mode** ou
**supprimée**. Toute proposition qui n'enlève pas une divergence ne
livre pas.

## 3. Relecture de la matrice — divergence par divergence

Inventaire issu de l'audit (parties 1-2 du review). Verdicts proposés —
les ⬛ sont les décisions owner requises (section 5).

### 3.1 La caméra — la pire incohérence, unifiable sans rien ajouter

| Mode | orbite | pan | zoom |
|---|---|---|---|
| neutre | drag gauche | drag droit | molette |
| manipulate | middle / Alt+drag | — | molette |
| draw | **rien — caméra morte** | — | — |

Aucun ajout nécessaire : les gestes caméra existent déjà, ils ne sont
pas stables. Cible : **orbite = middle-drag ou Alt+drag, pan = right-drag,
zoom = molette — identiques dans tous les modes, draw inclus**. Le drag
gauche cesse d'être caméra partout. ⬛ Le sort du drag-gauche-orbite en
neutre est LA décision comportementale visible (section 5, D1).

Justification possible de la divergence actuelle : en neutre, le drag
gauche n'a rien d'autre à faire (pas de manipulation dans ce mode) —
l'orbite y est une allocation du geste « restant », pas une contradiction.
Lecture stricte : la mémoire musculaire ne connaît pas les modes, la
caméra est infrastructurelle — comme le scroll dans une page, elle ne
dépend pas du contexte. L'audit lui-même la jugeait « non négociable ».

### 3.2 Le clic droit — inversion sémantique à supprimer

Scene : tap droit = menu contextuel (interroger). Draw-edit : clic droit
sur CP = **suppression silencieuse**. Cible : clic droit = interroger
partout, sans exception ; delete CP par le menu ou la touche Suppr.
Aucune justification possible pour l'inversion — suppression pure.

### 3.3 Shift — trois familles de sens pour un modificateur

Actuel : Shift+clic = multi-sélection (accumulation) · Shift+drag handle
= rotation trajectoire · Shift+drag CP = contrainte d'axe (draw).
Cible : **Shift = accumulation, partout, seulement**. La contrainte
d'axe du draw migre vers les touches X/Y/Z en cours de drag (convention
établie, déjà citée par l'audit). La rotation de la trajectoire perd son
geste — ⬛ destination à trancher (D2).

### 3.4 Le marquee — un mode le possède, les autres non

Actuel : marquee seulement en manipulate ; drag-à-vide orbite en neutre.
Si la caméra quitte le drag gauche (3.1), le drag-à-vide devient libre
dans tous les modes — le marquee peut y vivre uniformément. Capture :
objets, plus signalement des zones (Q3 de l'audit — une zone capturée
devient sélection unitaire si aucun objet capturé). ⬛ La sémantique du
marquee en mode assign est une question ouverte (D3) — capture-assigner
serait puissant mais c'est un comportement nouveau, pas une unification.

### 3.5 Le handle de trajectoire — l'incohérence fondatrice est un bug

Le handle lit le centroïde sur les positions live : inerte quand rien ne
joue, gelé à sa dernière position live. Ce n'est pas une divergence de
design — c'est un **bug** (visibilité sans manipulabilité, violation de
la doctrine). Le correctif structural est petit et ne crée aucune
machinerie : le centroïde suit la même union que la visibilité
(positions live si playing, samples offline du graphe édité sinon). Le
chemin d'écriture est déjà contexte-agnostique. **C'est le premier
chantier, indépendant de toute décision de design.**

### 3.6 Les constantes — deux mesures du même geste humain

Dead-zone marquee 4px (draw) vs 6px (scene) ; hit CP 24px vs proximité
objet 40px. Unification dans un module partagé — mécanique, sans décision.

### 3.7 Ce qui est une divergence justifiée — ne pas y toucher

- **Assign : clic = toggle track** — c'est la finalité du mode, la
  divergence est son essence. Justifiée.
- **Draw : grammaire interne du studio spline** — mode modal légitime
  (édition bornée, commit explicite) — SAUF ses violations (caméra morte,
  clic droit, Shift, constantes) qui relèvent de 3.1/3.2/3.3/3.6.
- **Radar vs 3D** : le throw au fling est une grammaire de surface live,
  pas une divergence de mode. Le marquee radar reste souhaitable
  (case libre) mais c'est un chantier de surface, pas d'homogénéisation.

## 4. Ce que la re-conception retire de l'audit — et ce qu'elle en garde

**Rejeté (machinerie additive)** : gizmo TransformControls permanent,
compas de navigation, layers-verrous, curseurs-verbes, atelier modeless
(les modes restent — décision owner).

**Gardé (unifications pures, zéro machinerie nouvelle)** :
1. Caméra unifiée tous modes — des gestes existants, stabilisés
2. Handle union live ∪ offline — le bugfix fondateur, petit et localisé
3. Marquee uniforme au drag-à-vide (conséquence de 1)
4. Discipline des modificateurs — Shift/Ctrl/Alt, une famille chacun
5. Clic droit = interroger partout
6. Constantes unifiées dans un module partagé
7. Signalement des zones au marquee (Q3 — coût quasi nul)
8. Sélection transverse {objets, zones} — le modèle sort du mode
   manipulate : la sélection n'est plus une propriété du mode mais de
   la scène (l'audit partie 2-3 — c'est la colonne vertébrale)

**Principe de sélection visible** : un état visuel de sélection dans la
scène (halo/emissive) est le seul « ajout » retenu — il n'ajoute pas de
machinerie, il rend visible ce qui existe déjà (P5 de l'audit : le
feedback précède la conséquence). ⬛ À confirmer (D4) — même ceci peut
être jugé superflu.

## 5. Décisions owner requises

**D1 — Drag gauche en neutre.** Une fois la caméra sur middle/Alt/right
partout : le drag gauche en neutre devient marquee (uniforme avec
manipulate) — ou reste orbite par habitude (divergence « confort » à
assumer explicitement) ? Lecture stricte : marquee. L'habitude est le
seul argument contraire.

**D2 — Rotation/scale de trajectoire sans gizmo.** Shift+drag étant
condamné et le gizmo rejeté : la rotation vit où ? Options : (a) le
panneau Inspector Move Transform seulement — la manipulation directe ne
couvre que la translation, la précision rotation/scale est une affaire
de valeurs numériques ; (b) un modificateur dédié (ex. Ctrl+Shift+drag —
laid mais rare) ; (c) une poignée d'anneau simple autour du handle —
une seule, pas un gizmo. La molette-sur-handle pour le scale existe
déjà — la garder (cohérent avec molette-sur-zone = resize) ou tout
regrouper ?

**D3 — Marquee en mode assign.** Capture-assignation en rectangle :
puissant pour peupler un move, mais c'est un comportement nouveau.
Ou le marquee y reste une sélection ordinaire sans effet d'assignation ?

**D4 — Feedback de sélection.** Halo/emissive sur la sélection — le
seul ajout envisagé. Confirmé, ou la sélection reste visible seulement
dans les panneaux ?

**D5 — Ordre des chantiers.** Proposition : le bugfix du handle (3.5)
d'abord — indépendant de tout, c'est l'incohérence déclencheuse. Puis
la caméra unifiée (3.1) qui débloque le marquee uniforme. Puis la
discipline modificateurs/clic-droit/constantes (petits retraits).
La sélection transverse en dernier — c'est le chantier structural.
OK pour cet ordre, ou la caméra d'abord parce que c'est le geste le
plus fréquent ?

## 6. Critère d'acceptation de la re-conception

Toute interaction du viewer doit passer trois questions (héritées de la
partie 6 de l'audit, toujours valides) **plus une quatrième, celle du
reboot** :

1. Son niveau d'engagement est-il dans le continuum tap→drag→fling ?
2. Sa conséquence est-elle prévisualisée avant conclusion ?
3. Est-elle réversible par continuité ?
4. **Enlève-t-elle une divergence, ou en ajoute-t-elle une ?** — si la
   proposition n'enlève rien, elle ne livre pas.


---

# PARTIE 2 — La re-conception dialoguée (session 2, 2026-12)

Méthode : ladder cas-par-cas du plus simple au plus complexe, arrêtés
incrémentaux de l'owner. Méthodologie d'analyse inscrite dans
`.devin/rules/ux-ui-methodologie.md` (gouffres de Norman, triptyque
instrumental, analyse d'erreur, KLM live).

## La tournure décisive — l'analyse des systèmes équivalents

L'impasse initiale (« ça ne colle pas ») a été débloquée par l'analyse
comparative des systèmes équivalents (Blender, Maya, Figma, Unity,
consoles, grandMA, Resolume). Quatre lois transverses :

1. **Aucun système cohérent ne partage le clic gauche nu entre caméra et
   contenu** — la caméra vit sur un canal séparé, c'est ce qui rend tout
   le reste simple.
2. L'arbitrage par état de sélection (proposition initiale owner) est
   sans précédent — non condamné mais porteur d'effets de bord.
3. Le gizmo n'est pas une coquetterie Blender, c'est la réponse
   universelle à la sous-détermination du drag écran en 3D.
4. Les modes qui réussissent sont superficiels/lumineux ou momentanés.

L'impasse venait du mélange de DEUX systèmes d'arbitrage simultanés
(état de sélection + familles de modificateurs). Les systèmes qui
marchent n'en ont qu'un.

## Les arrêtés — la grammaire du neutre (complète)

L'arbitrage retenu est **spatial** : le contenu est au contenu, le vide
est à la caméra. On prédit chaque geste en regardant où l'on appuie,
jamais en vérifiant un état.

| Geste | Effet |
|---|---|
| tap sur objet | sélectionne (exclusif) |
| Shift+tap sur objet | toggle — accumulation |
| tap à vide | désélectionne — **invariant posé dans le cas le plus simple** |
| press sur objet + drag | **déplace l'objet — un seul geste fluide, sélectionné ou pas** (arrêté owner — manipulation directe, exit le noun-verb en deux temps) |
| drag à vide | orbite caméra |
| Ctrl+drag à vide | pan caméra — **depuis le vide seulement** (arrêté owner : la caméra n'existe que dans le vide — sécurité gratuite : un Ctrl+tap-release qui dérape ne panne pas) |
| Shift+drag à vide | marquee — résout la circularité par la famille accumulation |
| molette | zoom caméra |
| Ctrl+tap sur objet | release position manuelle |
| tap droit | menu contextuel |
| Ctrl+drag sur objet | — **case vide assumée** (rotation envisagée puis écartée comme fausse bonne idée : pas de pivot naturel pour un point) |

Principes arrêtés dans la foulée :

- **Un geste = un verbe** : la sélection ne change que par ses gestes
  dédiés (tap, Shift+tap, marquee, tap-à-vide) ; le drag ne sélectionne
  jamais, il déplace (option b actée — pas de collapse à la Figma).
- **Distinction tap / tap+drag** fondatrice : le tap est un geste conclu,
  le drag un geste ouvert — le même modificateur peut porter des familles
  différentes selon le type de geste sans collision (Ctrl+tap = retrait,
  Ctrl+drag = caméra).
- **Pas de différenciation par type pour l'instant** — zones et objets
  partagent la grammaire ; le resize de zone reste à l'Inspector.
- **Layers recadrés** : non pas machinerie de visibilité (la branche
  morte) mais **filtre de capture du marquee** — la sélection mixte
  multi-types impossible par construction. Exigence associée : la couche
  active devra être lumineuse (visible en permanence sur la surface).
  À implémenter quand les types d'entités manipulables se multiplieront.

## La hiérarchie des entités — trois tiers d'états

Découverte structurante : les états ne sont pas de même nature.

| Tier | Nature | Gouverne |
|---|---|---|
| Intrinsèque | propriété persistante de l'entité | la sémantique des verbes |
| Contextuel | dépend du contexte opérateur | le ciblage des gestes |
| Transitoire | éphemera d'interaction | le feedback (P5) |

Types inventoriés : objets (7 provenances de position : idle/move/
manual/hold/park/freeze/psn — l'unique complexité intrinsèque du viewer,
localisée dans une seule colonne) · trajectoires (rendus de moves, pas
des entités — non sélectionnables en cohérence) · handle (entité
définitionnelle — le corps-de-manipulation du contexte d'édition, naît
et meurt avec lui) · zones (premières mais simples — `held` programmer
confirmé par le code : la tenue est transverse aux types) · CPs
(internes au draw) · caméra (pas une entité — infrastructure).

## Questions ouvertes à ce point

- La matrice provenance × verbes (la seule colonne vraiment riche :
  drag sur objet move/manual/hold/park/freeze/psn ne veut pas dire la
  même chose — psn et park sont les cas de doctrine critiques)
- Le handle dans la nouvelle grammaire — l'incohérence fondatrice
  reste à résoudre (le bugfix VI2 est toujours pertinent et indépendant)
- La place exacte des modes dans la grammaire homogénéisée — neutre est
  clos, manipulate/assign/draw restent à passer au prisme
- La sécurité live par surface — la manipulation directe en un temps
  est actée, mais la protection contre l'accident audible en Jeu n'est
  pas tranchée (seuil, surface, ou rien)
