# Continuité de session — où on en est

Dernière mise à jour : session du 6 février (commits `7943f7e` → `7bc098d`).
Tout est commité et poussé sur `main` — arbre de travail propre.

## Position dans l'ordre strict

**Tous les chantiers sont clos** (CONSOLE, 1.0.0, Confiance conduite,
Séquenceur composable, boxing axe A). L'ordre strict mène désormais à la
**dette technique** (« à caser en fin de chantier » — on y est) :

| Item | État |
|------|------|
| D1 — watchdog/supervisor | ✅ **clos par audit** (`ae079d0`) — déjà implémenté au-delà du spec |
| D2 — OSC mapping enrichi | ✅ **livré** (`7bc098d`) — voir ci-dessous |
| **D5 — plugins** | 🔄 **PROCHAIN ITEM — audit à peine commencé** |
| D4 — DSL authoring | ❄️ gelé « pas avant un cas d'usage réel » |
| D6 — per-object post-FX | ❄️ gelé en attente de décision |

## D5 — ce qui reste à faire (taille S)

Trois volets d'après la ligne roadmap (`PLUGINS_WASM`) :

1. **Icône palette** — les plugins n'ont pas d'icône distincte dans la
   palette de nodes. Le fichier pertinent :
   `tauri-app/frontend/src/components/editor/NodePalette.tsx`
   (audit commencé : aucune trace d'icone plugin — vérifier comment les
   nodes natifs rendent leurs icônes et comment un node plugin est
   distingué, probablement via le type `plugin:<name>`)
2. **Tests de rendu palette/params** — couverture de test pour le rendu
   des nodes plugins dans la palette et leurs paramètres dans
   l'inspector
3. **Job CI wasm** — `.github/workflows/ci.yml` n'a AUCUNE trace de
   build wasm (vérifié par grep) — il faut un job qui compile
   `plugin-examples/lemniscate` en wasm32-unknown-unknown pour casser
   la régression côté guest SDK

## D2 — livré cette session (référence)

Trois volets, un commit `7bc098d` :

- `modparam:<rule>:<field>` — pilote scale/offset/min/max des règles
  cinématiques par OSC, résolution par id stable OU nom propre, indice
  d'adresse dans le ModulationInspector
- `#` — wildcard hiérarchique zéro-ou-plus-segments, non capturant,
  indices des `*` invariants
- Aspects Δ/Δ-t par mapping — delta/vélocité du geste routés à la place
  de la valeur brute (encodeurs, jog wheels), transform appliqué à
  l'aspect

Compteurs de tests au moment du push : 668 engines + 165 tauri +
884 frontend + 129 e2e CLI.

## Rappels de session (toujours valides)

- **Éprouvé owner en attente** : beaucoup de lignes roadmap sont
  « livré au code, reste éprouvé owner » — la validation terrain par le
  dev bridge reste à faire sur la plupart des features
- Ratchet couleurs : tokens sémantiques `stagespace-*` jamais de
  Tailwind chromatique brut (test `colorTokens.test.ts`)
- Portes avant commit : `cargo test --lib` + `clippy --all-targets` +
  `fmt --check` sur les deux crates Rust ; `npm run lint && npm test &&
  npx tsc -b` côté frontend (tsc **en mode build**, pas `--noEmit`)
- e2e CLI (`bash tests/e2e_cli_test.sh`) à lancer si le CLI est touché
- Apostrophes françaises dans les titres de tests vitest : échapper
  (esbuild casse sinon)
- Le user parle français — réponses en français

## Décisions owner récentes à ne pas re-questionner

- **A-BINA hors scope** : stagespace ne transporte pas d'audio, c'est un
  moteur de positions — le rendu binaural est le fait du renderer externe
  (SPAT prelisten, Holophonix casque, Max/PD)
- **S4 poly-temporel — option B** : curseur partagé (un seul cursor-set
  par partition, pas de curseurs par clip)
- **Timecode OSC** choisi pour media sync (pas LTC ni MTC)
