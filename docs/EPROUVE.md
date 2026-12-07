# Éprouvé owner — parcours de session guidé

*Document de session — à ouvrir pendant l'éprouvé, crayon à la main. Chaque
item coché est reporté dans la ROADMAP (la ligne « reste éprouvé owner »
correspondante tombe). Regroupé par surface pour minimiser les changements
de contexte ; l'ordre des blocs est l'ordre de valeur décroissante.*

## Ce qui est déjà prouvé mécaniquement — ne pas y passer de temps

L'infrastructure CI + le harnais bridge (`scripts/e2e_bridge_scenarios.py`,
8 scénarios) éprouvent déjà sans toi :

- cycle de vie des moves, dominance de la position manuelle, fade-poursuite
  **continu** (P4 — aucun snap mesuré, vitesse plafonnée), macros scale
  quantitatives, cue capture/recall (respawn prouvé), rejet propre des
  graphes invalides
- **vérité du wire OSC** : ~60 fps × objets pendant le jeu, silence total
  après stop — rien ne fuite vers le renderer
- **vortex F3** : cycle limite borné (pas de divergence), continuité
  inter-frames (pas de téléportation)
- doctrine End:hold — positions figées écrites en manuel au stop
- les 6 shows exemples chargent et migrent proprement (test C1)

Ce qui reste est par définition **ta main et ton oreille** : le ressenti,
les signes/sensibilités, les décisions esthétiques.

## Setup de session (2 min)

```
cd tauri-app/src-tauri && cargo test --test dev_bridge -- --ignored --nocapture
# browser → http://localhost:4173 — le show exemple charge depuis le modal
```

Ou l'app desktop si tu préfères le vrai shell — équivalent fonctionnel pour
tout ce qui suit. Le show de référence : `examples/full-feature-show.hfg`
(généré, reproductible) ; les shows hand-authored si tu veux du contenu plus
musical.

---

## BLOC 1 — F3 vortex : la décision esthétique ⚡ *(la plus importante — elle débloque une question de design)*

**Jouer Orbit Ensemble** (orbite rayon 2 dans la sphère vortex r=2.5) :

- [ ] le ressenti capture/libération des objets par le champ est-il **musical** ?
- [ ] **TRANCHE LA QUESTION** : composition perpendiculaire orbite-verticale
      × vortex-horizontal (chaos dramatique 3D actuel — les objets sont
      tirés hors de leur plan d'orbite) **vs** orbite plane xy lisible
      (param `plane` du Circular dans le slot showcase du générateur).
      Ni bug ni défaut — un choix. Réponse : ☐ perpendiculaire / ☐ planar / ☐ les deux selon le contexte
- [ ] si les curseurs sont à ajuster : `INERTIAL_ENTRAIN` / `INERTIAL_RADIAL_GAIN` /
      `MAX_INERTIAL_SPEED` (`rust-engines/src/zones.rs`), `coupling`/`swirl`/`radius`
      par zone dans l'inspector — commits de constantes triviaux, dis ce que tu veux
- [ ] le loom te semble-t-il trop violent ? (mesuré 400-650°/s en régime,
      pointe ~1150°/s au crossfade — énergie forte de la composition)

## BLOC 2 — Séquenceur composable *(le plus gros morceau livré non éprouvé)*

- [ ] **S4 canon poly-temporel** — crée un second curseur (chips transport),
      rate 2× : les strates s'**écoutent** — deux tempi sur la même partition,
      indépendants, pas de massacre quand l'un seek. Puis déphasage fin
      1.00/1.01 : le battement lent est-il lisible/musicalement exploitable ?
- [ ] **S-CRV courbes** — signes et sensibilités des tangentes bezier au
      drag (le plan le dit explicitement : « au ressenti »)
- [ ] **S-EDT ripple edit** — déplacement groupé de clips en mode ripple :
      le comportement est-il celui de tes mains de DAW ?
- [ ] **S-REC overdub** — enregistrer pendant que la partition joue,
      matérialisation à l'ancre curseur : naturel ou surprenant ?
- [ ] **S-END release** — une courbe se tait passé son dernier point et
      relâche le paramètre au live (pas de snap retour) : le relâchement
      se sent-il comme il faut au moment de la reprise de main ?
- [ ] **TC rebase varispeed** — si tu peux émettre un flux TC avec de la
      gigue/dérive : la convergence se regarde (le curseur ne saute jamais,
      slew imperceptible). Sinon : validé mécaniquement, à confirmer en
      conditions réelles un jour de régie

## BLOC 3 — Viewer interaction reboot *(gestes — interface Jeu)*

- [ ] **seuil picking trajectoire 0.15** — tap sur une ligne de trajectoire :
      la désignation accroche-t-elle au bon niveau de tolérance, zoom
      avant comme arrière ?
- [ ] **signe rotation** (handle anneau, 0.5°/px horizontal) — le sens de
      rotation est-il celui de ta main ?
- [ ] **mapping vertical de l'échelle** (extrémités du handle) — jamais
      éprouvé à la main : la direction et la sensibilité sont-elles naturelles ?
- [ ] **drag zone** — jamais éprouvé en live : saisir une zone et la déplacer
- [ ] **press-and-hold 300ms** — le feedback emissive est probablement trop
      faible (noté au plan) : le vois-tu assez ? calibration à dire
- [ ] **swap-on-ready** — les slots ne clignotent pas au re-trigger
      (visuel — le continu est déjà prouvé au backend)
- [ ] release groupé de constellation — l'idée ctrl+tap centroïde est-elle
      bonne à l'usage, ou faut-il autre chose ?

## BLOC 4 — Console & live play

- [ ] **CO2 extraction** — extrais une zone d'une cue vers le live, un move
      vers la bibliothèque, une position vers une autre cue : les trois
      destinations ont-elles la bonne sémantique dans tes mains ?
- [ ] **confidence view** — scope Conf du LiveDrawer : les chips de source
      de contrôle (park/psn/hold/freeze/manual/move/track) et la fraîcheur
      tracker en tonalité santé se lisent-elles d'un coup d'œil ?
- [ ] **play surface** — pads fading (pulse fade in/out), badges M/T :
      le pad dit-il la vérité du son qui bouge encore ?
- [ ] **soundcheck cyclique** — le probe par track identifie-t-il bien
      spatialement chaque source à l'oreille ?

## BLOC 5 — Perception *(réglages à l'oreille — nécessite idéalement un renderer)*

- [ ] **distance reality** — slider master 0-100% (Settings → Salle) :
      l'exagération géométrique compense-t-elle la compression perceptive
      à ton oreille ? quel est ton réglage de croisière ?
- [ ] **perceptual meters** — les bandes °/s des cartes trajectoires
      (imperceptible/lisible/flou) collent-elles à ta perception réelle ?
      le loom ≥0.3 m/s signale-t-il les bons dangers ?
- [ ] **bibliothèque de trajectoires** — tags, sparklines double projection,
      recherche : le browser sert-il la sélection en répétition ?
- [ ] **auto-venue** — remap un show sur une autre géométrie de salle :
      l'adaptation boîte-englobante produit-elle un résultat défendable ?

## BLOC 6 — Media sync

- [ ] **timecode OSC out** — `{prefix}/tc` émis pendant la lecture, silence
      à l'arrêt : un chaser suit-il correctement ton transport ?

---

## À l'issue de la session

1. Chaque case cochée → la ligne ROADMAP correspondante perd son
   « reste éprouvé owner » — dis-moi lesquelles et je les clos
2. Les constantes à ajuster (sensibilités, seuils, énergies F3) → commits
   triviaux, dis les valeurs ou la direction
3. La décision esthétique F3 tranchée → je l'applique au générateur de show
4. Ce qui coince vraiment → nouvelles entrées de dette, hiérarchisées ensemble
