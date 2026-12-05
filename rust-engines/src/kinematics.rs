//! Cinématique des objets — mesure de vitesse, accélération et jerk sur les
//! positions finales (post-merge, post-post-process, donc ce que le renderer
//! reçoit réellement), puis modulation des canaux spatiaux par ces mesures.
//!
//! Architecture :
//! - `KinematicState` par objet, thread-local dans le merge thread (pas de lock)
//! - `ChannelModulation` : règles configurables (source → canal, scale/offset/clamp)
//! - `apply_modulations` : calcule les canaux modulés, qui surchargent les
//!   canaux statiques via `SpatialChannels::overlay`

use crate::osc_sender::{SpatialChannel, SpatialChannels};
use nalgebra::Vector3;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::str::FromStr;

/// Source cinématique mesurable sur la trajectoire d'un objet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[ts(export)]
pub enum KinematicSource {
    /// Norme de la vitesse (unités scène / s)
    Speed,
    /// Norme de l'accélération (unités scène / s²)
    Acceleration,
    /// Norme du jerk (unités scène / s³)
    Jerk,
    /// Vitesse angulaire autour du listener (°/s) — mesure perceptuelle :
    /// ω = |d × v| / |d|² en 3D. Une source lointaine rapide bouge
    /// "lentement", une source proche lente bouge "vite". Le point
    /// d'écoute est défini par la règle (`listener`, défaut : origine).
    AngularSpeed,
}

impl FromStr for KinematicSource {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.to_lowercase().as_str() {
            "speed" | "velocity" | "vel" => Ok(KinematicSource::Speed),
            "acceleration" | "accel" => Ok(KinematicSource::Acceleration),
            "jerk" => Ok(KinematicSource::Jerk),
            "angvel" | "angular" | "angular_speed" | "angularspeed" | "perceptual" => {
                Ok(KinematicSource::AngularSpeed)
            }
            _ => Err(format!("Unknown kinematic source: {s}")),
        }
    }
}

/// Serde helper : f64 ±∞ ↔ JSON null (JSON ne représente pas l'infini).
/// `serialize` écrit null pour les valeurs non finies ; `deserialize` lit
/// null comme la borne par défaut du champ.
mod serde_neg_inf {
    use serde::{Deserialize, Deserializer, Serializer};
    pub fn serialize<S: Serializer>(v: &f64, s: S) -> Result<S::Ok, S::Error> {
        if v.is_finite() {
            s.serialize_some(v)
        } else {
            s.serialize_none()
        }
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<f64, D::Error> {
        Ok(Option::<f64>::deserialize(d)?.unwrap_or(f64::NEG_INFINITY))
    }
}
mod serde_pos_inf {
    use serde::{Deserialize, Deserializer, Serializer};
    pub fn serialize<S: Serializer>(v: &f64, s: S) -> Result<S::Ok, S::Error> {
        if v.is_finite() {
            s.serialize_some(v)
        } else {
            s.serialize_none()
        }
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<f64, D::Error> {
        Ok(Option::<f64>::deserialize(d)?.unwrap_or(f64::INFINITY))
    }
}

/// Règle de modulation : source cinématique → canal spatial.
///
/// `value = clamp(source * scale + offset, min, max)`
#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[ts(export)]
pub struct ChannelModulation {
    /// Identité stable — serde default pour la rétrocompat des cues/shows
    /// persistés avant Z1 : une modulation sans id en reçoit un au chargement.
    #[serde(default)]
    pub id: String,
    /// Nom propre affiché — vide par défaut (l'UI affiche alors un
    /// descriptif source→canal), l'utilisateur le renomme librement.
    #[serde(default)]
    pub name: String,
    /// Objet cible — None = tous les objets
    pub object: Option<usize>,
    /// Source cinématique mesurée
    pub source: KinematicSource,
    /// Canal spatial modulé
    pub channel: SpatialChannel,
    /// Facteur d'échelle appliqué à la mesure
    pub scale: f64,
    /// Décalage ajouté après le scale
    pub offset: f64,
    /// Borne basse du résultat (−∞ = pas de borne, sérialisé null)
    #[serde(with = "serde_neg_inf")]
    #[ts(type = "number | null")]
    pub min: f64,
    /// Borne haute du résultat (+∞ = pas de borne, sérialisé null)
    #[serde(with = "serde_pos_inf")]
    #[ts(type = "number | null")]
    pub max: f64,
    /// Position du listener pour `AngularSpeed` (défaut : origine).
    /// `#[serde(default)]` pour la rétrocompat des cues persistées.
    #[serde(default)]
    pub listener: [f64; 3],
    /// État *tenue* (programmer console) — voir `Zone::held`. L'alias serde
    /// migre l'ancien `live_only`.
    #[serde(default, alias = "live_only")]
    pub held: bool,
}

impl ChannelModulation {
    /// Migration douce pré-Z1 : une modulation désérialisée sans identité
    /// en reçoit une — appelé au funnel add_modulation.
    pub fn ensure_identity(&mut self) {
        if self.id.is_empty() {
            self.id = crate::zones::gen_zone_id();
        }
    }

    pub fn new(source: KinematicSource, channel: SpatialChannel, scale: f64) -> Self {
        Self {
            id: crate::zones::gen_zone_id(),
            name: String::new(),
            object: None,
            source,
            channel,
            scale,
            offset: 0.0,
            min: f64::NEG_INFINITY,
            max: f64::INFINITY,
            listener: [0.0, 0.0, 0.0],
            held: false,
        }
    }
}

/// État cinématique d'un objet — positions/vitesses précédentes + mesures
/// lissées. Possédé par le merge thread (aucune synchronisation requise).
#[derive(Debug, Clone, Copy, Default)]
pub struct KinematicState {
    prev_pos: Option<Vector3<f64>>,
    prev_vel: Option<Vector3<f64>>,
    prev_accel: Option<Vector3<f64>>,
    /// Nombre d'échantillons valides accumulés (échauffement des dérivées)
    age: u8,
    /// Dernière position (sert à la vitesse angulaire)
    pos: Vector3<f64>,
    /// Vitesse lissée vectorielle (unités/s) — sert à la vitesse angulaire
    vel_smooth: Vector3<f64>,
    /// Vitesse lissée (unités/s)
    pub speed: f64,
    /// Accélération lissée (unités/s²)
    pub accel: f64,
    /// Jerk lissé (unités/s³)
    pub jerk: f64,
}

impl KinematicState {
    /// Met à jour l'état avec la position finale de l'objet pour cette frame.
    ///
    /// `smoothing` ∈ [0, 1) : coefficient one-pole — 0 = mesure brute,
    /// 0.7 = fort lissage (~3 frames de constante de temps à 60 FPS).
    /// Les dérivées ne sont rapportées qu'une fois assez d'échantillons
    /// accumulés (vitesse : 2, accélération : 3, jerk : 4) pour éviter les
    /// pics parasites à l'apparition de l'objet.
    /// Vitesse instantanée au-delà de laquelle le déplacement observé est
    /// une téléportation, pas un mouvement (F3 — lifecycle de la vélocité
    /// mesurée). À 60 fps, 30 u/s = 0.5 u/frame : aucun mouvement légitime
    /// à l'échelle d'un plateau n'approche ce rythme (même un throw
    /// dramatique reste sous 15 u/s), alors que panic/recall/pose-snap
    /// traversent la salle en une frame. Sans cette détection, la dérivée
    /// positionnelle voit un spike fantôme (~180 u/s pour 3 u de saut)
    /// qui contamine speed/vel_smooth pendant toute la constante de
    /// lissage — et les champs vélocité-dépendants (wind/rail) réagissent
    /// à un fantôme.
    const TELEPORT_SPEED: f64 = 30.0;

    /// Réensemence l'état comme une apparition fraîche à `pos` — utilisé
    /// aux discontinuités : la vélocité après téléportation est nulle par
    /// convention (l'objet « apparaît » immobile à sa nouvelle position,
    /// le mouvement éventuel reconstruit la mesure en quelques frames).
    fn reseed(&mut self, pos: Vector3<f64>) {
        self.prev_pos = Some(pos);
        self.prev_vel = None;
        self.prev_accel = None;
        self.age = 1;
        self.pos = pos;
        self.vel_smooth = Vector3::zeros();
        self.speed = 0.0;
        self.accel = 0.0;
        self.jerk = 0.0;
    }

    pub fn update(&mut self, pos: Vector3<f64>, dt: f64, smoothing: f64) {
        if dt <= 0.0 {
            return;
        }
        let alpha = smoothing.clamp(0.0, 0.99);

        let vel = self
            .prev_pos
            .map(|p| (pos - p) / dt)
            .unwrap_or_else(Vector3::zeros);

        // Téléportation : ne JAMAIS laisser le spike entrer dans le lissage.
        // Limite connue assumée : un saut pendant une frame longue (stall)
        // mesure une vitesse apparente plus faible et peut passer sous le
        // seuil — la contamination résiduelle est proportionnelle au saut,
        // les cas destructeurs (traversées de salle) restent interceptés.
        if self.prev_pos.is_some() && vel.norm() > Self::TELEPORT_SPEED {
            self.reseed(pos);
            return;
        }
        let accel = self
            .prev_vel
            .map(|v| (vel - v) / dt)
            .unwrap_or_else(Vector3::zeros);
        let jerk = self
            .prev_accel
            .map(|a| (accel - a) / dt)
            .unwrap_or_else(Vector3::zeros);

        self.prev_pos = Some(pos);
        self.prev_vel = Some(vel);
        self.prev_accel = Some(accel);
        self.age = self.age.saturating_add(1);
        self.pos = pos;
        self.vel_smooth = alpha * self.vel_smooth + (1.0 - alpha) * vel;

        let raw_speed = if self.age >= 2 { vel.norm() } else { 0.0 };
        let raw_accel = if self.age >= 3 { accel.norm() } else { 0.0 };
        let raw_jerk = if self.age >= 4 { jerk.norm() } else { 0.0 };

        self.speed = alpha * self.speed + (1.0 - alpha) * raw_speed;
        self.accel = alpha * self.accel + (1.0 - alpha) * raw_accel;
        self.jerk = alpha * self.jerk + (1.0 - alpha) * raw_jerk;
    }

    /// Rayon minimal pour la mesure angulaire — une source traversant la
    /// tête de l'auditeur donne une vitesse angulaire grande mais finie.
    const MIN_ANGULAR_RADIUS: f64 = 0.05;

    /// Vitesse angulaire autour d'un point d'écoute (°/s).
    /// ω = |d × v| / r² : la composante transverse de la vitesse rapportée
    /// à la distance — c'est ce que le système auditif perçoit (borne
    /// perceptuelle : au-delà de ~90-180°/s la localisation se brouille).
    /// Vitesse lissée vectorielle (unités/s) — expose la vélocité mesurée
    /// pour les champs de force niveau 1 (wind/rail dépendent de la vitesse).
    pub fn velocity(&self) -> Vector3<f64> {
        self.vel_smooth
    }

    pub fn angular_speed_deg(&self, listener: Vector3<f64>) -> f64 {
        if self.age < 2 {
            return 0.0;
        }
        let d = self.pos - listener;
        let r = d.norm().max(Self::MIN_ANGULAR_RADIUS);
        d.cross(&self.vel_smooth).norm() / (r * r) * (180.0 / std::f64::consts::PI)
    }

    /// Valeur courante d'une source cinématique
    pub fn value(&self, source: KinematicSource) -> f64 {
        match source {
            KinematicSource::Speed => self.speed,
            KinematicSource::Acceleration => self.accel,
            KinematicSource::Jerk => self.jerk,
            // AngularSpeed dépend du listener (paramètre de la règle, pas de
            // l'état) — la mesure est calculée dans apply_modulations.
            KinematicSource::AngularSpeed => 0.0,
        }
    }
}

/// Applique les règles de modulation aux états cinématiques.
///
/// Retourne les canaux modulés par objet — à combiner avec les canaux
/// statiques via `SpatialChannels::overlay` (la modulation a priorité sur
/// les canaux qu'elle cible).
pub fn apply_modulations(
    rules: &[ChannelModulation],
    states: &HashMap<usize, KinematicState>,
) -> HashMap<usize, SpatialChannels> {
    let mut out: HashMap<usize, SpatialChannels> = HashMap::new();
    if rules.is_empty() {
        return out;
    }
    for rule in rules {
        for (obj, state) in states {
            if let Some(target) = rule.object {
                if target != *obj {
                    continue;
                }
            }
            let measured = match rule.source {
                KinematicSource::AngularSpeed => {
                    state.angular_speed_deg(Vector3::from(rule.listener))
                }
                _ => state.value(rule.source),
            };
            // Défense en profondeur : f64::clamp panique si min > max —
            // une règle construite hors from_node_params (deserialization,
            // code direct) avec des bornes inversées ne doit pas tuer le
            // merge thread. On swap plutôt que paniquer.
            let (lo, hi) = if rule.min <= rule.max {
                (rule.min, rule.max)
            } else {
                (rule.max, rule.min)
            };
            let value = (measured * rule.scale + rule.offset).clamp(lo, hi);
            // Ne jamais émettre un canal NaN/inf (mesure ou scale/offset
            // non finis) — ça se propagerait jusqu'à l'OSC.
            if value.is_finite() {
                out.entry(*obj).or_default().set(rule.channel, value);
            }
        }
    }
    out
}

#[cfg(test)]
#[allow(clippy::field_reassign_with_default)]
mod tests {
    use super::*;

    #[test]
    fn test_kinematic_source_from_str() {
        assert_eq!(
            KinematicSource::from_str("speed").unwrap(),
            KinematicSource::Speed
        );
        assert_eq!(
            KinematicSource::from_str("VELOCITY").unwrap(),
            KinematicSource::Speed
        );
        assert_eq!(
            KinematicSource::from_str("accel").unwrap(),
            KinematicSource::Acceleration
        );
        assert_eq!(
            KinematicSource::from_str("jerk").unwrap(),
            KinematicSource::Jerk
        );
        assert!(KinematicSource::from_str("nope").is_err());
    }

    #[test]
    fn test_speed_constant_velocity() {
        let mut st = KinematicState::default();
        let dt = 1.0 / 60.0;
        // Mouvement à 2 unités/s selon x
        for i in 0..10 {
            st.update(Vector3::new(i as f64 * 2.0 * dt, 0.0, 0.0), dt, 0.0);
        }
        assert!((st.speed - 2.0).abs() < 1e-9);
        // Vitesse constante → accélération ~0
        assert!(st.accel < 1e-6);
    }

    #[test]
    fn test_warmup_no_spike() {
        let mut st = KinematicState::default();
        let dt = 1.0 / 60.0;
        // Objet apparaît déjà en mouvement (2 u/s — la frame de déplacement
        // reste sous le seuil de téléportation) — la 1re frame ne doit pas
        // produire de pic d'accélération
        st.update(Vector3::zeros(), dt, 0.0);
        assert_eq!(st.speed, 0.0);
        st.update(Vector3::new(2.0 * dt, 0.0, 0.0), dt, 0.0);
        assert!(st.speed > 0.0);
        assert_eq!(st.accel, 0.0); // pas encore assez d'échantillons
        assert_eq!(st.jerk, 0.0);
    }

    #[test]
    fn test_acceleration_constant() {
        let mut st = KinematicState::default();
        let dt = 0.1;
        // pos = 0.5 * a * t² avec a = 4 → vel = a*t, accel = 4
        for i in 0..20 {
            let t = i as f64 * dt;
            st.update(Vector3::new(0.5 * 4.0 * t * t, 0.0, 0.0), dt, 0.0);
        }
        assert!((st.accel - 4.0).abs() < 0.3);
    }

    #[test]
    fn test_smoothing() {
        let mut smooth = KinematicState::default();
        let mut raw = KinematicState::default();
        let dt = 1.0 / 60.0;
        // Échauffement à l'arrêt
        for _ in 0..5 {
            smooth.update(Vector3::zeros(), dt, 0.8);
            raw.update(Vector3::zeros(), dt, 0.0);
        }
        // Saut de position modéré (0.2u en 1/60s = 12 u/s — sous le seuil
        // téléportation) : la mesure brute voit toute la vitesse, la lissée
        // monte progressivement
        smooth.update(Vector3::new(0.2, 0.0, 0.0), dt, 0.8);
        raw.update(Vector3::new(0.2, 0.0, 0.0), dt, 0.0);
        assert!(raw.speed > 0.0);
        assert!(smooth.speed < raw.speed);
        // Quand l'objet s'arrête, la brute retombe à 0 immédiatement
        // alors que la lissée garde une traîne
        smooth.update(Vector3::new(0.2, 0.0, 0.0), dt, 0.8);
        raw.update(Vector3::new(0.2, 0.0, 0.0), dt, 0.0);
        assert_eq!(raw.speed, 0.0);
        assert!(smooth.speed > raw.speed);
    }

    #[test]
    fn test_teleport_reseeds_no_phantom_velocity() {
        // F3 lifecycle — panic/recall/pose-snap traversent la salle en une
        // frame : la dérivée positionnelle ne doit JAMAIS rapporter ce spike
        // (sinon les champs wind/rail réagissent à un fantôme).
        let mut st = KinematicState::default();
        let dt = 1.0 / 60.0;
        // Mouvement établi à 2 u/s
        for i in 0..30 {
            st.update(Vector3::new(i as f64 * 2.0 * dt, 0.0, 0.0), dt, 0.5);
        }
        assert!(st.speed > 1.0);
        // Téléportation de 3u (180 u/s instantané) — panic/recall typique
        let x = 30.0 * 2.0 * dt;
        st.update(Vector3::new(x + 3.0, 2.0, 0.0), dt, 0.5);
        assert_eq!(st.speed, 0.0, "le spike ne doit pas entrer dans le lissage");
        assert_eq!(st.velocity(), Vector3::zeros());
        assert_eq!(st.accel, 0.0);
        // La mesure reconstruit proprement ensuite — l'objet reparti à
        // 2 u/s retrouve sa vitesse en quelques frames, sans traîne fantôme
        for k in 1..10 {
            st.update(
                Vector3::new(x + 3.0 + k as f64 * 2.0 * dt, 2.0, 0.0),
                dt,
                0.5,
            );
        }
        assert!(
            (st.speed - 2.0).abs() < 0.5,
            "speed={} reconstruite",
            st.speed
        );
    }

    #[test]
    fn test_fast_continuous_motion_under_threshold_untouched() {
        // Un throw rapide (10 u/s) reste une mesure légitime — le seuil ne
        // doit pas avaler la physique réelle du plateau.
        let mut st = KinematicState::default();
        let dt = 1.0 / 60.0;
        for i in 0..20 {
            st.update(Vector3::new(i as f64 * 10.0 * dt, 0.0, 0.0), dt, 0.0);
        }
        assert!((st.speed - 10.0).abs() < 1e-9, "speed={}", st.speed);
    }

    #[test]
    fn test_apply_modulations_global() {
        let mut states = HashMap::new();
        let mut st = KinematicState::default();
        st.speed = 3.0;
        states.insert(0usize, st);
        states.insert(1usize, st);

        let rules = vec![ChannelModulation::new(
            KinematicSource::Speed,
            SpatialChannel::Spread,
            0.2,
        )];
        let out = apply_modulations(&rules, &states);
        assert_eq!(out.len(), 2);
        assert!((out[&0].spread.unwrap() - 0.6).abs() < 1e-9);
        assert!((out[&1].spread.unwrap() - 0.6).abs() < 1e-9);
    }

    #[test]
    fn test_apply_modulations_per_object_and_clamp() {
        let mut states = HashMap::new();
        let mut st = KinematicState::default();
        st.speed = 10.0;
        states.insert(0usize, st);
        states.insert(1usize, st);

        let mut rule = ChannelModulation::new(KinematicSource::Speed, SpatialChannel::Gain, 1.0);
        rule.object = Some(1);
        rule.min = -12.0;
        rule.max = 6.0;
        let out = apply_modulations(&[rule], &states);
        assert!(!out.contains_key(&0)); // filtré
        assert_eq!(out[&1].gain, Some(6.0)); // clampé
    }

    #[test]
    fn test_apply_modulations_offset() {
        let mut states = HashMap::new();
        states.insert(0usize, KinematicState::default()); // speed = 0

        let mut rule =
            ChannelModulation::new(KinematicSource::Speed, SpatialChannel::Presence, 2.0);
        rule.offset = 10.0;
        let out = apply_modulations(&[rule], &states);
        assert_eq!(out[&0].presence, Some(10.0));
    }

    #[test]
    fn test_angular_speed_orbiting_object() {
        // Objet en orbite à r=1, vitesse angulaire réelle 1 rad/s → 57.3°/s
        let mut st = KinematicState::default();
        let dt = 1.0 / 60.0;
        for i in 0..120 {
            let t = i as f64 * dt;
            st.update(Vector3::new(t.cos(), t.sin(), 0.0), dt, 0.0);
        }
        let deg = st.angular_speed_deg(Vector3::zeros());
        assert!(
            (deg - 57.2958).abs() < 2.0,
            "angvel={deg}°/s, attendu ~57.3"
        );
    }

    #[test]
    fn test_angular_speed_radial_motion_is_zero() {
        // Mouvement purement radial vers le listener → pas de composante
        // transverse → vitesse angulaire nulle
        let mut st = KinematicState::default();
        let dt = 1.0 / 60.0;
        for i in 0..30 {
            let x = 2.0 - i as f64 * dt; // approche à 1 u/s selon x
            st.update(Vector3::new(x, 0.0, 0.0), dt, 0.0);
        }
        assert!(st.angular_speed_deg(Vector3::zeros()) < 1e-6);
    }

    #[test]
    fn test_angular_speed_far_object_perceived_slower() {
        // Même vitesse linéaire : un objet proche "bouge" perceptuellement
        // plus vite qu'un objet lointain
        let dt = 1.0 / 60.0;
        let mut near = KinematicState::default();
        let mut far = KinematicState::default();
        for i in 0..30 {
            let t = i as f64 * dt;
            near.update(Vector3::new(0.5, t, 0.0), dt, 0.0);
            far.update(Vector3::new(5.0, t, 0.0), dt, 0.0);
        }
        let listener = Vector3::zeros();
        let w_near = near.angular_speed_deg(listener);
        let w_far = far.angular_speed_deg(listener);
        assert!(w_near > w_far * 5.0, "near={w_near} far={w_far}");
    }

    #[test]
    fn test_angular_speed_modulation_rule() {
        // Règle complète : source angvel + listener → canal
        let mut st = KinematicState::default();
        let dt = 1.0 / 60.0;
        for i in 0..120 {
            let t = i as f64 * dt;
            st.update(Vector3::new(2.0 * t.cos(), 2.0 * t.sin(), 0.0), dt, 0.0);
        }
        let mut states = HashMap::new();
        states.insert(0usize, st);
        let rule =
            ChannelModulation::new(KinematicSource::AngularSpeed, SpatialChannel::Presence, 1.0);
        let out = apply_modulations(&[rule], &states);
        // ω orbital = 1 rad/s → ~57.3°/s (indépendant du rayon)
        let v = out[&0].presence.unwrap();
        assert!((v - 57.30).abs() < 2.0, "presence={v}");
    }

    #[test]
    fn test_apply_modulations_inverted_bounds_no_panic() {
        // Règle construite directement (pas via from_node_params) avec
        // min > max — ne doit pas paniquer dans le chemin apply.
        let mut states = HashMap::new();
        let mut st = KinematicState::default();
        st.speed = 10.0;
        states.insert(0usize, st);
        let mut rule = ChannelModulation::new(KinematicSource::Speed, SpatialChannel::Gain, 1.0);
        rule.min = 6.0;
        rule.max = -12.0; // inversé
        let out = apply_modulations(&[rule], &states);
        // bornes swappées → clamp(10, -12, 6) = 6
        assert_eq!(out[&0].gain, Some(6.0));
    }

    #[test]
    fn test_apply_modulations_non_finite_value_skipped() {
        // scale infini → valeur non-finie → canal non émis (pas de NaN en OSC)
        let mut states = HashMap::new();
        let mut st = KinematicState::default();
        st.speed = 1.0;
        states.insert(0usize, st);
        let mut rule = ChannelModulation::new(
            KinematicSource::Speed,
            SpatialChannel::Spread,
            f64::INFINITY,
        );
        rule.offset = 0.0;
        let out = apply_modulations(&[rule], &states);
        assert!(out.get(&0).is_none_or(|c| c.spread.is_none()));
    }
}
