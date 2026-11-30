# Design note — Zones first-class : sortir les zones du graphe

*Décision arrêtée avec l'owner (30 nov. 2026), direction C retenue.*

## 1. Le problème : une double implementation qui dérive

Deux chemins d'auteur pour les mêmes entités runtime (`Zone`/`ChannelModulation`) :

- **Nodes Zone/Velocity dans le graphe global** — extraits avant compile,
  figés, non-éditables en live, UX node (wiring, params texte)
- **Zones/modulations du panneau FX** — directes au runtime, éditables en
  live, UX formulaire, adressage par index

La preuve que c'est une duplication et non une spécialisation : les nodes
Zone ne connaissent pas les effets F1 (wind/rail/turbulence absents de
`from_node_params` — seuls repel/attract/dampen/vortex y sont parsés).
Deux implémentations qui dérivent, pas deux outils pour deux besoins.

## 2. La cause profonde : erreur de catégorie

Le graphe de STAGESPACE est un **pipeline de transforms** — la donnée coule
de port en port (merge → scale → rotate → offset → output). Une zone n'est
pas une transform : c'est une région déclarative de l'espace. Elle est câblée
en fan-out parasite, extraite avant compile, **ignorée par le pipeline**.
Le compile error « Zone required input port 'in' is not connected » est le
symptôme exact : le système exige de brancher une zone dans un flux auquel
elle ne participe pas. Les nodes Zone/Velocity sont des passagers clandestins
de la structure du graphe.

## 3. La décision : zones first-class hors graphe (C)

- Zones et modulations deviennent des **entités déclaratives first-class** :
  identité stable (id + nom propre), plus d'adressage par index
- Leur surface design existe déjà : **la scène 3D** — manipulation directe,
  wireframes, ⌖ Place. Le formulaire est un détail d'implémentation, pas le
  concept
- Le graphe **reste pur pipelines** — les node types Zone/Velocity sont
  retirés de la palette (avec migration)
- La philosophie graph-driven n'est pas trahie : elle s'applique aux
  transforms. Les zones n'en sont pas

## 4. Migration

- Au load d'un show contenant des nodes Zone/Velocity : conversion en
  entités de la collection (nommées d'après le node id) + warning de
  dépréciation. L'utilisateur sauvegarde → le show est migré
- L'extraction au compile reste en place le temps de la migration, puis
  est retirée avec les node types
- Les cues qui répliquaient le graphe ne changent pas de format — les
  zones extraites migrent au même moment que le graphe qui les portait

## 5. Phases d'implémentation

| Phase | Contenu | Dépendances |
|---|---|---|
| Z1 | **Identité stable** : zones/modulations portent `id` + `name` ; IPC update/remove/automation par id ; l'index devient un détail d'affichage | — |
| Z2 | **Migration** : conversion des nodes graphe au load + warning ; tests sur les shows exemples | Z1 |
| Z3 | **Retrait** : nodes Zone/Velocity hors palette, extraction supprimée, graphe pur | Z2 déployée |
| Z4 | **UX** : panneau repensé autour des noms + manipulation directe 3D (drag center/radius) | Z1 |
| Z5 | Readback par couche (reste de F2) — simplifié : une seule couche « scène » + graphe pur + automation | Z3 |

**État d'avancement** — Z4 interaction livrée en avance sur le plan
(avant Z2/Z3, direction utilisateur) : les zones sont citoyennes de la
scène — toggle visibilité Z (parité T/I), hover-highlight pré-sélection
objets+zones, tap-select unifié, manipulate-mode absorbant drag/resize
(la sélection décide l'ambiguïté, l'objet prime par défaut), menu
contextuel zone (Edit in panel / Enable-Disable / Remove) — le
zoneEditMode orphelin est retiré, `ZoneParams.enabled` enfin câblé.
Reste Z4 : manipulation directe encore à enrichir (box corners ?),
radar 2D non couvert.

**État d'avancement** — Z2 tranche migration livrée : au load d'un show,
les nodes Zone/Velocity du graphe global sont convertis en entités de la
collection nommée (preprocessing du document dans persistenceSlice, avant
tout restore) — conversion fidèle aux parsers rust (flex formats CSV/JSON,
remap track → obj_index avec sentinel no-match jamais élargi, swap min/max),
nommées d'après le label custom du node ou son id, graphe nettoyé des nodes
et de leurs edges, warning opérateur (« save to keep the migration »).
L'extraction backend reste en place pour les graphes non migrés (retrait
Z3). La migration couvre TOUTES les copies du graphe — top-level, snapshots
de cues (qui répliquent le graphe au capture) et clips postGraph/modGraph
du score — avec déduplication par node id (le même node répliqué dans N
copies n'est migré qu'une fois) : validé sur full-feature-show.hfg dont les
7 cues portent chacune une copie des mêmes nodes (8 copies → 1 seule entité,
toutes les copies nettoyées). 12 tests unitaires + test end-to-end du show
exemple verrouillent la conversion. Courbes score migrées à l'adressage sémantique `zone:<name>:<field>`
(scoreParams/scoreSnapshot/scoreValidate) — cohérent avec les modulations,
la clé survit au réordonnancement de la table. Décision utilisateur : pas
de rétrocompat (phase dev) — les 6 shows d'exemples sont PORTÉS vers la
nouvelle implémentation (nodes extraits → collection nommée, graphes
nettoyés, entités anonymes nommées, doublon exact éliminé — l'auteur avait
répliqué la zone du graphe dans la collection à la main). Une zone sans nom
n'est pas adressable par le score — le validateur invite à la nommer.
Unicité des noms de zones respectée au add/update du slice
(`assertZoneNameUnique` — rejet avec toast parlant ; le replay au load
bypass volontairement pour ne pas bloquer les vieux shows). **Z2 complet.**

**Z3 — LIVRÉ (`9ee4130`)** : les capteurs Zone/Velocity ont disparu de
toute la stack — variants de l'enum NodeType, catalogue node_spec (l'éditeur
ne peut plus en créer), extraction, validators capteurs, champs runtime
graph_zones/graph_modulations (la boucle n'évalue plus que la collection),
IPC list_graph_effects, chemin graphZones frontend (slice, render loop,
ZoneVisualization, Radar2D, panneau). −1324 lignes nettes. Suites : 613/613
engines · 130/130 backend · 700/700 frontend · clippy ×2 propres.
**La double implémentation n'existe plus — la collection nommée est
l'implémentation unique.** Historique du scope exploré :

~~**Z3 — scope exploré, chantier pour une session dédiée**~~ :
1. Retirer `extract_graph_effects` du post_process_compiler rust + ses
   tests (tests.rs:548-623) — post-Z2 elle ne sert plus que des graphes
   qui ne peuvent plus exister.
2. Retirer l'IPC `list_graph_effects` et tout le chemin `graphZones` /
   `graphModulations` frontend : spatialFxSlice (state + refresh),
   useRenderLoop (influence + rendu), ZoneVisualization — les « zones de
   graphe » affichées violet dans le viewer disparaissent avec.
3. Empêcher la création de nodes Zone/Velocity dans l'éditeur — attention,
   les types ne sont PAS un registre frontend central : les strings vivent
   dans les documents et le backend, l'éditeur est faiblement typé à cet
   endroit (exploration à reprendre : où le menu de création puise sa
   liste — probablement les catégories de nodeParamSchema).
4. Ordre recommandé : d'abord l'éditeur (incrément frontend seul, vert),
   puis la chirurgie backend+IPC+rendu en une seule passe — les trois
   suites de tests complètes.

**État d'avancement** — Z1 tranche zones livrée : `id` (uuid) + `name` sur
`Zone`, IPC update/remove/add par id, panneau migré (édition/suppression
par identité stable — fin de l'arithmétique d'index mouvant), noms propres
éditables et affichés, migration transparente au funnel `add_zone` pour les
shows/cues pré-Z1. **Différé à Z2** : la même tranche pour les modulations
~~et la migration des courbes score~~ — les modulations ont reçu la même tranche (id+name, IPC par id) ; reste le scheduler qui résout `zone:<i>:<field>`
par index aujourd'hui ; cette migration demande une résolution par nom au
moment de la compile score, chantier propre qui ne doit pas bloquer Z1.

La courbe score `zone:<i>:<field>` migre à `zone:<name>:<field>` en Z2 —
l'adressage par index y est le plus fragile (réordonnancement silencieux).

## 6. Non-goals

- Pas de réécriture du formulaire avant Z4 — le panneau actuel reste
  fonctionnel pendant la migration
- Pas de suppression du graphe global : il garde son rôle de pipeline de
  transforms post-merge, c'est sa nature propre
