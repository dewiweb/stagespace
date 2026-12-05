//! Zones — régions de l'espace qui modulent les canaux spatiaux des objets
//! qui s'y trouvent (P4 — SFFX contrôle-side : l'effet suit la position).
//!
//! Une [`Zone`] définit une forme (sphère ou boîte), une liste de canaux
//! cibles, et une largeur de transition (`falloff`). L'influence ∈ [0,1]
//! est lissée par smoothstep au-delà du bord ; la valeur émise est
//! `lerp(base, zone_value, influence)` où `base` est la valeur courante
//! (statique ou modulée cinématiquement) ou le neutre du canal si absente.
//!
//! Évalué dans le merge thread après les modulations cinématiques, sur les
//! positions finales — comme P2, les zones réagissent au mouvement réellement
//! envoyé au renderer (post-merge, post-macros).

use crate::osc_sender::{SpatialChannel, SpatialChannels};
use nalgebra::Vector3;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// Identité stable d'une zone — générée à la création, jamais réutilisée.
/// Les opérations (update/remove/courbes) s'adressent à elle : l'index
/// dans le Vec runtime est un détail de stockage, pas une identité —
/// il se décale à chaque suppression.
pub type ZoneId = String;

/// Génère une identité de zone — courte, lisible dans les logs et les
/// courbes score (`zone:z-a3f9c2:falloff`), collision-negligeable.
pub fn gen_zone_id() -> ZoneId {
    let h = uuid::Uuid::new_v4().simple().to_string();
    format!("z-{}", &h[..6])
}

/// `true` si la zone porte une identité — les zones désérialisées de
/// shows/cues pré-Z1 n'en ont pas : leurs consommateurs doivent leur en
/// assigner une au chargement (migration douce).
impl Zone {
    pub fn ensure_identity(&mut self) {
        if self.id.is_empty() {
            self.id = gen_zone_id();
        }
    }
}

/// Forme d'une zone d'effet spatial
#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS)]
#[serde(tag = "shape", rename_all = "snake_case")]
#[ts(export)]
pub enum ZoneShape {
    /// Sphère : centre + rayon
    Sphere { center: [f64; 3], radius: f64 },
    /// Boîte alignée sur les axes : coins min/max
    Box { min: [f64; 3], max: [f64; 3] },
}

/// Effet positionnel d'une zone — optionnel ; appliqué par le merge sur la
/// position mergée des objets non-overridés, blendé par l'influence SDF.
/// Sémantique déterministe : `f(pos, t)` pur, pas d'état intégrateur.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "kind", rename_all = "snake_case")]
#[ts(export)]
pub enum ZoneEffect {
    /// Repousse les objets hors de la zone (le long de ∇SDF)
    Repel { strength: f64 },
    /// Tire les objets vers l'intérieur (−∇SDF — face/centre proche)
    Attract { strength: f64 },
    /// Amortit la position vers le centre de la zone (lerp pos→centre × k)
    Dampen { strength: f64 },
    /// Déflexion tangentielle autour de l'axe vertical du centre (radians)
    Vortex { strength: f64 },
    /// Vent — poussée directionnelle constante couplée à la vitesse mesurée
    /// (niveau 1 : memoryless mais vélocité-dépendant). L'objet au repos est
    /// décalé de `direction·strength` ; en mouvement, le terme `−vel·drag`
    /// modèle la traînée : remonter le vent est freiné, le suivre est porté.
    Wind {
        direction: [f64; 3],
        strength: f64,
        /// Couplage à la vitesse mesurée (0 = poussée statique pure)
        drag: f64,
    },
    /// Rail — guidage magnétique le long d'un axe : le déplacement annule la
    /// composante de vitesse perpendiculaire au rail (proportion `strength`,
    /// clampée à [0, 1]). La trajectoire semble se canaliser le long de l'axe.
    Rail { direction: [f64; 3], strength: f64 },
    /// Turbulence — buffet déterministe fonction pure de (pos, t) : somme de
    /// sinusoïdes planes à fréquences incommensurables seedées (niveau 1,
    /// aucune intégration). `scale` = fréquence spatiale, `speed` = débit
    /// temporel des rafales.
    Turbulence {
        scale: f64,
        strength: f64,
        speed: f64,
        seed: f64,
    },
    /// Vortex inertiel — premier champ niveau 2 (F3) : force tangentielle
    /// couplée à la vélocité + correction radiale, INTÉGRÉE dans l'état
    /// inertiel du merge — vraies orbites, capture/libération. Contrairement
    /// aux niveaux 0/1 cet effet ne produit AUCUN déplacement memoryless :
    /// il n'agit que par `effect_force` dans la boucle d'intégration.
    ///
    /// - `strength` : vitesse angulaire cible (rad/s) — le champ entraîne
    ///   vers la rotation solide `ω × r` dans le plan horizontal (x,y)
    /// - `radius` : rayon de capture (unités scène) — la correction radiale
    ///   est un ressort vers cette orbite (0 = ressort vers le centre)
    /// - `swirl` : dérive radiale permanent signée (−1..1 typique) —
    ///   spirale entrante (positif = vers le centre) ou sortante
    /// - `coupling` κ ∈ [0,1] (arrêté owner 5 déc.) : part de la vélocité
    ///   du move qui continue de porter l'objet dans le champ. 1 =
    ///   composition additive pleine (libération naturelle en sortie),
    ///   0 = capture totale (le move est oublié dans le champ).
    VortexInertial {
        strength: f64,
        radius: f64,
        swirl: f64,
        coupling: f64,
    },
}

/// Coefficient d'entraînement vélocité des champs niveau 2 (1/s) — même
/// ordre que l'amortissement du throw (2/s), culture du codebase. C'est le
/// couplage qui rend la force dissipative et l'orbite stable : la vitesse
/// propre de l'objet est rattrapée par la rotation cible.
pub const INERTIAL_ENTRAIN: f64 = 2.0;

/// Gain de la cible de vitesse radiale (1/s par unité d'écart au rayon
/// cible) — la composante radiale de la vitesse n'est pas corrigée
/// positionnellement (ressort classique, trop faible contre la dérive
/// géométrique de l'intégration) mais relaxée vers `−(r − radius)·GAIN` :
/// l'objet converge vers son orbite à vitesse proportionnelle à l'écart,
/// sans rigidifier le mouvement (sinon on retrouve du niveau 0).
pub const INERTIAL_RADIAL_GAIN: f64 = 2.0;

/// Plafond de vélocité inertielle (unités scène/s) — containment
/// OBLIGATOIRE (spec F3 §8 : plafond de vitesse, pas de déplacement).
/// 15 u/s couvre le geste dramatique sans jamais permettre un runaway
/// irrécupérable en live. Curseur tunable owner, même culture que
/// RELEASE_FADE_SECS.
pub const MAX_INERTIAL_SPEED: f64 = 15.0;

/// `true` si l'effet est un champ niveau 2 — force intégrée dans l'état
/// inertiel du merge, aucun déplacement memoryless. La boucle merge traite
/// ces zones dans la passe inertielle (espace canonique), jamais dans
/// `zone_displacement`.
pub fn effect_is_inertial(effect: Option<ZoneEffect>) -> bool {
    matches!(effect, Some(ZoneEffect::VortexInertial { .. }))
}

/// `true` si l'effet dépend de la vitesse mesurée — le merge doit alors
/// maintenir la cinématique même sans modulation de canaux. Les champs
/// niveau 2 en dépendent aussi : la vélocité mesurée est le seed de
/// capture de l'état inertiel (continuité, pas de saut à la prise).
pub fn effect_needs_velocity(effect: Option<ZoneEffect>) -> bool {
    matches!(
        effect,
        Some(ZoneEffect::Wind { .. })
            | Some(ZoneEffect::Rail { .. })
            | Some(ZoneEffect::VortexInertial { .. })
    )
}

/// Vecteur de turbulence déterministe — somme de 3 sinusoïdes planes à
/// directions/phases incommensurables dérivées du seed par hash. Fonction
/// pure de (pos, t) : spatialement cohérente (des objets proches subissent
/// un buffet voisin), temporellement lisse, aucune mémoire. Composantes
/// dans [-1, 1] environ avant normalisation par le nombre d'ondes.
pub fn turbulence_vec(
    pos: &Vector3<f64>,
    scale: f64,
    speed: f64,
    t: f64,
    seed: u64,
) -> Vector3<f64> {
    use std::f64::consts::TAU;
    let mut out = Vector3::zeros();
    for wave in 0..3u64 {
        // Hash du (seed, wave) → direction unitaire, fréquence et phase.
        let mut h = seed
            .wrapping_mul(0x9E3779B97F4A7C15)
            .wrapping_add(wave.wrapping_mul(0xC2B2AE3D27D4EB4F))
            .wrapping_add(0x165667B19E3779F9);
        h ^= h >> 30;
        h = h.wrapping_mul(0xBF58476D1CE4E5B9);
        h ^= h >> 27;
        h = h.wrapping_mul(0x94D049BB133111EB);
        h ^= h >> 31;
        let a1 = ((h & 0xFFFF) as f64 / 0xFFFF as f64) * TAU;
        let a2 = (((h >> 16) & 0xFFFF) as f64 / 0xFFFF as f64) * std::f64::consts::PI;
        let phase = (((h >> 32) & 0xFFFF) as f64 / 0xFFFF as f64) * TAU;
        // Direction unitaire de l'onde (coordonnées sphériques).
        let dir = Vector3::new(a2.sin() * a1.cos(), a2.sin() * a1.sin(), a2.cos());
        // Fréquences incommensurables spatiale/temporelle par onde —
        // irréductibles entre elles pour éviter les battements périodiques.
        let k = scale * (1.0 + 0.618_033_988_749_894_9 * wave as f64);
        let omega = speed * (1.0 + 0.414_213_562_373_095_1 * wave as f64);
        let phase_val = (dir.dot(pos) * k - omega * t + phase) * TAU;
        out += dir * phase_val.sin();
    }
    out / 3.0
}

/// Déplacement combiné plafonné — garde-fou contre l'empilement de zones
/// fortes : |ΣΔpos| ne dépasse jamais cette valeur (unités scène).
pub const MAX_ZONE_DISPLACEMENT: f64 = 8.0;

impl ZoneShape {
    /// Centre géométrique de la forme (centre sphère / centre boîte).
    pub fn center(&self) -> Vector3<f64> {
        match self {
            ZoneShape::Sphere { center, .. } => Vector3::new(center[0], center[1], center[2]),
            ZoneShape::Box { min, max } => Vector3::new(
                (min[0] + max[0]) / 2.0,
                (min[1] + max[1]) / 2.0,
                (min[2] + max[2]) / 2.0,
            ),
        }
    }

    /// Gradient numérique ∇SDF — direction "vers l'extérieur" normalisée.
    /// Shape-agnostique (différence finie) : même code pour toute forme.
    /// Norme nulle (centre exact, symétrie) → vecteur nul = pas de déplacement.
    pub fn gradient(&self, p: &Vector3<f64>) -> Vector3<f64> {
        const E: f64 = 1e-4;
        let mut g = Vector3::zeros();
        for k in 0..3 {
            let (mut pp, mut pm) = (*p, *p);
            pp[k] += E;
            pm[k] -= E;
            g[k] = self.signed_distance(&pp) - self.signed_distance(&pm);
        }
        g /= 2.0 * E;
        let n = g.norm();
        if n > 1e-9 {
            g / n
        } else {
            Vector3::zeros()
        }
    }
}

impl ZoneShape {
    /// Distance signée au bord : < 0 à l'intérieur, 0 au bord, > 0 dehors.
    /// SDF standard pour la boîte (pénétration négative à l'intérieur).
    pub fn signed_distance(&self, p: &Vector3<f64>) -> f64 {
        match self {
            ZoneShape::Sphere { center, radius } => {
                let c = Vector3::new(center[0], center[1], center[2]);
                (p - c).norm() - radius
            }
            ZoneShape::Box { min, max } => {
                let c = Vector3::new(
                    (min[0] + max[0]) / 2.0,
                    (min[1] + max[1]) / 2.0,
                    (min[2] + max[2]) / 2.0,
                );
                let h = Vector3::new(
                    (max[0] - min[0]) / 2.0,
                    (max[1] - min[1]) / 2.0,
                    (max[2] - min[2]) / 2.0,
                );
                let q = (p - c).abs() - h;
                let outside = Vector3::new(q.x.max(0.0), q.y.max(0.0), q.z.max(0.0)).norm();
                outside + q.x.max(q.y).max(q.z).min(0.0)
            }
        }
    }
}

/// Zone d'effet spatial : à l'intérieur, les canaux listés sont tirés vers
/// leurs valeurs cibles proportionnellement à l'influence.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Zone {
    /// Identité stable — serde default pour la rétrocompat des cues/shows
    /// persistés avant Z1 : une zone sans id en reçoit un au chargement.
    #[serde(default)]
    pub id: ZoneId,
    /// Nom propre affiché — vide par défaut (l'UI affiche alors un
    /// descriptif de la forme), l'utilisateur le renomme librement.
    #[serde(default)]
    pub name: String,
    /// Forme de la zone
    pub shape: ZoneShape,
    /// Largeur de la transition en unités scène au-delà du bord (0 = bord franc)
    pub falloff: f64,
    /// Canaux cibles à pleine influence
    pub channels: SpatialChannels,
    /// Objets concernés — `None` = tous. Une liste vide (`Some([])`)
    /// équivaut à `None` : "aucun objet listé" s'applique à tous —
    /// éviter qu'une liste vide ne désactive silencieusement la zone.
    pub objects: Option<Vec<usize>>,
    /// Zone active
    #[serde(default = "default_enabled")]
    pub enabled: bool,
    /// Effet positionnel optionnel (repel/attract/dampen/vortex) —
    /// appliqué par le merge sur les positions non-overridées.
    /// `None` = zone canaux-only (comportement historique).
    #[serde(default)]
    pub effect: Option<ZoneEffect>,
    /// État *tenue* (programmer console) — l'opérateur a touché cette zone,
    /// elle domine les recalls jusqu'à libération explicite : le clear du
    /// recall ne la touche pas, et la version cue de la même entité ne
    /// l'écrase pas. Posée automatiquement sur tout write opérateur
    /// (toucher = tenir), relâchée par release ou capture. L'alias serde
    /// migre l'ancien `live_only` (déclaration manuelle, sémantique
    /// absorbée par le chantier CONSOLE).
    #[serde(default, alias = "live_only")]
    pub held: bool,
}

fn default_enabled() -> bool {
    true
}

fn smoothstep(t: f64) -> f64 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Valeur neutre d'un canal quand aucune base (statique/modulée) n'existe —
/// le blend part de là. Tous les canaux neutres à 0.0 : `gain` est une
/// échelle en dB (0 dB = unité) — une base à 1.0 biaisait chaque blend
/// de +1 dB.
fn neutral(_channel: SpatialChannel) -> f64 {
    0.0
}

impl Zone {
    /// Influence de la zone sur une position : 1 à l'intérieur, décroissance
    /// smoothstep sur `falloff` unités au-delà du bord, 0 ensuite.
    pub fn influence(&self, pos: &Vector3<f64>) -> f64 {
        let d = self.shape.signed_distance(pos);
        if self.falloff <= 0.0 {
            return if d <= 0.0 { 1.0 } else { 0.0 };
        }
        1.0 - smoothstep(d / self.falloff)
    }

    /// Vrai si la zone s'applique à cet objet.
    /// `objects: Some([])` est traité comme `None` (tous les objets).
    pub fn applies_to(&self, obj: usize) -> bool {
        self.enabled
            && self
                .objects
                .as_ref()
                .is_none_or(|o| o.is_empty() || o.contains(&obj))
    }

    /// Déplacement positionnel de l'effet à `pos` (blendé par l'influence
    /// SDF+falloff). Sans effet ou hors influence → vecteur nul.
    /// Déterministe : `f(pos)` pur, pas d'accumulation entre frames.
    /// Déplacement de l'effet — `vel` = vitesse mesurée au merge (niveau 1),
    /// `t` = temps merge pour la turbulence. Les effets niveau 0 ignorent
    /// les deux : leur déplacement reste un `f(pos)` pur.
    pub fn effect_displacement(
        &self,
        pos: &Vector3<f64>,
        vel: &Vector3<f64>,
        t: f64,
    ) -> Vector3<f64> {
        let Some(effect) = self.effect else {
            return Vector3::zeros();
        };
        let influence = self.influence(pos);
        if influence <= 0.0 {
            return Vector3::zeros();
        }
        match effect {
            ZoneEffect::Repel { strength } => self.shape.gradient(pos) * (strength * influence),
            ZoneEffect::Attract { strength } => -self.shape.gradient(pos) * (strength * influence),
            ZoneEffect::Dampen { strength } => {
                let k = (strength * influence).clamp(0.0, 1.0);
                (self.shape.center() - pos) * k
            }
            ZoneEffect::Vortex { strength } => {
                // Rotation autour de l'axe Z passant par le centre —
                // déflexion tangentielle proportionnelle à l'influence.
                let c = self.shape.center();
                let (x, y) = (pos.x - c.x, pos.y - c.y);
                let a = strength * influence;
                let (ca, sa) = (a.cos(), a.sin());
                Vector3::new(
                    c.x + x * ca - y * sa - pos.x,
                    c.y + x * sa + y * ca - pos.y,
                    0.0, // rotation Z : dz = 0
                )
            }
            ZoneEffect::Wind {
                direction,
                strength,
                drag,
            } => {
                let d = Vector3::new(direction[0], direction[1], direction[2]);
                if d.norm_squared() < 1e-12 {
                    return Vector3::zeros();
                }
                // Poussée constante le long du vent + traînée opposée à la
                // vitesse mesurée — memoryless, mais vélocité-dépendant.
                let push = d.normalize() * strength - vel * drag;
                push * influence
            }
            ZoneEffect::Rail {
                direction,
                strength,
            } => {
                let d = Vector3::new(direction[0], direction[1], direction[2]);
                if d.norm_squared() < 1e-12 {
                    return Vector3::zeros();
                }
                let axis = d.normalize();
                let v_perp = vel - axis * vel.dot(&axis);
                // Annulation proportionnelle de la composante perpendiculaire
                // — strength clampé : 1 = canalisation totale.
                -v_perp * (strength.clamp(0.0, 1.0) * influence)
            }
            ZoneEffect::Turbulence {
                scale,
                strength,
                speed,
                seed,
            } => turbulence_vec(pos, scale, speed, t, seed as u64) * (strength * influence),
            // Niveau 2 — aucun déplacement memoryless : la force est
            // intégrée par la passe inertielle du merge (`effect_force`).
            ZoneEffect::VortexInertial { .. } => Vector3::zeros(),
        }
    }

    /// Force (accélération, unités scène/s²) d'un champ niveau 2 à `pos`
    /// pour un objet de vélocité inertielle `vel` — memoryless en
    /// évaluation, c'est le merge qui l'intègre. Blendée par l'influence
    /// SDF : les bords de zone relâchent naturellement la capture. Hors
    /// du modèle inertiel (niveaux 0/1) → vecteur nul.
    ///
    /// Loi du vortex inertiel, décomposition polaire dans le plan
    /// horizontal (x,y) — calibrée numériquement (scan ω ∈ {1,3} rad/s,
    /// dossier F3) : l'entraînement relaxé vers une cible tangentielle
    /// pure RETARDE de arctan(ω/ENTRAIN) et le retard pointe vers
    /// l'extérieur — à ω ≥ 2·ENTRAIN l'objet s'éjecte de la scène. La
    /// courbure de la trajectoire est donc portée par une accélération
    /// centripète exacte, pas par la relaxation :
    /// - centripète `−r̂·v_t²/r` — courbe l'orbite à tout ω, calculée
    ///   sur la vitesse tangentielle RÉELLE (auto-consistante : pas de
    ///   sur-courbure quand l'objet est sous-régime)
    /// - contrôle tangentiel `(ω·r − v_t)·t̂·ENTRAIN` — la rotation
    ///   solide `strength` (rad/s) règle la vitesse, pas la direction
    /// - cible radiale relaxée `(−(r−radius)·GAIN − swirl·strength −
    ///   v_r)·r̂·ENTRAIN` — convergence vers l'orbite proportionnelle
    ///   à l'écart ; `swirl` signé décale l'équilibre (positif = spirale
    ///   entrante, négatif = sortante)
    /// - dissipation verticale `−vel.z·ENTRAIN` — z n'est pas entraîné
    ///   en rotation mais la dérive verticale est amortie (comportement
    ///   de tourbillon assumé)
    pub fn effect_force(&self, pos: &Vector3<f64>, vel: &Vector3<f64>) -> Vector3<f64> {
        self.vortex_force_raw(pos, vel) * self.influence(pos)
    }

    /// Force brute du vortex inertiel, SANS la pondération d'influence —
    /// l'intégrateur du merge l'évalue séparément : la géométrie (centre,
    /// rotation) reste ancrée à la position physique de l'objet, mais
    /// l'influence est évaluée à la position blendée `(1−κ)·canon + κ·base`
    /// (arrêté κ, dossier F3 §6) — c'est ce qui rend la libération
    /// κ-dépendante : à κ=1 la sortie du MOVE de la zone éteint la capture.
    pub fn vortex_force_raw(&self, pos: &Vector3<f64>, vel: &Vector3<f64>) -> Vector3<f64> {
        let Some(ZoneEffect::VortexInertial {
            strength,
            radius,
            swirl,
            ..
        }) = self.effect
        else {
            return Vector3::zeros();
        };
        let c = self.shape.center();
        let (rx, ry) = (pos.x - c.x, pos.y - c.y);
        let r = (rx * rx + ry * ry).sqrt();
        if r < 1e-6 {
            return Vector3::zeros();
        }
        let r_hat = Vector3::new(rx / r, ry / r, 0.0);
        let tangent = Vector3::new(-ry / r, rx / r, 0.0);
        let v_t = vel.dot(&tangent);
        let v_r = vel.dot(&r_hat);
        // Centripète exacte — l'orbite ne dépend plus du retard de phase.
        // r.max(0.1) : garde numérique près du centre (le early-return à
        // 1e-6 ne suffit pas — à r=1 cm la centripète exploserait).
        let centripetal = -r_hat * (v_t * v_t / r.max(0.1));
        let tangential = tangent * ((strength * r - v_t) * INERTIAL_ENTRAIN);
        let vr_target = -(r - radius) * INERTIAL_RADIAL_GAIN - swirl * strength;
        let radial = r_hat * ((vr_target - v_r) * INERTIAL_ENTRAIN);
        let vertical = Vector3::new(0.0, 0.0, -vel.z * INERTIAL_ENTRAIN);
        centripetal + tangential + radial + vertical
    }
}

/// Applique toutes les zones sur les canaux effectifs d'un objet.
/// Chaque zone blend `effective[ch] = lerp(base_ou_neutre, zone[ch], influence)`.
/// Les zones s'appliquent dans l'ordre de la liste (composables).
pub fn apply_zones(
    zones: &[Zone],
    obj: usize,
    pos: &Vector3<f64>,
    effective: &mut SpatialChannels,
) {
    for zone in zones {
        if !zone.applies_to(obj) {
            continue;
        }
        let influence = zone.influence(pos);
        if influence <= 0.0 {
            continue;
        }
        for (ch, zone_value) in zone.channels.iter() {
            let base = effective.get(ch).unwrap_or_else(|| neutral(ch));
            effective.set(ch, base * (1.0 - influence) + zone_value * influence);
        }
    }
}

/// Vrai si au moins une zone active pourrait produire un canal pour cet objet
/// (utilisé pour éviter de créer un SpatialChannels vide inutilement)
pub fn any_zone_applies(zones: &[Zone], obj: usize, pos: &Vector3<f64>) -> bool {
    zones
        .iter()
        .any(|z| z.applies_to(obj) && z.influence(pos) > 0.0 && !z.channels.is_empty())
}

/// Déplacement positionnel combiné de toutes les zones à effet pour cet
/// objet — somme des déplacements individuels, plafonnée à
/// `MAX_ZONE_DISPLACEMENT` (garde-fou contre l'empilement de zones fortes).
pub fn zone_displacement(
    zones: &[Zone],
    obj: usize,
    pos: &Vector3<f64>,
    vel: &Vector3<f64>,
    t: f64,
) -> Vector3<f64> {
    let mut d = Vector3::zeros();
    for zone in zones {
        if zone.applies_to(obj) && zone.effect.is_some() {
            d += zone.effect_displacement(pos, vel, t);
        }
    }
    let n = d.norm();
    if n > MAX_ZONE_DISPLACEMENT {
        d * (MAX_ZONE_DISPLACEMENT / n)
    } else {
        d
    }
}

#[cfg(test)]
#[allow(clippy::field_reassign_with_default)]
mod tests {
    use super::*;

    fn sphere_zone(radius: f64, falloff: f64, gain: f64) -> Zone {
        let mut channels = SpatialChannels::default();
        channels.gain = Some(gain);
        Zone {
            id: gen_zone_id(),
            name: "test".to_string(),
            shape: ZoneShape::Sphere {
                center: [0.0, 0.0, 0.0],
                radius,
            },
            falloff,
            channels,
            objects: None,
            enabled: true,
            effect: None,
            held: false,
        }
    }

    #[test]
    fn test_sphere_influence_inside() {
        let z = sphere_zone(2.0, 0.5, 0.0);
        assert_eq!(z.influence(&Vector3::new(0.0, 0.0, 0.0)), 1.0);
        assert_eq!(z.influence(&Vector3::new(2.0, 0.0, 0.0)), 1.0); // au bord
    }

    #[test]
    fn test_sphere_influence_falloff() {
        let z = sphere_zone(2.0, 1.0, 0.0);
        // À mi-falloff (d = 0.5 → t = 0.5) : smoothstep(0.5) = 0.5 → influence 0.5
        let inf = z.influence(&Vector3::new(2.5, 0.0, 0.0));
        assert!((inf - 0.5).abs() < 1e-9, "influence={inf}");
        // Au-delà du falloff : 0
        assert_eq!(z.influence(&Vector3::new(3.0, 0.0, 0.0)), 0.0);
    }

    #[test]
    fn test_box_signed_distance() {
        let s = ZoneShape::Box {
            min: [-1.0, -1.0, -1.0],
            max: [1.0, 1.0, 1.0],
        };
        assert_eq!(s.signed_distance(&Vector3::new(0.0, 0.0, 0.0)), -1.0);
        assert_eq!(s.signed_distance(&Vector3::new(1.0, 0.0, 0.0)), 0.0);
        assert!((s.signed_distance(&Vector3::new(2.0, 0.0, 0.0)) - 1.0).abs() < 1e-9);
        // Coin : distance euclidienne
        let d = s.signed_distance(&Vector3::new(2.0, 2.0, 0.0));
        assert!((d - std::f64::consts::SQRT_2).abs() < 1e-9, "d={d}");
    }

    #[test]
    fn test_apply_zones_blends_toward_zone_value() {
        // Zone gain=0 — objet dedans → gain 0 ; dehors → rien émis
        let z = sphere_zone(2.0, 0.0, 0.0);
        let mut eff = SpatialChannels::default();
        apply_zones(
            std::slice::from_ref(&z),
            0,
            &Vector3::new(1.0, 0.0, 0.0),
            &mut eff,
        );
        assert_eq!(eff.gain, Some(0.0));
        let mut eff2 = SpatialChannels::default();
        apply_zones(&[z], 0, &Vector3::new(5.0, 0.0, 0.0), &mut eff2);
        assert!(eff2.gain.is_none());
    }

    #[test]
    fn test_apply_zones_blends_with_base() {
        // Base statique gain=1.0, zone gain=0, influence 0.5 → 0.5
        let z = sphere_zone(2.0, 1.0, 0.0);
        let mut eff = SpatialChannels::default();
        eff.gain = Some(1.0);
        apply_zones(&[z], 0, &Vector3::new(2.5, 0.0, 0.0), &mut eff);
        assert!((eff.gain.unwrap() - 0.5).abs() < 1e-9);
    }

    #[test]
    fn test_zone_object_filter() {
        let mut z = sphere_zone(2.0, 0.0, 0.0);
        z.objects = Some(vec![1, 2]);
        assert!(z.applies_to(1));
        assert!(!z.applies_to(0));
    }

    #[test]
    fn test_zone_disabled() {
        let mut z = sphere_zone(2.0, 0.0, 0.0);
        z.enabled = false;
        assert!(!z.applies_to(0));
        let mut eff = SpatialChannels::default();
        apply_zones(&[z], 0, &Vector3::new(0.0, 0.0, 0.0), &mut eff);
        assert!(eff.is_empty());
    }

    #[test]
    fn test_multiple_zones_compose() {
        // Deux zones qui se chevauchent : chaque blend s'applique en séquence
        let z1 = sphere_zone(3.0, 0.0, 0.0); // gain→0 dans r=3
        let mut ch2 = SpatialChannels::default();
        ch2.spread = Some(1.0);
        let z2 = Zone {
            id: gen_zone_id(),
            name: "test".to_string(),
            shape: ZoneShape::Sphere {
                center: [0.0, 0.0, 0.0],
                radius: 1.0,
            },
            falloff: 0.0,
            channels: ch2,
            objects: None,
            enabled: true,
            effect: None,
            held: false,
        };
        let mut eff = SpatialChannels::default();
        apply_zones(&[z1, z2], 0, &Vector3::new(0.0, 0.0, 0.0), &mut eff);
        assert_eq!(eff.gain, Some(0.0)); // z1
        assert_eq!(eff.spread, Some(1.0)); // z2
    }

    #[test]
    fn test_live_only_alias_migrates_to_held() {
        // Migration des shows existants : un .hfg sérialisé avant CO4 porte
        // `"live_only": true` — l'alias serde doit le faire entrer dans
        // `held`, sinon les interventions live des anciens shows perdent
        // leur protection au premier recall.
        let json = r#"{
            "id": "z-test",
            "name": "legacy",
            "shape": { "shape": "sphere", "center": [0.0, 0.0, 0.0], "radius": 1.0 },
            "falloff": 0.0,
            "channels": {},
            "objects": null,
            "enabled": true,
            "effect": null,
            "live_only": true
        }"#;
        let z: Zone = serde_json::from_str(json).expect("legacy zone deserializes");
        assert!(z.held, "live_only:true doit migrer vers held:true");
        // Et l'absence totale du champ (shows encore plus anciens) → défaut false.
        let json_bare = json.replace(
            r#",
            "live_only": true"#,
            "",
        );
        let z2: Zone = serde_json::from_str(&json_bare).expect("bare zone");
        assert!(!z2.held);
    }

    #[test]
    fn test_any_zone_applies() {
        let z = sphere_zone(1.0, 0.0, 0.5);
        assert!(any_zone_applies(
            std::slice::from_ref(&z),
            0,
            &Vector3::new(0.0, 0.0, 0.0)
        ));
        assert!(!any_zone_applies(&[z], 0, &Vector3::new(9.0, 0.0, 0.0)));
    }

    #[test]
    fn test_gain_neutral_is_zero_db() {
        // Le gain est en dB : sans base, le blend part de 0 dB (pas 1.0 —
        // une base à 1.0 biaisait chaque blend de +1 dB).
        // Zone gain=-6, influence 0.5, pas de base → lerp(0, -6, 0.5) = -3
        let z = sphere_zone(2.0, 1.0, -6.0);
        let mut eff = SpatialChannels::default();
        apply_zones(&[z], 0, &Vector3::new(2.5, 0.0, 0.0), &mut eff);
        assert!(
            (eff.gain.unwrap() - (-3.0)).abs() < 1e-9,
            "gain={:?}",
            eff.gain
        );
    }

    #[test]
    fn test_empty_objects_list_means_all() {
        // Some([]) ≡ None : une liste vide doit s'appliquer à tous les objets
        // (sinon la zone est silencieusement morte).
        let mut z = sphere_zone(2.0, 0.0, 0.0);
        z.objects = Some(vec![]);
        assert!(z.applies_to(0));
        assert!(z.applies_to(42));
        let mut eff = SpatialChannels::default();
        apply_zones(&[z], 7, &Vector3::new(0.0, 0.0, 0.0), &mut eff);
        assert_eq!(eff.gain, Some(0.0));
    }

    fn effect_zone(effect: ZoneEffect) -> Zone {
        Zone {
            id: gen_zone_id(),
            name: "test".to_string(),
            shape: ZoneShape::Sphere {
                center: [0.0, 0.0, 0.0],
                radius: 2.0,
            },
            falloff: 0.0,
            channels: SpatialChannels::default(),
            objects: None,
            enabled: true,
            effect: Some(effect),
            held: false,
        }
    }

    #[test]
    fn test_effect_repel_pushes_outward() {
        // Objet à (1,0,0) dedans une sphère centrée origine : ∇SDF = +x.
        let z = effect_zone(ZoneEffect::Repel { strength: 1.0 });
        let d = z.effect_displacement(&Vector3::new(1.0, 0.0, 0.0), &Vector3::zeros(), 0.0);
        assert!((d.x - 1.0).abs() < 1e-3 && d.y.abs() < 1e-3, "d={d:?}");
        // Hors influence → nul
        assert_eq!(
            z.effect_displacement(&Vector3::new(5.0, 0.0, 0.0), &Vector3::zeros(), 0.0),
            Vector3::zeros()
        );
    }

    #[test]
    fn test_effect_dampen_pulls_to_center() {
        // strength 1.0 à influence 1.0 → k=1 → déplacement vers le centre.
        let z = effect_zone(ZoneEffect::Dampen { strength: 1.0 });
        let p = Vector3::new(1.0, 0.0, 0.0);
        let d = z.effect_displacement(&p, &Vector3::zeros(), 0.0);
        let moved = p + d;
        assert!(moved.norm() < 1e-9, "moved={moved:?}");
    }

    #[test]
    fn test_effect_vortex_tangential() {
        // À (1,0,0), rotation d'angle a autour de l'axe Z du centre.
        let z = effect_zone(ZoneEffect::Vortex { strength: 0.5 });
        let d = z.effect_displacement(&Vector3::new(1.0, 0.0, 0.0), &Vector3::zeros(), 0.0);
        assert!(d.y.abs() > 0.0, "tangential deflection expected, d={d:?}");
        assert_eq!(d.z, 0.0);
    }

    #[test]
    fn test_zone_displacement_clamped() {
        // Deux zones repel empilées → déplacement combiné plafonné.
        let zones = vec![
            effect_zone(ZoneEffect::Repel { strength: 100.0 }),
            effect_zone(ZoneEffect::Repel { strength: 100.0 }),
        ];
        let d = zone_displacement(
            &zones,
            0,
            &Vector3::new(1.0, 0.0, 0.0),
            &Vector3::zeros(),
            0.0,
        );
        assert!((d.norm() - MAX_ZONE_DISPLACEMENT).abs() < 1e-9);
    }

    // ═══ Champs niveau 1 (F1) — wind/rail/turbulence, memoryless mais
    // vélocité-dépendants (wind/rail) ou temps-dépendants (turbulence).

    fn field_zone(effect: ZoneEffect) -> Zone {
        let mut z = sphere_zone(4.0, 0.0, 0.0);
        z.effect = Some(effect);
        z
    }

    #[test]
    fn test_wind_pushes_stationary_object() {
        let z = field_zone(ZoneEffect::Wind {
            direction: [1.0, 0.0, 0.0],
            strength: 0.5,
            drag: 0.0,
        });
        // Objet au repos au centre : décalé downstream de strength × influence.
        let d = z.effect_displacement(&Vector3::new(0.0, 0.0, 0.0), &Vector3::zeros(), 0.0);
        assert!(
            (d.x - 0.5).abs() < 1e-9,
            "poussée constante downstream, got {d:?}"
        );
        assert!(d.y.abs() < 1e-9 && d.z.abs() < 1e-9);
    }

    #[test]
    fn test_wind_drag_opposes_motion() {
        let z = field_zone(ZoneEffect::Wind {
            direction: [1.0, 0.0, 0.0],
            strength: 0.5,
            drag: 0.3,
        });
        let pos = Vector3::zeros();
        // Remonter le vent (vel = −x) augmente la poussée effective.
        let upstream = z.effect_displacement(&pos, &Vector3::new(-1.0, 0.0, 0.0), 0.0);
        // Suivre le vent (vel = +x) la réduit.
        let downstream = z.effect_displacement(&pos, &Vector3::new(1.0, 0.0, 0.0), 0.0);
        assert!(
            upstream.x > 0.5,
            "remonter le vent = poussée renforcée, got {upstream:?}"
        );
        assert!(
            downstream.x < 0.5,
            "suivre le vent = poussée réduite, got {downstream:?}"
        );
        // Le terme de traînée est exactement −vel·drag·influence.
        assert!((upstream.x - (0.5 + 0.3)).abs() < 1e-9);
        assert!((downstream.x - (0.5 - 0.3)).abs() < 1e-9);
    }

    #[test]
    fn test_rail_cancels_perpendicular_velocity() {
        let z = field_zone(ZoneEffect::Rail {
            direction: [1.0, 0.0, 0.0],
            strength: 1.0,
        });
        let pos = Vector3::zeros();
        // Vitesse pure perpendiculaire (y) : annulée totalement à strength 1.
        let d = z.effect_displacement(&pos, &Vector3::new(0.0, 2.0, 0.0), 0.0);
        assert!(
            (d.y + 2.0).abs() < 1e-9,
            "perpendiculaire annulée, got {d:?}"
        );
        assert!(d.x.abs() < 1e-9);
        // Vitesse parallèle au rail : aucun déplacement.
        let d2 = z.effect_displacement(&pos, &Vector3::new(3.0, 0.0, 0.0), 0.0);
        assert!(d2.norm() < 1e-9, "parallèle libre, got {d2:?}");
    }

    #[test]
    fn test_rail_strength_partial() {
        let z = field_zone(ZoneEffect::Rail {
            direction: [0.0, 0.0, 1.0],
            strength: 0.5,
        });
        let d = z.effect_displacement(&Vector3::zeros(), &Vector3::new(1.0, 0.0, 0.0), 0.0);
        // 50 % de la composante perpendiculaire (x) annulée.
        assert!((d.x + 0.5).abs() < 1e-9, "got {d:?}");
    }

    #[test]
    fn test_turbulence_deterministic_and_time_varying() {
        let z = field_zone(ZoneEffect::Turbulence {
            scale: 1.0,
            strength: 1.0,
            speed: 1.0,
            seed: 42.0,
        });
        let pos = Vector3::new(1.0, 2.0, 3.0);
        let zero = Vector3::zeros();
        let a = z.effect_displacement(&pos, &zero, 1.0);
        let a2 = z.effect_displacement(&pos, &zero, 1.0);
        assert_eq!(a, a2, "même entrée → même sortie (déterministe)");
        let b = z.effect_displacement(&pos, &zero, 2.0);
        assert!(a != b, "le buffet évolue dans le temps");
        // Borné : la somme normalisée ne dépasse pas strength × influence.
        assert!(a.norm() <= 1.0 + 1e-9, "norme bornée, got {}", a.norm());
    }

    #[test]
    fn test_turbulence_seed_changes_field() {
        let make = |seed: f64| {
            field_zone(ZoneEffect::Turbulence {
                scale: 1.0,
                strength: 1.0,
                speed: 1.0,
                seed,
            })
        };
        let pos = Vector3::new(1.0, 2.0, 3.0);
        let zero = Vector3::zeros();
        let a = make(1.0).effect_displacement(&pos, &zero, 0.5);
        let b = make(2.0).effect_displacement(&pos, &zero, 0.5);
        assert!(a != b, "des seeds différents → des champs différents");
    }

    #[test]
    fn test_turbulence_spatially_coherent() {
        let z = field_zone(ZoneEffect::Turbulence {
            scale: 0.5,
            strength: 1.0,
            speed: 1.0,
            seed: 7.0,
        });
        let zero = Vector3::zeros();
        // Deux points proches subissent un buffet voisin (cohérence spatiale).
        let a = z.effect_displacement(&Vector3::new(1.0, 0.0, 0.0), &zero, 1.0);
        let b = z.effect_displacement(&Vector3::new(1.01, 0.0, 0.0), &zero, 1.0);
        assert!(
            (a - b).norm() < 0.2,
            "points proches → buffet voisin : (a-b).norm() = {}",
            (a - b).norm()
        );
    }

    fn inertial_zone(strength: f64, radius: f64, swirl: f64, coupling: f64) -> Zone {
        let mut z = sphere_zone(3.0, 0.5, 0.0);
        z.effect = Some(ZoneEffect::VortexInertial {
            strength,
            radius,
            swirl,
            coupling,
        });
        z
    }

    #[test]
    fn test_vortex_inertial_no_memoryless_displacement() {
        // Niveau 2 : JAMAIS de déplacement memoryless — la force seule agit.
        let z = inertial_zone(1.0, 1.5, 0.0, 1.0);
        let d = z.effect_displacement(&Vector3::new(1.0, 0.0, 0.0), &Vector3::zeros(), 0.0);
        assert_eq!(d, Vector3::zeros());
    }

    #[test]
    fn test_vortex_inertial_capture_from_rest_is_tangential() {
        // Objet au repos à (1,0,0), centre zone à l'origine : la force
        // d'entraînement porte vers la rotation solide — tangente (+y pour
        // strength > 0, rotation trigonométrique autour de z).
        let z = inertial_zone(2.0, 1.0, 0.0, 1.0);
        let f = z.effect_force(&Vector3::new(1.0, 0.0, 0.0), &Vector3::zeros());
        assert!(f.y > 0.0, "entraînement tangentiel attendu, f={f:?}");
        assert!(f.z.abs() < 1e-12);
    }

    #[test]
    fn test_vortex_inertial_entrainment_dissipates_own_velocity() {
        // À la rotation cible exacte (vel = ω×r) sur l'orbite `radius`,
        // l'entraînement tangentiel ET la correction radiale s'annulent —
        // il ne reste que la centripète exacte v²/r, purement rentrante :
        // c'est elle qui courbe la trajectoire en cercle (équilibre orbital).
        let z = inertial_zone(2.0, 1.0, 0.0, 1.0);
        // À r=1, rotation solide ω=2 → v_target = tangent×2 = (0,2,0) à (1,0,0)
        let f = z.effect_force(&Vector3::new(1.0, 0.0, 0.0), &Vector3::new(0.0, 2.0, 0.0));
        assert!(
            f.y.abs() < 1e-9,
            "pas de tangentiel à la rotation cible, f={f:?}"
        );
        let expected_centripetal = 4.0; // v²/r = 2²/1
        assert!(
            (f.x + expected_centripetal).abs() < 1e-9,
            "centripète exacte v²/r rentrante, f={f:?}"
        );
    }

    #[test]
    fn test_vortex_inertial_radial_spring_direction() {
        // Au-delà du rayon de capture : le ressort ramène vers l'intérieur ;
        // en deçà : il pousse vers l'extérieur — l'orbite `radius` est le
        // point d'équilibre radial.
        let z = inertial_zone(0.0, 1.0, 0.0, 1.0); // strength 0 → pas de tangentiel
        let f_out = z.effect_force(&Vector3::new(2.0, 0.0, 0.0), &Vector3::zeros());
        assert!(
            f_out.x < 0.0,
            "au-delà de radius, ressort rentrant, f={f_out:?}"
        );
        let f_in = z.effect_force(&Vector3::new(0.5, 0.0, 0.0), &Vector3::zeros());
        assert!(
            f_in.x > 0.0,
            "en deçà de radius, ressort sortant, f={f_in:?}"
        );
    }

    #[test]
    fn test_vortex_inertial_swirl_inward_outward() {
        // swirl positif = spirale entrante (vers le centre), négatif = sortante.
        // À r = radius le ressort est nul ; pour isoler la dérive swirl on
        // se place co-rotatif à la vitesse cible — entraînement nul aussi.
        let zin = inertial_zone(1.0, 1.0, 1.0, 1.0);
        // Objet co-rotatif à la vitesse cible → entraînement nul, ressort nul
        // à r=1 : il ne reste que la dérive swirl.
        let f = zin.effect_force(&Vector3::new(1.0, 0.0, 0.0), &Vector3::new(0.0, 1.0, 0.0));
        assert!(f.x < 0.0, "swirl positif = dérive entrante, f={f:?}");
        let zout = inertial_zone(1.0, 1.0, -1.0, 1.0);
        let fo = zout.effect_force(&Vector3::new(1.0, 0.0, 0.0), &Vector3::new(0.0, 1.0, 0.0));
        assert!(fo.x > 0.0, "swirl négatif = dérive sortante, f={fo:?}");
    }

    #[test]
    fn test_vortex_inertial_zero_outside_influence() {
        let z = inertial_zone(1.0, 1.0, 0.0, 1.0);
        // Hors zone+falloff (sphere r=3, falloff 0.5 → influence 0 au-delà de 3.5)
        let f = z.effect_force(&Vector3::new(10.0, 0.0, 0.0), &Vector3::zeros());
        assert_eq!(f, Vector3::zeros());
    }

    #[test]
    fn test_vortex_inertial_needs_velocity_for_seed() {
        assert!(effect_needs_velocity(Some(ZoneEffect::VortexInertial {
            strength: 1.0,
            radius: 1.0,
            swirl: 0.0,
            coupling: 1.0,
        })));
        assert!(effect_is_inertial(Some(ZoneEffect::VortexInertial {
            strength: 1.0,
            radius: 1.0,
            swirl: 0.0,
            coupling: 1.0,
        })));
        assert!(!effect_is_inertial(Some(ZoneEffect::Vortex {
            strength: 1.0
        })));
    }

    #[test]
    fn test_effect_needs_velocity_flags() {
        assert!(effect_needs_velocity(Some(ZoneEffect::Wind {
            direction: [1.0, 0.0, 0.0],
            strength: 1.0,
            drag: 0.0,
        })));
        assert!(effect_needs_velocity(Some(ZoneEffect::Rail {
            direction: [1.0, 0.0, 0.0],
            strength: 1.0,
        })));
        assert!(!effect_needs_velocity(Some(ZoneEffect::Turbulence {
            scale: 1.0,
            strength: 1.0,
            speed: 1.0,
            seed: 0.0,
        })));
        assert!(!effect_needs_velocity(Some(ZoneEffect::Repel {
            strength: 1.0
        })));
        assert!(!effect_needs_velocity(None));
    }
}
