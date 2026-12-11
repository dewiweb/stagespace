# Dev Bridge / Remote UI — backend réel dans un navigateur

Le bridge expose **le backend Tauri complet** (commands IPC + events)
sur HTTP+SSE. Le frontend React le consomme via un shim
`__TAURI_INTERNALS__` : tout ce que l'UI fait en webview passe par le
même dispatch IPC, le vrai `AppState`, le vrai `MergeRuntime` — OSC,
superviseur, plugins WASM compris.

Deux modes, **même code** (`src/bridge_server.rs`) :

- **In-app (remote UI)** — le bridge tourne *dans* l'application Tauri,
  en parallèle de la webview desktop. Activable à chaud depuis
  **Settings → Réseau → Remote UI** (persisté, ré-appliqué au boot) ou
  via `STAGESPACE_BRIDGE_BIND` au lancement. UI desktop + navigateurs
  distants pilotent **le même show vivant** — les events (`listen_any`)
  sont broadcast aux deux.
- **Headless (tests)** — `tests/dev_bridge.rs` construit une mock app
  (`MockRuntime`) et sert la même boucle : E2E réel depuis Puppeteer
  sans webview.

```
navigateur ──GET / + assets──▶ bridge_server ── frontend dist (asset_resolver / disque)
navigateur ──POST /invoke──▶ bridge_server ──webview.on_message──▶ dispatch IPC réel
navigateur ◀──SSE /events─── bridge_server ◀──listen_any────────── event_sink backend
```

**Une seule URL : `http://<ip>:4173/`** — le bridge sert aussi le
frontend buildé sur son propre port (in-app : `asset_resolver`, dist
embarqué en prod et lu depuis `frontendDist` en dev ; headless : dist
lu sur disque). L'`index.html` servi porte le marqueur
`__STAGESPACE_SELFHOST__` : `tauri-bridge.js` en déduit
`bridge = location.origin` — aucun `?bridge=` à taper. Les statiques
sont optionnels : `statics=None` reste un pur pont IPC (GET → 404).

`on_message` est le point d'entrée IPC réel des webviews Tauri
(`get_ipc_response` n'en est qu'un wrapper MockRuntime) : le remote
passe exactement par le chemin de la webview desktop — même
sérialisation, même `invoke_key`, même resolver.

## Éprouvé mécanique — `scripts/e2e_bridge_scenarios.py`

Le harnais Python pilote le bridge headless par `POST /invoke` — le même
chemin IPC que la webview — et éprouve les comportements mesurables du
produit, end-to-end contre le vrai backend :

```
python3 scripts/e2e_bridge_scenarios.py             # build + lance le bridge, 10 scénarios, kill
python3 scripts/e2e_bridge_scenarios.py --running   # bridge déjà lancé sur 4173
```

Scénarios (chacun documenté in situ) :

| # | Éprouvé |
|---|---------|
| S1 | cycle de vie move — activate → positions coulent et **bougent** → stop → plus aucun mouvement |
| S2 | dominance de la position manuelle pendant le jeu + **continuité du fade-poursuite** au release (P4 — pas de snap) |
| S3 | macro scale mesurée quantitativement sur le fil émis (ratio ≈ 2×) |
| S4 | capture cue → stop → recall : le move respawne, le mouvement reprend |
| S5 | graphe invalide (sans Output) rejeté proprement — aucun worker orphelin |
| S6 | **vérité du wire OSC** — ~60 fps × objets en jeu, silence total après stop (rien ne fuit vers le renderer) |
| S7 | **checklist F3** — vortex VectorField : cycle limite borné (pas de divergence) + continuité inter-frames (pas de téléportation) |
| S8 | doctrine End:hold — au stop, les dernières positions deviennent manuelles (console release/peg-out) |
| S9 | doctrine Anchor:current — chaînage move→move sans saut (continuité à la reprise mesurée) |
| S10 | composition du merge — deux moves concurrents isolés, stop sélectif sans casse collatérale |

### Doctrine mesurée — ce que le harnais a établi en l'écrivant

- **Le cache `emitted_positions` persiste après stop** — et c'est correct :
  c'est la dernière vérité connue du renderer (le wire OSC, lui, se tait
  immédiatement — prouvé en S6). Les assertions honnêtes portent sur le
  **mouvement** (`assert_motion` / `assert_no_motion`), pas la présence.
- **Les positions manuelles/held survivent au stop** par design console —
  l'isolation inter-scénarios (`reset_state`) purge moves + manuels +
  macros, dans cet ordre.
- **Le fade-poursuite rampe en ~1 s** — mesurer la destination trop tôt
  capture le milieu du vol.

Écrire un nouveau scénario : fonction `scn_*` + une ligne dans `SCENARIOS`.
Les helpers couvrent l'essentiel : `invoke` (IPC brut), `circle_graph` /
`vortex_graph` / `activate` / `activate_full` (end_mode, anchor_mode…),
`emitted`, `assert_motion` / `assert_no_motion`, `reset_state`.

## Lancer

### In-app (UI desktop + remote simultanés)

**Via Settings** — `Settings → Réseau → Remote UI` : toggle Enable +
bind `host:port` (`127.0.0.1` = cette machine seule, `0.0.0.0` = toutes
interfaces/LAN). Le réglage est persisté et **ré-appliqué au boot** —
l'opérateur distant ne reconfigure rien à chaque lancement. Start/stop
à chaud via `set_remote_ui` / `remote_ui_status` (IPC) : arrêt propre
des listeners SSE et des abonnements d'events (`unlisten`), sans
toucher la webview ni le moteur.

**Via env var** (startup override, ops/deploy) :

```bash
STAGESPACE_BRIDGE_BIND=0.0.0.0:4173 ./stagespace-tauri   # ou npm run tauri dev
# log : [BRIDGE] remote UI started on 0.0.0.0:4173 — no auth, trusted network only
```

Sans activation : le bridge ne démarre pas, coût nul. Un échec de bind
est remonté à l'UI (Settings) ou loggé (env) — jamais fatal pour l'app.

### Headless (tests E2E)

```bash
cd tauri-app/src-tauri
cargo test --test dev_bridge -- --ignored --nocapture
```

C'est un `#[test]` ignoré qui vit indéfiniment (le tuer avec Ctrl+C).
Un second lancement échoue sur `AddrInUse` : normal — vérifier
l'instance existante avec `curl -s -X POST …/invoke`. Bind par défaut
`127.0.0.1:4173`, même env var.

⚠️ **Après un (re)démarrage le pool OSC est vide** — tout
`activate_move` échoue instantanément (`track_index N hors de la liste
OSC globale (0 entrées)`), y compris les replays de slots existants
(leur `movementId` localStorage survit côté frontend mais le backend a
tout perdu). Rejouer d'abord `set_global_osc_ids` (ex.
`{"cmd":"set_global_osc_ids","args":{"oscIds":[1..64]}}`) avant tout
play. Les `movementId`/slots persistés côté navigateur peuvent aussi
désynchroniser `playSlot` (court-circuit "déjà en jeu") — `stopSlot`
par slot (ou `panic`) purge proprement.

## Côté frontend

Le shim `frontend/public/tauri-bridge.js` (chargé par `index.html` en
dev **et** en build de production) s'active dès que
`localStorage.stagespace_ipc_bridge` contient l'URL du pont. Trois
façons de l'armer, par ordre de priorité :

- **Paramètre d'URL** : `?bridge=http://<host>:4173` — persisté en
  localStorage puis retiré de l'URL. `?bridge=off` désactive.
- **localStorage persisté** (d'une arme précédente ou devtools :
  `localStorage.stagespace_ipc_bridge = "http://<host>:4173"` + reload).
- **Selfhost** : page servie par le bridge lui-même →
  `bridge = location.origin`, zéro configuration.

Le shim route `invoke()` → `POST {bridge}/invoke`, `listen()` →
`EventSource {bridge}/events`, et les emits frontend restent locaux
(registry in-page, comme Tauri).

### Pilotage depuis la console — `window.__live`

En DEV, `main.tsx` installe `src/dev/e2eHooks.ts` qui expose les
**vraies instances** des stores Zustand sur `window.__live`
(`score`, `cues`, `graph`, `session`, `moveEditor`, `globalGraph`,
`signalGraph`, `showStatus`, `toasts`) :

```js
window.__live.score.getState().playScore()
window.__live.cues.getState().cues
```

⚠️ **Ne pas importer les stores depuis une eval/console** : en dev
Vite, chaque URL d'import produit un module distinct —
`/src/store/useScoreStore`, `/src/store/useScoreStore.ts` et l'URL
resolue `?t=` post-HMR créent trois stores Zustand **fantômes** que
l'app ne voit pas (écritures invisibles, lectures obsolètes). Les
stores doivent passer par le graphe de modules de l'app —
`e2eHooks.ts` en fait partie. Idem pour les utilitaires
(`scoreResolve`, `scoreSnapshot`…) : les appeler via les actions du
store ou l'UI, pas via un import eval.

Le hook est idempotent — un HMR réinstalle vers les nouvelles
instances. Dead-code éliminé en build production
(`import.meta.env.DEV` + import dynamique).

## UI distante (remote)

Le bridge répond `Access-Control-Allow-Origin: *` et le SSE broadcast
supporte **plusieurs clients simultanés** — plusieurs opérateurs sur
plusieurs postes pilotent le même backend en parallèle (ex. un sur Jeu,
un sur Conduite, + l'écran desktop local).

### Sur le LAN

Machine hôte (moteur + OSC OUT) — un seul port ouvre tout :

```bash
STAGESPACE_BRIDGE_BIND=0.0.0.0:4173 npm run tauri dev &
# ou headless : STAGESPACE_BRIDGE_BIND=0.0.0.0:4173 cargo test --test dev_bridge -- --ignored
#   (le dev_bridge sert frontend/dist — npm run build requis une fois)
```

Poste distant (navigateur) :

```
http://<ip-hôte>:4173/
```

C'est tout — l'UI et l'IPC partagent le port. Un `?bridge=<autre>` ou
un localStorage existant gardent la priorité si l'on veut viser un
autre backend que celui qui sert la page.

Servir le frontend soi-même reste possible (vite `--host`, dist
statique + `?bridge=`) — utile pour dev avec HMR ; en usage show le
single-port est le chemin simple.

### Hors LAN de confiance : tunnel SSH

Aucune auth ni chiffrement sur le bridge — ne jamais exposer `4173` en
`0.0.0.0` hors d'un réseau maîtrisé. Le tunnel est la voie sûre, et le
bind `127.0.0.1` suffit :

```bash
ssh -L 4173:127.0.0.1:4173 user@hôte
# puis http://localhost:4173/
```

## Limites

| Fonction | Headless (mock) | In-app (real) |
|---|---|---|
| Commands IPC, events, OSC IN/OUT, moves, cues, gestes | ✅ réel, identique webview | ✅ idem |
| Contenu du show (slots, cues, setlist, graphes) | ✅ sync live : `set_show_snapshot` pousse l'enveloppe + broadcast `show-state-changed` ; chaque client applique (voir § Sync) | idem |
| Pickers de fichiers (Save/Load, Import .hol) | ❌ pas de fenêtre dans la mock app | ⚠️ le dialog s'ouvre **sur l'écran de l'hôte** |
| `getVersion()` etc. (plugin app) | ⚠️ dégrade (`vdev`) | ✅ réel |
| Audio IN | capté côté hôte | idem (normal) |
| Fenêtres détachées `?view=…` | ✅ — un navigateur distant est une detached window de plus | idem |
| Sécurité | aucune auth — LAN de confiance ou tunnel SSH | idem |
| `set_remote_ui` (toggle) | refuse proprement — pas de webview Wry | ✅ start/stop à chaud |

## Sync du show entre clients

Le backend est le relais d'autorité de l'état *authoring* (slots, cues,
setlist, graphes — tout ce qui n'est pas runtime) :

1. Un client appelle `set_show_snapshot { clientId, envelope }` — le
   backend stocke l'enveloppe (`AppState.show_snapshot`) et émet
   `show-state-changed { clientId }` (webview + SSE).
2. Les **autres** clients reçoivent l'event → `get_show_snapshot` →
   appliquent l'enveloppe à leur store local.
3. Un client ignore l'event portant son propre `clientId` (anti-écho) ;
   un marqueur d'enveloppe comparable évite de ré-appliquer/pousser en
   boucle.

Sémantique : **last-writer-wins convergente** — si deux clients éditent
en même temps, la dernière enveloppe arrivée gagne (console model : le
fichier fait foi). Un remote ne peut pas écraser un show pendant le jeu
(même garde que le load normal).

Les pushs sortants passent par `utils/showSync.ts` (debounce) ; le pull
initial hydrate un navigateur frais au premier accès.

Évolution naturelle si le remote devient un usage show : token d'accès.

## Fichiers

- `tauri-app/src-tauri/src/bridge_server.rs` — listener HTTP, dispatch
  via `webview.on_message` (sérialisé sur un thread dédié), broadcast
  SSE, statiques du frontend (`StaticFiles`/`dir_statics`, marqueur
  selfhost dans index.html), `RemoteUi` (start/stop, `unlisten`
  propre), `spawn_if_enabled` (env `STAGESPACE_BRIDGE_BIND`).
- `tauri-app/src-tauri/src/commands/remote_ui.rs` — `set_remote_ui` /
  `remote_ui_status` (validation du bind, erreurs typées).
- `tauri-app/src-tauri/tests/dev_bridge.rs` — même `serve` sur mock app.
- `tauri-app/src-tauri/src/lib.rs` — `spawn_if_enabled` appelé dans
  `.setup` après `setup_backend_runtime`.
- `tauri-app/frontend/public/tauri-bridge.js` — shim
  `__TAURI_INTERNALS__` activé par localStorage/`?bridge=`.
- `tauri-app/frontend/src/utils/showSync.ts` — orchestrateur de sync
  (subscribe `show-state-changed`, pull initial, push debouncé,
  anti-écho). Monté dans `App.tsx`.
- `tauri-app/frontend/src/utils/showSyncState.ts` — `SYNC_CLIENT_ID` +
  marqueurs d'enveloppe poussée/appliquée.
- `tauri-app/src-tauri/src/commands/file_io.rs` — `set/get_show_snapshot`
  (relais + broadcast `show-state-changed`).
- Events forwardés : liste `EVENTS` dans `bridge_server.rs` (ajouter
  ici tout nouvel event écouté par le frontend). `show-state-changed`
  y figure.

## Automation navigateur — leçons du roadtrip score (2026-12-11)

Leçons éprouvées en pilotant la vraie vue Score par les outils browser
(actes 4-6 du roadtrip, cf. `docs/ROADTRIP.md`) — à relire avant toute
session e2e pour ne pas re-payer les pièges :

**IPC et chargement de show**

- Le body POST est `{"cmd": "...", "args": {...}}` — les réponses sont
  wrappées `{"ok": ...}` / `{"err": ...}` : toujours déwrapper avant
  assertion. Utiliser `payload` au lieu de `args` produit de faux
  échecs silencieux.
- **Charger un show n'est pas une commande IPC** — c'est orchestré
  frontend. Le chemin e2e réel : OSC `/stagespace/show/load <path>`
  (UDP port OSC-IN) → le frontend route vers `loadShowFromPath`.
  ⚠️ la page doit être **prête** avant l'envoi, sinon la commande est
  perdue (renvoyer après chargement de la vue).
- IPC venue : `set_global_osc_ids` avec la clé camelCase `oscIds`.

**Pilotage souris par événements synthétiques — ça marche**, à condition
de respecter la mécanique React/pointer :

- `new PointerEvent(type, {bubbles: true, cancelable: true, clientX,
  clientY, pointerId: 1, isPrimary: true, button: 0, buttons: 1})`
  dispatché sur l'élément trouvé par `document.elementFromPoint(x, y)`.
  Le drag de clip et le resize par poignée fonctionnent ainsi (acte 6).
- **Le scrub de règle exige un drag** (down + *moves* + up) — un clic
  simple ne cherche rien : le scrub est dans le handler `pointermove`.
- Les boutons d'édition se défendent correctement : `✂ split` est
  `disabled` tant que le curseur est hors du clip sélectionné — un clic
  sans effet sur bouton désactivé n'est PAS un bug produit, vérifier
  `.disabled` et `.title` avant de conclure.
- **Piège de mesure des clips superposés** : après dup/deux clips au
  même endroit, `elementFromPoint` ne voit que le dessus — un « drag
  sans effet » peut être une mesure du clip de derrière. La vérité est
  le document, pas les pixels.

**Vérités terrain disponibles dans la page** (le document score n'est
pas exposé sur `window` — ces deux sondes le remplacent) :

- **Espion fetch** — wrapper `window.fetch` en début de session,
  filtrer `/invoke` + `JSON.parse(init.body)` : capture le payload
  `score_timeline_load` exact que le frontend résout au play (positions
 /durations de clips au millième). La preuve la plus forte d'édition.
- **Le `.hfg` sauvegardé** — après un load-from-path, Ctrl+S sauve
  **directement sans dialog** (chemin connu, le backend écrit sur sa
  machine) : relire le fichier = vérité persistée (clips, courbes,
  région de boucle). Ctrl+S est dispatchable par
  `window.dispatchEvent(new KeyboardEvent('keydown', {key:'s', ctrlKey:true, bubbles:true}))`.
