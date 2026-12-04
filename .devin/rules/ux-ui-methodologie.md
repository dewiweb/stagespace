# Méthodologie UX/UI — outils d'analyse pour le design d'interactions

Arrêté owner 2026-12. Ces outils gouvernent tout travail de conception
UX/UI dans le projet — ils sont des critères de vérification, pas un
processus. Le dialogue de conception reste la méthode ; ces outils l'arment.

## 1. Le test des deux gouffres (Norman) — critère d'acceptation de chaque geste

Tout geste proposé doit répondre oui aux deux questions :

- **Gouffre d'exécution** — l'utilisateur peut-il prédire l'effet du geste
  AVANT de le faire ? La prévisibilité doit être spatiale ou visible
  (on regarde où l'on appuie), jamais étatique (vérifier un mode ou un
  état caché). Un geste dont l'effet dépend d'un état invisible est rejeté.
- **Gouffre d'évaluation** — l'utilisateur peut-il vérifier ce qui s'est
  passé APRÈS ? Le feedback précède la conséquence (prévisualisation
  pendant le geste) ou la suit immédiatement.

## 2. Le triptyque de l'interaction instrumentale (Beaudouin-Lafon)

Grille de lecture de toute matrice types × états × gestes :

- **Réification** — qu'est-ce qui existe comme objet manipulable dans le
  système ? (Une trajectoire est un rendu, pas un objet ; un handle est
  le corps-de-manipulation d'un contexte — nommer correctement évite
  les entités fantômes.)
- **Polymorphisme** — le même geste s'applique-t-il à des objets
  différents avec la même signification ? C'est la version formalisée du
  prisme « homogénéiser ou justifier ».
- **Réutilisation** — les sorties d'une action deviennent-elles entrées
  d'une autre ? (Le hold qui devient l'ancre du move suivant est le cas
  canonique du produit.)

## 3. L'analyse d'erreur (Norman) — avant chaque arrêté

Question obligatoire : **quel slip ce geste permet-il ?**

- Capture d'erreur — un geste en attrape un autre (drag objet vs orbite
  sur le même canal)
- Erreur de mode — le même geste a des effets différents selon le mode
  (la faute structurelle de la branche viewer-interactions-vi1)
- Description ambiguë — deux cibles sous le même geste sans ordre de
  résolution visible

Un arrêté sans analyse d'erreur n'est pas un arrêté.

## 4. KLM pour la performance live

Pour les chorégraphies d'interactions en contexte live (Jeu, Conduite) :
comparer les alternatives en coût-temps mesurable (un cycle press-release
complet ≈ 2× le coût d'un geste fluide continu ; loi de Fitts pour le
pointage). La performance experte se mesure, ne se devine pas — le rejet
d'une chorégraphie en deux temps doit pouvoir se justifier en coût, pas
seulement en élégance.

## 5. Les cadres explicitement écartés

- Les processus heavyweight (Design Thinking, Double Diamond, sprints) :
  ils organisent la recherche produit en équipe, pas la grammaire
  d'interaction d'un instrument. Inadaptés à notre situation.
- L'imitation de systèmes de référence (Blender, DCC) comme argument de
  design : une convention n'est valable que si elle répond à un besoin
  réel du produit — la branche vi1 est le contre-exemple fondateur
  (empilement imitatif). Toute proposition doit enlever une divergence
  ou résoudre un problème identifié, sinon elle ne livre pas.

## Rappel des principes transverses actés dans la re-conception

- Homogénéiser ou justifier : chaque divergence de comportement entre
  modes/états/types doit être justifiée par la finalité, ou supprimée.
- Ne pas remplir la grille pour la grille : une combinaison
  geste×modificateur vide est légitime et souvent préférable.
- Un geste = un verbe : la sélection ne change que par ses gestes dédiés.
