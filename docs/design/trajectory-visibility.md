# Visibilité des trajectoires — modèle et contrôles

Journal de design. Décisions owner : 2026-06-08 (session graph-viewer-ux,
suite du handover 2c — le « focus » historique masquait les trajectoires
des autres slots en jeu).

## Usages reconnus

| Usage | Contexte | Besoin |
|---|---|---|
| Paramétrage | réglage radius/speed… | le move édité, refresh à chaque edit |
| Anticipation live | Jeu/Conduite | tout ce qui joue — collisions, lignes de vue |
| Pré-visualisation | avant de lancer un slot | **= même geste que l'édition** (décision 1) |
| Calage relatif | phaser deux moves | couvert par la sélection d'édition + playing |

## Décisions owner (2026-06-08)

1. **Prévisu = édition** — pas de mécanisme séparé : voir la trajectoire
   d'un slot stoppé passe par sa sélection pour édition, point.
2. **Pas de pin per-slot** — le coût d'UI ne vaut pas le bénéfice ; les
   deux sources playing + editing suffisent.
3. **Dimmer, pas cacher** — le focus historique *masquait* les autres
   trajectoires ; désormais elles restent visibles mais atténuées —
   l'awareness collision est préservée pendant le paramétrage.
4. **Comportement identique sur toutes les surfaces** — pas de défaut
   différent Atelier/Jeu/Conduite : une seule règle à apprendre.

## Modèle

Sources de trajectoires (union) quand le toggle « Traj » est actif :

- **Playing** — tous les movements actifs, sans exception
- **Editing** — le slot en cours d'édition, playing ou stoppé
  (sampling offline du graphe de l'éditeur quand il n'a pas de movement)

Rendu :

- Sans sélection d'édition : toutes les trajectoires à l'opacité normale
- Avec sélection d'édition : le slot édité en pleine opacité (dominant),
  les autres dimmées (0.35 → 0.15) — visibles mais en retrait

Dédup : un slot édité qui joue est déjà dans le playing set — pas de
double tracé (la branche offline exige l'absence de movement actif).

Contrôle : le toggle « Traj » existant, rien d'autre — pas d'état
per-slot, pas de mode supplémentaire.
