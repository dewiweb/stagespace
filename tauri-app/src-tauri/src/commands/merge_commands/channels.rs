//! Canaux spatiaux étendus par objet : gain, spread, distance, presence,
//! yaw, aperture, lfe — envoyés en OSC en plus de la position.

use crate::commands::error::IpcError;
use crate::AppState;
use serde::Deserialize;
use stagespace_engines::kinematics::{ChannelModulation, KinematicSource};
use stagespace_engines::osc_sender::{SpatialChannel, SpatialChannels};
use stagespace_engines::zones::{Zone, ZoneEffect, ZoneShape};
use std::str::FromStr;
use tauri::State;

use super::{lock_or_recover, require_finite, require_finite_vec3};

/// Définit un canal spatial étendu pour un objet
#[tauri::command]
pub async fn set_spatial_channel(
    object_index: usize,
    channel: String,
    value: f64,
    hold: Option<bool>,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    let ch = SpatialChannel::from_str(&channel).map_err(IpcError::validation)?;
    let merge_rt = lock_or_recover(&state.merge_runtime);
    merge_rt.set_object_channel(object_index, ch, require_finite("value", value)?);
    // Toucher = tenir, modèle console (décision owner — chantier CONSOLE) :
    // tout write opérateur tient la paire. Les chemins machine (replay au
    // load de show) passent `hold: false` explicitement.
    if hold.unwrap_or(true) {
        merge_rt.mark_channel_held(object_index, ch);
    }
    Ok(())
}

/// Efface un canal spatial pour un objet (channel absent = tous les canaux)
#[tauri::command]
pub async fn clear_spatial_channel(
    object_index: usize,
    channel: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    let ch = match channel {
        Some(c) => Some(SpatialChannel::from_str(&c).map_err(IpcError::validation)?),
        None => None,
    };
    let merge_rt = lock_or_recover(&state.merge_runtime);
    merge_rt.clear_object_channel(object_index, ch);
    Ok(())
}

/// Efface tous les canaux spatiaux de tous les objets
#[tauri::command]
pub async fn clear_all_spatial_channels(state: State<'_, AppState>) -> Result<(), IpcError> {
    let merge_rt = lock_or_recover(&state.merge_runtime);
    merge_rt.clear_all_object_channels();
    Ok(())
}

/// Liste les canaux spatiaux statiques par objet (pour UI/persistance)
#[tauri::command]
pub async fn list_spatial_channels(
    state: State<'_, AppState>,
) -> Result<std::collections::HashMap<usize, SpatialChannels>, IpcError> {
    let merge_rt = lock_or_recover(&state.merge_runtime);
    Ok(merge_rt.object_channels())
}

/// Canaux effectifs calculés par objet (statiques ⊕ modulés ⊕ zones) —
/// readback live pour l'UI : montre l'effet réel des réglages sans
/// écouter le rendu (audit : les FX semblaient inertes).
#[tauri::command]
pub async fn list_effective_channels(
    state: State<'_, AppState>,
) -> Result<std::collections::HashMap<usize, SpatialChannels>, IpcError> {
    let merge_rt = lock_or_recover(&state.merge_runtime);
    Ok(merge_rt.effective_channels())
}

/// Liste les règles de modulation cinématique actives
#[tauri::command]
pub async fn list_channel_modulations(
    state: State<'_, AppState>,
) -> Result<Vec<ChannelModulation>, IpcError> {
    let merge_rt = lock_or_recover(&state.merge_runtime);
    Ok(merge_rt.modulations())
}

/// Paramètres d'une règle de modulation cinématique
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ModulationParams {
    /// Source cinématique : speed | accel | jerk
    pub source: String,
    /// Canal spatial cible : gain | spread | distance | presence | yaw | aperture | lfe
    pub channel: String,
    /// Facteur d'échelle
    pub scale: f64,
    /// Décalage (défaut 0)
    pub offset: Option<f64>,
    /// Borne basse (défaut -inf)
    pub min: Option<f64>,
    /// Borne haute (défaut +inf)
    pub max: Option<f64>,
    /// Objet cible (défaut : tous)
    pub object_index: Option<usize>,
    /// Position du listener pour la source `angvel` (défaut : origine)
    pub listener: Option<[f64; 3]>,
    /// Marquage explicite de l'état *tenue* — défaut true (toucher = tenir,
    /// modèle console) : tout write opérateur tient l'entité. Les chemins
    /// machine (replay au load de show) passent `hold: false` explicitement.
    pub hold: Option<bool>,
    /// Identité stable — round-trip save/load. Absent à la création → généré.
    pub id: Option<String>,
    /// Nom propre affiché.
    pub name: Option<String>,
}

/// Ajoute une règle de modulation cinématique (vitesse/accélération/jerk
/// mesurés sur la trajectoire finale → canal spatial).
/// value = clamp(source * scale + offset, min, max)
/// object_index absent = tous les objets.
/// Construction validée partagée add/update — même pattern que
/// `build_zone` : un seul endroit connaît les règles de validation.
fn build_modulation(params: ModulationParams) -> Result<ChannelModulation, IpcError> {
    let mut rule = ChannelModulation::new(
        KinematicSource::from_str(&params.source).map_err(IpcError::validation)?,
        SpatialChannel::from_str(&params.channel).map_err(IpcError::validation)?,
        require_finite("scale", params.scale)?,
    );
    rule.offset = match params.offset {
        Some(v) => require_finite("offset", v)?,
        None => 0.0,
    };
    // min/max : inf autorisé (borne absente), NaN interdit — il casserait
    // le clamp du merge à chaque frame.
    rule.min = match params.min {
        Some(v) if !v.is_nan() => v,
        Some(_) => return Err(IpcError::validation("min must not be NaN")),
        None => f64::NEG_INFINITY,
    };
    rule.max = match params.max {
        Some(v) if !v.is_nan() => v,
        Some(_) => return Err(IpcError::validation("max must not be NaN")),
        None => f64::INFINITY,
    };
    rule.object = params.object_index;
    if let Some(l) = params.listener {
        rule.listener = require_finite_vec3("listener", l)?;
    }
    rule.held = params.hold.unwrap_or(true);
    if let Some(id) = params.id.filter(|s| !s.is_empty()) {
        rule.id = id;
    }
    if let Some(name) = params.name {
        rule.name = name;
    }
    Ok(rule)
}

#[tauri::command]
pub async fn add_channel_modulation(
    params: ModulationParams,
    state: State<'_, AppState>,
) -> Result<String, IpcError> {
    let rule = build_modulation(params)?;
    let id = rule.id.clone();
    let merge_rt = lock_or_recover(&state.merge_runtime);
    merge_rt
        .add_modulation(rule)
        .map_err(IpcError::validation)?;
    Ok(id)
}

/// Supprime une règle de modulation par identité stable — même adressage
/// que les zones depuis Z1 : l'index se décale à chaque suppression.
#[tauri::command]
pub async fn remove_channel_modulation(
    id: String,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    let merge_rt = lock_or_recover(&state.merge_runtime);
    if merge_rt.remove_modulation_by_id(&id) {
        Ok(())
    } else {
        Err(IpcError::not_found(format!("No modulation with id {id}")))
    }
}

/// Met à jour une modulation par identité stable — le write-through de
/// l'inspector (ModulationInspector) : édition en place, l'identité est
/// imposée par l'adresse, jamais par la charge. Toucher = tenir : sauf
/// `hold: false` explicite, l'édition marque la modulation tenue.
#[tauri::command]
pub async fn update_channel_modulation(
    id: String,
    params: ModulationParams,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    let mut rule = build_modulation(params)?;
    rule.id = id.clone();
    let merge_rt = lock_or_recover(&state.merge_runtime);
    if merge_rt.update_modulation_by_id(&id, rule) {
        Ok(())
    } else {
        Err(IpcError::not_found(format!("No modulation with id {id}")))
    }
}

/// Efface toutes les règles de modulation cinématique
#[tauri::command]
pub async fn clear_channel_modulations(state: State<'_, AppState>) -> Result<(), IpcError> {
    let merge_rt = lock_or_recover(&state.merge_runtime);
    merge_rt.clear_modulations();
    Ok(())
}

/// Définit le lissage des mesures cinématiques [0, 1)
#[tauri::command]
pub async fn set_kinematic_smoothing(
    smoothing: f64,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    let merge_rt = lock_or_recover(&state.merge_runtime);
    merge_rt.set_kinematic_smoothing(require_finite("smoothing", smoothing)?);
    Ok(())
}

/// Paramètres d'une zone d'effet spatial
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ZoneParams {
    /// "sphere" (center+radius) ou "box" (min+max)
    pub shape: String,
    /// sphere : [cx, cy, cz] ; box : [min_x, min_y, min_z]
    pub a: [f64; 3],
    /// sphere : rayon ; box : ignoré (utiliser b)
    pub radius: Option<f64>,
    /// box : [max_x, max_y, max_z]
    pub b: Option<[f64; 3]>,
    /// Largeur de transition au-delà du bord (défaut 0 = bord franc)
    pub falloff: Option<f64>,
    /// Canaux cibles à pleine influence
    pub channels: std::collections::HashMap<String, f64>,
    /// Objets concernés (défaut : tous)
    pub objects: Option<Vec<usize>>,
    /// Effet positionnel optionnel : {"kind": "repel|attract|dampen|vortex",
    /// "strength": f64} — déplace les objets mergés blendé par l'influence.
    pub effect: Option<ZoneEffect>,
    /// Marquage explicite de l'état *tenue* — défaut true (toucher = tenir,
    /// modèle console). Les chemins machine (replay au load) passent false.
    pub hold: Option<bool>,
    /// Actif/inactif — l'interaction live première (enable/disable sans
    /// détruire la zone). Défaut true.
    pub enabled: Option<bool>,
    /// Identité stable — round-trip save/load : une zone restaurée garde
    /// son id pour que l'automation par nom survive au cycle. Absent à la
    /// création → généré.
    pub id: Option<String>,
    /// Nom propre affiché — défaut dérivé à la création si absent.
    pub name: Option<String>,
}

/// ZoneParams → Zone : parsing partagé par add_zone et update_zone —
/// une seule validation, pas deux chemins qui pourraient diverger.
fn build_zone(params: ZoneParams) -> Result<Zone, IpcError> {
    let a = require_finite_vec3("a", params.a)?;
    let shape = match params.shape.to_lowercase().as_str() {
        "sphere" => ZoneShape::Sphere {
            center: a,
            radius: require_finite("radius", params.radius.unwrap_or(1.0))?,
        },
        "box" => ZoneShape::Box {
            min: a,
            max: require_finite_vec3(
                "b",
                params
                    .b
                    .ok_or_else(|| IpcError::validation("Box zone requires 'b' (max corner)"))?,
            )?,
        },
        s => {
            return Err(IpcError::validation(format!(
                "Unknown zone shape '{s}' (sphere|box)"
            )))
        }
    };
    let mut channels = SpatialChannels::default();
    for (name, value) in &params.channels {
        channels.set(
            SpatialChannel::from_str(name).map_err(IpcError::validation)?,
            require_finite(&format!("channel '{name}'"), *value)?,
        );
    }
    if channels.is_empty() && params.effect.is_none() {
        return Err(IpcError::validation(
            "Zone requires at least one channel or an effect",
        ));
    }
    // Strength finite obligatoire — un inf/NaN casserait le merge à chaque frame.
    match params.effect {
        Some(ZoneEffect::Repel { strength: s })
        | Some(ZoneEffect::Attract { strength: s })
        | Some(ZoneEffect::Dampen { strength: s })
        | Some(ZoneEffect::Vortex { strength: s }) => {
            require_finite("effect strength", s)?;
        }
        Some(ZoneEffect::Wind {
            direction,
            strength,
            drag,
        }) => {
            require_finite_vec3("wind direction", direction)?;
            require_finite("wind strength", strength)?;
            require_finite("wind drag", drag)?;
        }
        Some(ZoneEffect::Rail {
            direction,
            strength,
        }) => {
            require_finite_vec3("rail direction", direction)?;
            require_finite("rail strength", strength)?;
        }
        Some(ZoneEffect::Turbulence {
            scale,
            strength,
            speed,
            seed,
        }) => {
            require_finite("turbulence scale", scale)?;
            require_finite("turbulence strength", strength)?;
            require_finite("turbulence speed", speed)?;
            require_finite("turbulence seed", seed)?;
        }
        Some(ZoneEffect::VortexInertial {
            strength,
            radius,
            swirl,
            coupling,
        }) => {
            require_finite("vortex inertial strength", strength)?;
            require_finite("vortex inertial radius", radius)?;
            require_finite("vortex inertial swirl", swirl)?;
            require_finite("vortex inertial coupling", coupling)?;
        }
        None => {}
    }
    Ok(Zone {
        shape,
        falloff: params.falloff.unwrap_or(0.0).max(0.0),
        channels,
        objects: params.objects,
        enabled: params.enabled.unwrap_or(true),
        effect: params.effect,
        held: params.hold.unwrap_or(true),
        id: params
            .id
            .filter(|s| !s.is_empty())
            .unwrap_or_else(stagespace_engines::zones::gen_zone_id),
        name: params.name.unwrap_or_default(),
    })
}

/// Ajoute une zone d'effet spatial : les canaux listés sont tirés vers leurs
/// valeurs cibles proportionnellement à l'influence (smoothstep sur falloff).
#[tauri::command]
pub async fn add_zone(params: ZoneParams, state: State<'_, AppState>) -> Result<String, IpcError> {
    let zone = build_zone(params)?;
    let id = zone.id.clone();
    let merge_rt = lock_or_recover(&state.merge_runtime);
    merge_rt.add_zone(zone).map_err(IpcError::validation)?;
    Ok(id)
}

/// Remplace la zone à `index` — édition en place : la position dans la
/// liste est préservée, les autres zones ne dérivent pas. Nécessaire à
/// l'édition des zones depuis le panel FX (drag sur la scène, form).
#[tauri::command]
pub async fn update_zone(
    id: String,
    params: ZoneParams,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    let mut zone = build_zone(params)?;
    zone.id = id.clone();
    let merge_rt = lock_or_recover(&state.merge_runtime);
    if merge_rt.update_zone_by_id(&id, zone) {
        Ok(())
    } else {
        Err(IpcError::not_found(format!("No zone with id {id}")))
    }
}

/// Supprime une zone par identité stable — l'index se décale à chaque
/// suppression, l'id jamais : c'est l'opération de référence en live.
#[tauri::command]
pub async fn remove_zone(id: String, state: State<'_, AppState>) -> Result<(), IpcError> {
    let merge_rt = lock_or_recover(&state.merge_runtime);
    if merge_rt.remove_zone_by_id(&id) {
        Ok(())
    } else {
        Err(IpcError::not_found(format!("No zone with id {id}")))
    }
}

/// Efface toutes les zones
#[tauri::command]
pub async fn clear_zones(state: State<'_, AppState>) -> Result<(), IpcError> {
    let merge_rt = lock_or_recover(&state.merge_runtime);
    merge_rt.clear_zones();
    Ok(())
}

/// Libère une zone *tenue* — le « Clear » unitaire de la console : l'entité
/// n'est pas détruite, elle redevient vulnérable au prochain recall (la
/// partition reprend ses droits). Seul chemin de sortie de l'état tenu
/// hors capture/panic.
#[tauri::command]
pub async fn release_zone(id: String, state: State<'_, AppState>) -> Result<(), IpcError> {
    let merge_rt = lock_or_recover(&state.merge_runtime);
    if merge_rt.release_zone(&id) {
        Ok(())
    } else {
        Err(IpcError::not_found(format!("No held zone with id {id}")))
    }
}

/// Libère une modulation *tenue* — même sémantique que `release_zone`.
#[tauri::command]
pub async fn release_modulation(id: String, state: State<'_, AppState>) -> Result<(), IpcError> {
    let merge_rt = lock_or_recover(&state.merge_runtime);
    if merge_rt.release_modulation(&id) {
        Ok(())
    } else {
        Err(IpcError::not_found(format!(
            "No held modulation with id {id}"
        )))
    }
}

/// Libère une paire (objet, canal) *tenue* — même sémantique que
/// `release_zone` : la valeur n'est pas détruite, elle redevient vulnérable
/// au prochain recall.
#[tauri::command]
pub async fn release_channel(
    object_index: usize,
    channel: String,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    let ch = SpatialChannel::from_str(&channel).map_err(IpcError::validation)?;
    let merge_rt = lock_or_recover(&state.merge_runtime);
    if merge_rt.release_channel(object_index, ch) {
        Ok(())
    } else {
        Err(IpcError::not_found(format!(
            "No held channel {channel} on object {object_index}"
        )))
    }
}

/// Liste les paires (objet, canal) tenues — exposition wire du programmer
/// pour l'UI (badges held du panneau FX, strip de release).
#[tauri::command]
pub async fn list_held_channels(
    state: State<'_, AppState>,
) -> Result<Vec<(usize, SpatialChannel)>, IpcError> {
    let merge_rt = lock_or_recover(&state.merge_runtime);
    Ok(merge_rt.held_channel_keys())
}

/// Libère tout le programmer — zones, modulations et canaux tenus. Le « Clear »
/// global de la console : relâche tout sans rien détruire.
#[tauri::command]
pub async fn release_all_held(state: State<'_, AppState>) -> Result<(), IpcError> {
    let merge_rt = lock_or_recover(&state.merge_runtime);
    merge_rt.release_all_held();
    Ok(())
}

/// Liste les zones actives
#[tauri::command]
pub async fn list_zones(state: State<'_, AppState>) -> Result<Vec<Zone>, IpcError> {
    let merge_rt = lock_or_recover(&state.merge_runtime);
    Ok(merge_rt.zones())
}

/// Liste les canaux spatiaux qu'un profil OSC sérialise réellement —
/// source de vérité pour l'UI : un réglage sur un canal absent produit du
/// silence (ex : Holophonix n'émet que `gain`). Pure — le frontend passe
/// son `oscProfile` courant (`_state` requis par la signature Tauri).
#[tauri::command]
pub async fn get_profile_channels(
    profile: String,
    _state: State<'_, AppState>,
) -> Result<Vec<SpatialChannel>, IpcError> {
    let p = stagespace_engines::osc_sender::OscProfile::from_str(&profile)
        .map_err(IpcError::validation)?;
    Ok(p.supported_channels())
}
