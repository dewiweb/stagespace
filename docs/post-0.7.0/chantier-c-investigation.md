# Chantier C — investigation préliminaire (30 nov.)

Constats de l'exploration du 30 nov. — le brouillard graphe démêlé,
la chaîne de perte de données documentée. Base factuelle pour trancher
le sort des nœuds Zone/Velocity (déprécier / parité / référence partagée).

## 1. La mécanique exacte (vérifiée au code)

**Extraction backend** — `update_global_graph` (graph_updates.rs) :
`extract_graph_effects(&graph)` extrait les nodes Zone/Velocity du
graphe global AVANT compilation du post-process, puis
`set_graph_effects` les stocke dans le merge runtime (overrides.rs).
Les nodes vivent donc bien dans **le même graphe global** que
Scale/Rotate/Offset/Output — pas de graphe séparé.

**Push frontend** — `pushGlobalGraph` (useGlobalGraphStore.ts) envoie
les nodes du store éditeur **tels quels**, sans réinjection. Tout ce
qui n'est pas dans le store est détruit au push.

**Preuve live** — état initial : panneau FX affiche 2 graph effects ;
après manipulation éditeur : `list_graph_effects` retourne vide alors
que le panneau affichait toujours 2 (cache store périmé jusqu'au
rechargement de page).

## 2. Les bugs constatés, par gravité

| # | Bug | Conséquence |
|---|---|---|
| C1 | **Perte de données silencieuse** — les nodes Zone/Velocity du fichier (11 nodes) n'apparaissent pas dans le canvas Global FX de l'éditeur (9 nodes rendus, vérifié DOM après fit-view) — un push depuis l'éditeur les détruit sans warning | destruction d'effets du show sans que l'utilisateur le sache |
| C2 | **Cache graph-effects périmé** — le panneau affiche les effets du dernier refresh, pas l'état backend réel | opérateur croit des effets actifs qui n'existent plus (famille des rows fantômes corrigées dans le lot readback) |
| C3 | **Nodes invisibles** — où qu'ils soient filtrés (au load ou au rendu), l'utilisateur ne peut pas les éditer dans le canvas — leur seule interface est le read-only du panneau | chemin d'édition cassé = feature zombie |
| C4 | **Namespace 0-based** — les params texte de ces nodes parlent obj_index | même inconsistance que celle corrigée au panneau |
| C5 | **Onglet « signal » introuvable** — NodeEditor prévoit 3 tabs (sub/global/signal) mais seuls 2 sont visibles dans l'UI actuelle ; le basculement `setActiveTab('signal')` est programmatique (ligne 154) — à clarifier | confusion sur où vit quoi |

## 3. Ce qui reste à établir (investigation, avant de trancher)

1. Où exactement les nodes sont filtrés au load — `stripFrames` ne
   concerne que les frames UI; chercher le filtrage Zone/Velocity dans
   le chemin load show → store éditeur (useGraphStore loadShow?)
2. Le premier push après load envoie-t-il le graphe brut du fichier
   (avec nodes) ou la version store (sans) — détermine si les effets
   survivent au simple chargement
3. Le rôle exact du graphe « signal » vs « global » — les deux extraient-ils
   des effets ? (update_signal_graph existe aussi)
4. Test de non-régression à écrire : push graphe depuis l'éditeur ne
   doit jamais détruire silencieusement des effets — soit les nodes
   sont éditables dans le canvas, soit le push les réinjecte, soit
   le chemin est déprécié et migré explicitement

## 4. Options rappelées (à trancher avec l'owner)

- **Déprécier** — le panneau FX (couche performance) + futur mécanisme
  « épingler au design » couvrent tous les usages ; migration explicite
  des shows existants (les nodes deviennent des zones épinglées)
- **Parité** — rendre les nodes réellement éditables (canvas visible,
  effets positionnels, namespace track) — double maintenance
- **Référence partagée** — node = vue sur une zone du substrate partagé,
  éditée au panneau — architectural le plus propre, le plus de travail

Le constat de zombie-feature (C1+C3) pousse fortement vers déprécier
ou référence partagée : la parité doublerait une surface déjà cassée.
