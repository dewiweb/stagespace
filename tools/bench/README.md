# Bench OSC — stagespace vs spatializer externe (HOLOPHONIX Designer)

Mesures de bout-en-bout prouvant qui accumule (ou pas) dans la chaîne
OSC. Méthode complète et résultats : `docs/ROADTRIP.md` série L3.

## Principe

L'écho du spatializer (positions réellement appliquées, renvoyées vers
notre port OSC-IN) est un oscilloscope bout-en-bout : comparer la
position **émise** (`get_emitted_positions`) à la position **appliquée**
(écho, lu via mappings `Handler` passifs qui sortent l'adresse de la
noise lane) donne le lag direct. Si le lag croît sous charge soutenue,
le consumer accumule un backlog ; s'il est plat, il suit en temps réel.

## Prérequis

- bridge dev en ligne : `cd tauri-app/src-tauri && cargo test --test dev_bridge -- --ignored`
- `pip install python-osc` (+ `playwright` pour certains scripts)
- le spatializer configuré pour recevoir en 9000 et échoer vers 8001

## Scripts

| Script | Rôle |
|---|---|
| `bench-ramp.py` | rampe 4→8→16→24 objets, drain après arrêt net par niveau |
| `bench-sustained.py` | 24 objets soutenus, gap écho-vs-émis échantillonné en continu |
| `bench-128.py` | stress test 128 tracks rapides (~7700 paquets/s), 6 minutes |

Les scripts pilotent le bridge par HTTP (`/invoke`) — moves réels Rust,
pas de simulation. Ils modifient la venue (`set_global_osc_ids`) et
ajoutent/retirent des mappings d'observation : ne pas jouer avec le
bridge pendant l'exécution.
