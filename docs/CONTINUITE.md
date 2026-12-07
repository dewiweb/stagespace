# Continuité de session — où on en est

Dernière mise à jour : session de consolidation (commits `854d279` → `e896507`).
Tout est commité et poussé sur `main` — arbre de travail propre.

## Direction owner actuelle — consolidation + éprouvé

**« Il faut déjà consolider et éprouver la codebase actuelle »** — pas de
nouveau chantier de features. L'ordre strict de la roadmap est épuisé de
bout en bout (tous chantiers clos, dette active rasée : D1 audit, D2/D5
livrés, D4/D6 gelés par décision). La suite se redéfinira selon l'usage
réel — après l'éprouvé.

## Position dans la consolidation

| Item | État |
|------|------|
| Ligne de base verte | ✅ 672 engines + 165 tauri + 890+19 frontend + 129 e2e CLI |
| C1 — shows exemples validés au chargement | ✅ livré (`854d279`) — les 6 `.hfg` passent par le vrai chemin de chargement |
| **C3 — éprouvé mécanique au bridge** | ✅ **livré (`bc6ec6d`)** — 8 scénarios, voir ci-dessous |
| Parcours d'éprouvé guidé owner | ✅ **`docs/EPROUVE.md`** écrit — la session de ressenti est prête |
| C4 — warnings ts-rs serde | ✅ **livré** — feature `no-serde-warnings` (upstream-sanctionné) : les 6 sites non parsés sont tous deserialization-only (`alias`, `deserialize_with`, `skip_deserializing`), shape sérialisée inchangée, **drift contrats zéro prouvé** (régénération byte-identique). Bonus : dépendance `chrono` inutilisée retirée de rust-engines |
| C2 — migration des 68 `any` de production | ✅ **livré (`e896507`)** — zéro restant, ratchet eslint error en prod ; inconsistances latentes réparées (payload live:state enrichi, deps cross-slice déclarées) |
| Extension scénarios C3 | ✅ **livré (`e58d3c9`)** — S9 anchor chaining, S10 merge multi-moves → **10/10 scénarios** |

## C3 — le harnais d'éprouvé (référence)

`scripts/e2e_bridge_scenarios.py` — pilote le dev bridge headless par le
vrai chemin IPC. **10/10 scénarios verts**. Documenté dans
`docs/dev-bridge.md` § Éprouvé mécanique — y lire la doctrine mesurée
(cache emitted_positions, isolation inter-scénarios, fade-poursuite).

Scénarios : cycle de vie move · dominance manuelle + continuité fade (P4)
· macro quantitative · cue capture/recall · rejet graphe invalide ·
**vérité wire OSC** (60 fps en jeu, silence après stop) · **vortex F3**
(stabilité + continuité) · **end-mode hold** (doctrine console).

Écrire un scénario : fonction `scn_*` + ligne dans `SCENARIOS`. Helpers :
`invoke`, `circle_graph`/`vortex_graph`, `activate`/`activate_full`,
`assert_motion`/`assert_no_motion`, `reset_state`.

## L'éprouvé owner — le gate central

`docs/EPROUVE.md` est le parcours de session complet, organisé en 6 blocs
par ordre de valeur :

1. **F3 vortex — la décision esthétique** (perpendiculaire vs planar) — la
   plus importante, elle débloque une question de design jamais tranchée
2. Séquenceur (S4 canon poly-temporel, courbes, ripple, overdub, release,
   TC varispeed)
3. Viewer interaction reboot (picking, signes rotation/échelle, drag zone,
   press-and-hold, swap-on-ready)
4. Console & live play (extraction CO2, confidence, pads, soundcheck)
5. Perception à l'oreille (distance reality, perceptual meters, venue)
6. Media sync TC out

## Rappels de session

- Ratchet couleurs : tokens `stagespace-*` sémantiques, jamais de classes
  chromatiques Tailwind crues
- Portes de vérification avant commit : engines + tauri + frontend,
  e2e CLI si le CLI est touché, checker de liens docs si docs touchées
- Apostrophes françaises : attention aux titres de tests (esbuild)
- ts-rs : `npm run contracts` après tout changement de type wire Rust
- Décisions owner à ne pas re-questionner : A-BINA hors scope (moteur de
  positions, jamais processeur audio), S4 option B curseur partagé,
  timecode OSC (pas de MTC/LTC)
