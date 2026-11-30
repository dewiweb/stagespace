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

## 2. Correction du 30 nov. (session 2) — les faux positifs éliminés

**L'investigation initiale était contaminée** : le chargement du show
avait silencieusement échoué parce qu'un move était en play (le load
OSC est rejeté pendant la lecture — sécurité live). L'éditeur montrait
donc la chaîne par défaut à 9 nodes régénérés, et non le graphe du
fichier. Re-tests avec un état propre :

| Hypothèse initiale | Verdict après re-test |
|---|---|
| C1 — perte de données silencieuse au push | **FAUX POSITIF** — les nodes Zone/Velocity survivent au load, apparaissent dans l'éditeur (11/11, ids d'origine du fichier), sont extraits au push et survivent au reload de page |
| C3 — nodes invisibles/non-éditables | **FAUX POSITIF** — visibles et éditables dans l'onglet Global FX |
| C2 — cache panneau périmé | réel mais mineur (le backend n'avait changé que par manipulation artificielle) |
| C4 — namespace 0-based | **confirmé** — les params texte de ces nodes parlent obj_index |
| C5 — onglet signal introuvable | à clarifier (moins critique) |

## 3. Les vrais problèmes, établis par re-test

| # | Problème | Preuve |
|---|---|---|
| C6 | **Load OSC pendant la lecture : rejet silencieux** — `/stagespace/show/load` avec un move en play ne charge rien, et aucune remontée visible dans l'UI (un nack part peut-être vers le contrôleur OSC, mais l'opérateur à l'écran ne voit rien). A produit une heure d'investigation sur des faux indices | reproductible — deux loads en échec cette session sans aucun signal UI |
| C7 | **`clear_zones`/`clear_channel_modulations` sont correctement scopés** — ne touchent PAS les effets graphe (vérifié empiriquement : zones:1 mod:1 avant et après). La séparation de couches existe déjà côté backend — base saine pour F2 | test direct |
| C8 | **L'extraction fonctionne sur le format du fichier** — push du graphe brut : zone r=2.5 spread + modulation Speed→Spread ×0.12 retrouvées à l'identique | test direct |

## 3b. Ce qui reste ouvert

1. Le rôle exact du graphe « signal » vs « global » — C5
2. La fraîcheur du cache graph-effects du panneau (C2) — devrait
   refresh sur push/ événements backend
3. C6 devrait produire un toast explicite — le rejet est une
   sécurité correcte, c'est le silence qui est le bug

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
