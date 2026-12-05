//! Champs inertiels niveau 2 (F3) — intégration des forces de zones dans un
//! état par objet, en espace canonique. Arrêtés d'architecture (dossier
//! `docs/design/f3-inertial-fields-dossier.md`) :
//!
//! - **couplage κ** (owner 5 déc.) : `canon += (vel_inert + κ·vel_move)·dt`
//!   — κ=1 composition additive pleine (libération naturelle en sortie de
//!   zone), κ=0 capture totale (le move est oublié dans le champ)
//! - **D3** — l'état est minimal : une position canonique persistante + une
//!   vélocité inertielle par objet, rien d'autre. La déviation n'est pas un
//!   accumulateur additionnel : elle se lit dans `canon − base`
//! - **Q1** — l'intégration écrit la position canonique (le 3D/readback la
//!   voient, le post-process global s'applique au-dessus comme pour les moves)
//! - **lifecycle** — base téléportée (panic/recall/pose-snap) : canon suit
//!   positionnellement et la vélocité inertielle est RESET (la téléportation
//!   n'est pas un processus physique, rien ne se conserve à travers) ;
//!   objet repris par l'opérateur (manual/held) : état abandonné, jamais
//!   d'inertie fantôme à la reprise suivante
//! - **containment** — plafond de vitesse `MAX_INERTIAL_SPEED`, jamais de
//!   runaway irrécupérable en live
//! - **dt réel mesuré** — le comportement ne dépend pas du frame rate

use crate::zones::{effect_is_inertial, Zone, MAX_INERTIAL_SPEED};
use nalgebra::Vector3;
use std::collections::{HashMap, HashSet};

/// Vitesse au-delà de laquelle le déplacement de la baseline est une
/// téléportation — même constante que la mesure cinématique, même physique.
const BASE_TELEPORT_SPEED: f64 = 30.0;

/// Constante de temps de la libération (s) — en sortie de toute influence,
/// la déviation et la vélocité inertielle décroissent exponentiellement
/// jusqu'à extinction. Même culture que RELEASE_FADE_SECS : une transition
/// d'une seconde, ni snap ni roue libre.
pub const INERTIAL_RELEASE_TAU: f64 = 1.0;

/// État inertiel d'un objet — thread-local au merge, aucun lock.
#[derive(Debug, Clone, Copy)]
pub struct InertialState {
    /// Position canonique intégrée — persiste de frame en frame.
    pub canon: Vector3<f64>,
    /// Vélocité inertielle (hors couplage move) — intègre les forces.
    pub vel: Vector3<f64>,
    /// Baseline de la frame précédente — sert à dériver `vel_move`.
    pub prev_base: Vector3<f64>,
}

/// Une frame d'intégration inertielle sur les positions canoniques mergées
/// (pre-post-process). `base_positions` est muté : les objets en traitement
/// inertiel voient leur position remplacée par `canon`.
///
/// - `excluded` — objets repris par l'opérateur (manual ∪ held ∪ parked) :
///   jamais de force sur ce que l'opérateur tient, et l'état est abandonné
/// - `measured_vel` — vélocité mesurée (kinematics) pour le seed de capture ;
///   l'approximation d'espace (mesuré post-transform vs canonique) est
///   documentée dans le dossier — acceptable au seed, sans conséquence ensuite
pub fn integrate_inertial_frame(
    states: &mut HashMap<usize, InertialState>,
    base_positions: &mut [(usize, Vector3<f64>)],
    zones: &[Zone],
    excluded: &HashSet<usize>,
    measured_vel: &HashMap<usize, Vector3<f64>>,
    dt: f64,
) {
    if dt <= 0.0 {
        return;
    }
    // Court-circuit : aucune zone inertielle active → tout état résiduel
    // meurt (les zones ont été supprimées ou désactivées — la libération
    // ne doit pas survivre à la disparition du champ).
    if !zones
        .iter()
        .any(|z| z.enabled && effect_is_inertial(z.effect))
    {
        states.clear();
        return;
    }

    for (obj, base) in base_positions.iter_mut() {
        if excluded.contains(obj) {
            states.remove(obj);
            continue;
        }
        // Position physique de l'objet : canon s'il est suivi, base sinon
        // (au seed les deux coïncident).
        let canon_pos = states.get(obj).map(|st| st.canon).unwrap_or(*base);
        // Zones inertielles agissant sur cet objet. L'influence est évaluée
        // à la position BLENDÉE `(1−κ)·canon + κ·base` — arrêté κ (dossier
        // F3 §6) lu à la lueur de son propre plan de tests (« libération :
        // la base sort de la zone → l'objet rejoint ») : les forces centrales
        // du vortex piègent positionnellement toute composition advective,
        // si bien que sans ce mécanisme la sortie du move ne libère JAMAIS,
        // même à κ=1. Le blend rend la capture κ-dépendante :
        // - κ=1 : l'influence est gouvernée par la base — capture complète
        //   tant que le move est dans la zone, libération continue et
        //   naturelle quand il en sort (l'influence retombe, la déviation
        //   s'amortit — le critère 4 du dossier, littéralement)
        // - κ=0 : influence au canon — capture totale, la libération
        //   n'arrive que par zone-off / lifecycle / décrochage physique
        // - entre les deux : la libération est d'autant plus lente que κ
        //   est faible — le spectre musical de l'arrêté
        let active: Vec<(&Zone, f64)> = zones
            .iter()
            .filter(|z| z.enabled && effect_is_inertial(z.effect) && z.applies_to(*obj))
            .map(|z| {
                let k = zone_coupling(z);
                let eval_pos = canon_pos * (1.0 - k) + *base * k;
                (z, z.influence(&eval_pos))
            })
            .filter(|(_, inf)| *inf > 0.0)
            .collect();

        match states.get_mut(obj) {
            None => {
                if active.is_empty() {
                    continue;
                }
                // Capture — seed continu : à l'entrée la déviation est nulle
                // (canon = base) et la vélocité inertielle ne porte que la
                // part non couplée de la vélocité mesurée, de sorte que
                // vel_inert + κ·vel_move = vélocité mesurée (pas de saut).
                let kappa = coupling_of(&active);
                let mv = measured_vel
                    .get(obj)
                    .copied()
                    .unwrap_or_else(Vector3::zeros);
                states.insert(
                    *obj,
                    InertialState {
                        canon: *base,
                        vel: mv * (1.0 - kappa),
                        prev_base: *base,
                    },
                );
                // Pas d'intégration à la frame de capture — la prise ne
                // produit aucun mouvement par elle-même.
            }
            Some(st) => {
                let delta_base = *base - st.prev_base;
                let base_speed = delta_base.norm() / dt;
                if base_speed > BASE_TELEPORT_SPEED {
                    // Téléportation (panic/recall/spawn lointain) — canon suit
                    // positionnellement (composition), inertie reset : rien ne
                    // se conserve à travers une discontinuité.
                    st.canon += delta_base;
                    st.vel = Vector3::zeros();
                    st.prev_base = *base;
                    *base = st.canon;
                    continue;
                }
                let vel_move = delta_base / dt;

                if active.is_empty() {
                    // Libération — plus aucune influence : la déviation et la
                    // vélocité décroissent exponentiellement pendant que la
                    // composition continue de suivre la baseline. À κ=0 comme
                    // à κ=1 : hors du champ, tout se normalise — c'est la
                    // sécurité live (et le chemin de sortie à zone-off).
                    // La déviation s'ancre à la base dont elle est issue
                    // (`prev_base`) — l'ancrer à la base COURANTE absorberait
                    // le déplacement de frame de la baseline dans la mesure
                    // et la déviation convergerait vers Δbase/(1−e^(−dt/τ))
                    // au lieu de zéro : l'objet traînerait à ~2 u derrière
                    // un move à 2 u/s au lieu de le rejoindre.
                    let dev = st.canon - st.prev_base;
                    let decay = (-dt / INERTIAL_RELEASE_TAU).exp();
                    let dev = dev * decay;
                    st.vel *= decay;
                    st.canon = *base + dev;
                    st.prev_base = *base;
                    if dev.norm() < 0.01 && st.vel.norm() < 0.05 {
                        states.remove(obj);
                        // Position inchangée — déviation éteinte.
                        continue;
                    }
                    *base = st.canon;
                    continue;
                }

                let kappa = coupling_of(&active);
                // La force couple à la vélocité inertielle SEULE, pas à la
                // composition — c'est la lecture cohérente de l'arrêté κ
                // (dossier §6) : entraîner la vélocité totale vers la
                // rotation cible absorberait κ·vel_move dans le champ et
                // κ=1 capturerait autant que κ=0, vidant le paramètre de
                // son sens. Formulation équivalente, physiquement parlant :
                // le champ entraîne la vélocité totale vers
                // « rotation + move couplé » — il ne combat jamais le
                // porteur externe, il ne façonne que ce qu'il possède.
                // Géométrie des forces à la position physique (le vortex
                // est ancré en scène — les objets orbitent son centre),
                // pondérée par l'influence blendée — cf. plus haut.
                let mut force = Vector3::zeros();
                for (zone, inf) in &active {
                    force += zone.vortex_force_raw(&st.canon, &st.vel) * *inf;
                }
                st.vel += force * dt;
                // Containment — plafond de vitesse, jamais de runaway.
                let sp = st.vel.norm();
                if sp > MAX_INERTIAL_SPEED {
                    st.vel *= MAX_INERTIAL_SPEED / sp;
                }
                st.canon += (st.vel + vel_move * kappa) * dt;
                st.prev_base = *base;
                *base = st.canon;
            }
        }
    }
}

/// Couplage κ d'une zone — clampé à [0,1], 1.0 hors vortex inertiel
/// (neutre : composition pleine, aucune capture).
fn zone_coupling(zone: &Zone) -> f64 {
    if let Some(crate::zones::ZoneEffect::VortexInertial { coupling, .. }) = zone.effect {
        coupling.clamp(0.0, 1.0)
    } else {
        1.0
    }
}

/// Couplage effectif multi-zones — pondéré par l'influence de chaque zone
/// (une zone forte domine la sémantique de capture). Les zones superposées
/// de κ différents sont un cas limite assumé comme tel.
fn coupling_of(active: &[(&Zone, f64)]) -> f64 {
    let mut num = 0.0;
    let mut den = 0.0;
    for (zone, inf) in active {
        num += zone_coupling(zone) * inf;
        den += inf;
    }
    if den > 0.0 {
        num / den
    } else {
        1.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::zones::{ZoneEffect, ZoneShape};

    fn vortex_zone(coupling: f64) -> Zone {
        Zone {
            id: "z1".to_string(),
            name: "vortex".to_string(),
            shape: ZoneShape::Sphere {
                center: [0.0, 0.0, 0.0],
                radius: 5.0,
            },
            falloff: 0.5,
            channels: Default::default(),
            objects: None,
            enabled: true,
            effect: Some(ZoneEffect::VortexInertial {
                strength: 1.0,
                radius: 2.0,
                swirl: 0.0,
                coupling,
            }),
            held: false,
        }
    }

    /// Harnais de simulation honnête : la baseline est un état
    /// INDÉPENDANT réécrit dans `positions` avant chaque frame — comme
    /// dans le merge réel où `merge_positions` régénère les positions
    /// sans jamais voir ce que l'intégrateur a écrit. Réécrire la sortie
    /// de l'intégrateur comme baseline rebouclerait le canon en vel_move
    /// fantôme (runaway de double comptage à κ=1).
    struct Harness {
        states: HashMap<usize, InertialState>,
        base: Vector3<f64>,
        pos: Vec<(usize, Vector3<f64>)>,
    }

    impl Harness {
        fn new(base: Vector3<f64>) -> Self {
            Self {
                states: HashMap::new(),
                base,
                pos: vec![(0usize, base)],
            }
        }
        fn step(&mut self, zones: &[Zone], dt: f64) {
            self.pos[0].1 = self.base;
            integrate_inertial_frame(
                &mut self.states,
                &mut self.pos,
                zones,
                &HashSet::new(),
                &HashMap::new(),
                dt,
            );
        }
        fn run(&mut self, zones: &[Zone], n: usize, dt: f64) {
            for _ in 0..n {
                self.step(zones, dt);
            }
        }
        fn canon(&self) -> Vector3<f64> {
            self.pos[0].1
        }
    }

    #[test]
    fn test_capture_seeds_continuously_no_jump() {
        // À la capture, canon = base exactement — la prise ne produit
        // aucun mouvement par elle-même.
        let mut h = Harness::new(Vector3::new(1.0, 0.0, 0.0));
        let zones = vec![vortex_zone(1.0)];
        h.run(&zones, 1, 1.0 / 60.0);
        assert!(h.states.contains_key(&0));
        assert!((h.canon() - Vector3::new(1.0, 0.0, 0.0)).norm() < 1e-9);
    }

    #[test]
    fn test_orbit_stays_bounded_long_run() {
        // Containment/divergence : 120 s simulées sous vortex — l'objet ne
        // doit ni s'échapper à l'infini ni s'effondrer au centre, et sa
        // vitesse reste sous le plafond.
        let mut h = Harness::new(Vector3::new(2.0, 0.0, 0.0));
        let zones = vec![vortex_zone(1.0)];
        let dt = 1.0 / 60.0;
        let mut max_r = 0.0f64;
        let mut min_r = f64::MAX;
        h.run(&zones, 60, dt);
        for _ in 0..120 * 60 {
            h.step(&zones, dt);
            let r = h.canon().xy().norm();
            max_r = max_r.max(r);
            min_r = min_r.min(r);
        }
        assert!(max_r < 5.5, "orbite bornée, max_r={max_r}");
        assert!(min_r > 0.05, "pas d'effondrement au centre, min_r={min_r}");
        // L'orbite converge vers le rayon de capture (2.0) — calibration
        // de la loi polaire, pas seulement bornitude.
        assert!(
            (h.canon().xy().norm() - 2.0).abs() < 0.3,
            "orbite calibrée sur radius, r={}",
            h.canon().xy().norm()
        );
        assert!(
            h.states[&0].vel.norm() <= MAX_INERTIAL_SPEED + 1e-9,
            "plafond de vitesse respecté"
        );
    }

    #[test]
    fn test_zone_disabled_purges_state() {
        // Zone active → capture et orbite. Zone désactivée → purge
        // immédiate : la libération ne survit pas à la disparition du champ.
        let mut h = Harness::new(Vector3::new(2.0, 0.0, 0.0));
        let zones = vec![vortex_zone(1.0)];
        let dt = 1.0 / 60.0;
        h.run(&zones, 300, dt);
        let dev_before = (h.canon() - Vector3::new(2.0, 0.0, 0.0)).norm();
        assert!(dev_before > 0.05, "l'orbite a dévié l'objet: {dev_before}");
        let mut zoff = vortex_zone(1.0);
        zoff.enabled = false;
        let zones_off = vec![zoff];
        h.run(&zones_off, 2, dt);
        assert!(h.states.is_empty(), "zone-off purge l'état inertiel");
    }

    #[test]
    fn test_no_capture_outside_influence() {
        // L'objet hors de toute influence n'est jamais capturé — la position
        // reste strictement la baseline.
        let mut h = Harness::new(Vector3::new(5.0, 0.0, 0.0));
        let mut z = vortex_zone(1.0);
        z.shape = ZoneShape::Sphere {
            center: [0.0, 0.0, 0.0],
            radius: 1.0,
        };
        z.falloff = 0.2;
        let zones = vec![z];
        let dt = 1.0 / 60.0;
        h.run(&zones, 10, dt);
        assert!(h.states.is_empty(), "jamais capturé hors influence");
        assert_eq!(h.canon(), Vector3::new(5.0, 0.0, 0.0));
    }

    #[test]
    fn test_release_decay_mechanism() {
        // Mécanisme de libération, contrôlé directement : état dévié injecté
        // à la main, objet hors de toute influence (base à x=8, zone r≤5.5)
        // — la déviation décroît exponentiellement et l'état finit par
        // s'éteindre, le canon rejoignant exactement la base.
        let mut states = HashMap::new();
        let base = Vector3::new(8.0, 0.0, 0.0);
        states.insert(
            0usize,
            InertialState {
                canon: base + Vector3::new(1.0, 0.5, 0.0),
                vel: Vector3::new(0.5, 0.0, 0.0),
                prev_base: base,
            },
        );
        let mut pos = vec![(0usize, base)];
        let zones = vec![vortex_zone(1.0)];
        let dt = 1.0 / 60.0;
        let dev0 = 1.118f64; // |(1, 0.5)|
                             // Après 1 s (τ), la déviation doit être ~e^-1 de l'initiale
        for _ in 0..60 {
            pos[0].1 = base;
            integrate_inertial_frame(
                &mut states,
                &mut pos,
                &zones,
                &HashSet::new(),
                &HashMap::new(),
                dt,
            );
        }
        let dev1 = (pos[0].1 - base).norm();
        assert!(
            (dev1 - dev0 * (-1.0f64).exp()).abs() < 0.05,
            "décroissance en e^(−t/τ) : dev(1s)={dev1} attendu ~{:.3}",
            dev0 * (-1.0f64).exp()
        );
        // Après 6 s au total, l'état s'est éteint — position exactement base.
        for _ in 0..5 * 60 {
            pos[0].1 = base;
            integrate_inertial_frame(
                &mut states,
                &mut pos,
                &zones,
                &HashSet::new(),
                &HashMap::new(),
                dt,
            );
        }
        assert!(states.is_empty(), "état éteint après quelques τ");
        assert_eq!(pos[0].1, base, "l'objet a rejoint la base");
    }

    #[test]
    fn test_frame_rate_independence() {
        // Critère 6 du dossier : même scénario à 30/60/120 fps simulés —
        // les trajectoires restent proches (intégration en dt mesuré).
        // Scénario : capture au repos puis 5 s d'orbite.
        let run = |fps: f64| -> Vector3<f64> {
            let mut h = Harness::new(Vector3::new(2.0, 0.0, 0.0));
            let zones = vec![vortex_zone(1.0)];
            let dt = 1.0 / fps;
            h.run(&zones, (5.0 * fps) as usize, dt);
            h.canon()
        };
        let c30 = run(30.0);
        let c60 = run(60.0);
        let c120 = run(120.0);
        // Les positions finales sur l'orbite diffèrent par la phase —
        // comparer les RAYONS, invariant de la dynamique (la phase
        // accumule légitimement le moindre epsilon de vitesse angulaire).
        let r30 = c30.xy().norm();
        let r60 = c60.xy().norm();
        let r120 = c120.xy().norm();
        assert!(
            (r30 - r60).abs() < 0.15 && (r60 - r120).abs() < 0.15,
            "rayons d'orbite proches à 30/60/120 fps: {r30:.3}/{r60:.3}/{r120:.3}"
        );
    }

    #[test]
    fn test_velocity_ceiling_enforced() {
        // Critère 7 : une vélocité seedée au-delà du plafond (un objet
        // entrant à 100 u/s mesurés) est ramenée sous le cap dès la
        // première frame d'intégration — jamais de runaway.
        let mut states = HashMap::new();
        let mut pos = vec![(0usize, Vector3::new(2.0, 0.0, 0.0))];
        let zones = vec![vortex_zone(1.0)];
        let dt = 1.0 / 60.0;
        let mut measured = HashMap::new();
        measured.insert(0usize, Vector3::new(100.0, 0.0, 0.0));
        // Frame de capture (seed à la vélocité mesurée, κ=1 → (1−κ)=0
        // en fait — forcer κ=0 pour que le seed porte la vélocité).
        let zones0 = vec![vortex_zone(0.0)];
        integrate_inertial_frame(
            &mut states,
            &mut pos,
            &zones0,
            &HashSet::new(),
            &measured,
            dt,
        );
        assert!(states[&0].vel.norm() > MAX_INERTIAL_SPEED, "seed hors cap");
        // Frames d'intégration : le cap s'applique immédiatement.
        pos[0].1 = Vector3::new(2.0, 0.0, 0.0);
        integrate_inertial_frame(
            &mut states,
            &mut pos,
            &zones,
            &HashSet::new(),
            &HashMap::new(),
            dt,
        );
        assert!(
            states[&0].vel.norm() <= MAX_INERTIAL_SPEED + 1e-9,
            "vélocité cappée: {}",
            states[&0].vel.norm()
        );
    }

    #[test]
    fn test_release_follows_moving_base() {
        // Régression du bug d'ancrage : en libération sur une base EN
        // MOUVEMENT, la déviation mesurée contre la base courante absorbe
        // le déplacement de frame — sans l'ancrage à prev_base elle
        // convergeait vers ~Δbase/(1−e^(−dt/τ)) au lieu de zéro.
        let mut states = HashMap::new();
        let base0 = Vector3::new(8.0, 0.0, 0.0);
        states.insert(
            0usize,
            InertialState {
                canon: base0 + Vector3::new(1.0, 0.0, 0.0),
                vel: Vector3::zeros(),
                prev_base: base0,
            },
        );
        let mut base = base0;
        let mut pos = vec![(0usize, base)];
        let zones = vec![vortex_zone(1.0)];
        let dt = 1.0 / 60.0;
        // Base à 2 u/s — la déviation doit mourir malgré le mouvement.
        for _ in 0..4 * 60 {
            base += Vector3::new(2.0 * dt, 0.0, 0.0);
            pos[0].1 = base;
            integrate_inertial_frame(
                &mut states,
                &mut pos,
                &zones,
                &HashSet::new(),
                &HashMap::new(),
                dt,
            );
        }
        let dev = (pos[0].1 - base).norm();
        assert!(
            dev < 0.05,
            "la déviation meurt sur base mobile, dev={dev} (bug: ~1.98)"
        );
    }

    #[test]
    fn test_teleport_resets_inertia_but_follows_position() {
        let mut h = Harness::new(Vector3::new(2.0, 0.0, 0.0));
        let zones = vec![vortex_zone(1.0)];
        let dt = 1.0 / 60.0;
        h.run(&zones, 120, dt);
        assert!(h.states[&0].vel.norm() > 0.0);
        // Téléportation panic-like : la base saute de 10 unités en une frame.
        h.base = Vector3::new(12.0, 0.0, 0.0);
        h.step(&zones, dt);
        assert_eq!(
            h.states[&0].vel,
            Vector3::zeros(),
            "rien ne se conserve à travers une téléportation"
        );
    }

    #[test]
    fn test_excluded_object_drops_state() {
        let mut h = Harness::new(Vector3::new(2.0, 0.0, 0.0));
        let zones = vec![vortex_zone(1.0)];
        let dt = 1.0 / 60.0;
        h.run(&zones, 120, dt);
        assert!(h.states.contains_key(&0));
        // Reprise opérateur — l'état meurt, jamais d'inertie fantôme.
        let mut excl = HashSet::new();
        excl.insert(0usize);
        h.pos[0].1 = h.base;
        integrate_inertial_frame(
            &mut h.states,
            &mut h.pos,
            &zones,
            &excl,
            &HashMap::new(),
            dt,
        );
        assert!(!h.states.contains_key(&0));
    }

    /// Zone de transit pour les tests de libération : sphère de rayon 2.5
    /// à l'origine — l'influence s'éteint à r=3.0. Orbite cible 1.5.
    fn transit_zone(coupling: f64) -> Zone {
        let mut z = vortex_zone(coupling);
        z.shape = ZoneShape::Sphere {
            center: [0.0, 0.0, 0.0],
            radius: 2.5,
        };
        z.falloff = 0.5;
        if let Some(ZoneEffect::VortexInertial { radius, .. }) = &mut z.effect {
            *radius = 1.5;
        }
        z
    }

    /// Scénario du critère 4 du dossier : la base démarre dans la zone,
    /// traverse à 2 u/s et en sort — puis continue loin au-delà. Renvoie
    /// la déviation finale |canon − base| et la position canonique.
    fn run_transit(coupling: f64) -> (f64, Vector3<f64>) {
        let mut h = Harness::new(Vector3::new(-1.5, 0.0, 0.0));
        let zones = vec![transit_zone(coupling)];
        let dt = 1.0 / 60.0;
        // Capture sur base immobile (0.5 s), puis transit : +x à 2 u/s
        // — la base sort de la zone à t ≈ 2.25 s et continue jusqu'à x=14.5.
        h.run(&zones, 30, dt);
        for _ in 0..8 * 60 {
            h.base += Vector3::new(2.0 * dt, 0.0, 0.0);
            h.step(&zones, dt);
        }
        let dev = (h.canon() - h.base).norm();
        (dev, h.canon())
    }

    #[test]
    fn test_coupling_one_liberates_when_base_exits() {
        // κ=1 — critère 4 du dossier, littéralement : « la base sort de la
        // zone → déviation amortie, l'objet rejoint la trajectoire ».
        // L'influence est gouvernée par la position de la base ; à la
        // sortie les forces s'éteignent et la libération (τ=1 s) ramène
        // l'objet sur son move. Plus de 4 τ après la sortie : déviation
        // quasi nulle.
        let (dev, _canon) = run_transit(1.0);
        assert!(
            dev < 0.15,
            "κ=1 — l'objet rejoint sa trajectoire après sortie de la base, dev={dev}"
        );
    }

    #[test]
    fn test_coupling_zero_stays_captured_when_base_exits() {
        // κ=0 — capture totale : l'influence est évaluée au canon, qui
        // orbite dans la zone — la base a beau sortir et filer à x=14.5,
        // l'objet reste prisonnier du champ (« la libération n'arrive que
        // par zone-off / lifecycle / décrochage physique »).
        let (dev, canon) = run_transit(0.0);
        assert!(
            dev > 5.0,
            "κ=0 — l'objet ne suit pas la base sortante, dev={dev}"
        );
        assert!(
            canon.x.abs() < 4.0,
            "κ=0 — l'objet est resté dans le champ, canon={canon:?}"
        );
    }

    #[test]
    fn test_coupling_zero_capture_ignores_move_inside_zone() {
        // κ=0, base immobile puis lente translation INTERNE à la zone :
        // la part de translation de la baseline ne porte pas du tout —
        // seules les forces du champ meuvent le canon.
        let mut h = Harness::new(Vector3::new(2.0, 0.0, 0.0));
        let zones = vec![vortex_zone(0.0)];
        let dt = 1.0 / 60.0;
        h.run(&zones, 2, dt);
        let canon_before = h.canon();
        for _ in 0..30 {
            h.base += Vector3::new(0.5 / 30.0, 0.0, 0.0);
            h.step(&zones, dt);
        }
        let dx = h.canon().x - canon_before.x;
        assert!(dx < 0.1, "à κ=0 le move ne porte pas, dx={dx}");
    }
}
