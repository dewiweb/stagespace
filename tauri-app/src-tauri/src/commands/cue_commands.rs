//! Commands Tauri pour le cuelist (Phase 3 — cue system étendu).
//!
//! Store : snapshot complet (graph, macros, tracks, global graph, depths, manual positions)
//! Recall : désactiver/activer moves, hot-swap global graph, restaurer macros/depths/positions

use super::error::IpcError;
use super::state::lock_or_recover;
use crate::commands::state::emit_ui;
use crate::graph::parser::build_graph_from_json;
use crate::AppState;
use serde::Deserialize;
use stagespace_engines::{Cue, MacroSnapshot, SpatialMacroSnapshot};
use std::sync::atomic::AtomicBool;
use tauri::State;

/// RAII guard : remet recall_in_progress à false quand droppé (même si recall panique)
struct RecallGuard<'a>(&'a AtomicBool);
impl Drop for RecallGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

// ─── Store Cue ───

/// Données pour stocker un cue (envoyées par le frontend)
#[derive(Debug, Deserialize, ts_rs::TS)]
#[ts(export)]
pub struct StoreCueRequest {
    pub name: String,
    pub description: String,
    /// Sub-graph du move (graph_json)
    pub graph: stagespace_engines::GraphJson,
    /// Macros per-move (speed, scale, shift, rotation)
    pub macros: Option<MacroSnapshot>,
    /// Macros spatiales étendues (radius_scale, height_offset)
    pub spatial_macros: Option<SpatialMacroSnapshot>,
    /// Indices des tracks ciblées
    pub track_indices: Vec<usize>,
    /// Durée du crossfade
    pub fade_duration: f64,
    /// Numéro de cue
    pub cue_number: Option<String>,
    // ─── Phase 3 : champs étendus ───
    /// Graph global (post-processing)
    pub global_graph: Option<stagespace_engines::GraphJson>,
    /// Graph de modulation global (domaine signal → deltas de macros)
    #[serde(default)]
    pub signal_graph: Option<stagespace_engines::GraphJson>,
    /// IDs des moves actifs
    pub active_move_ids: Vec<String>,
    /// Profondeurs par track
    pub per_track_depths: Vec<f64>,
    /// Positions manuelles (drag 3D)
    pub manual_positions: std::collections::HashMap<usize, [f64; 3]>,
    /// Mode de la cue (Full par défaut)
    #[serde(default)]
    pub mode: stagespace_engines::CueMode,
    /// Portée d'une cue Tracking — ignorée en mode Full
    #[serde(default)]
    pub scope: stagespace_engines::CueScope,
    /// Attente avant exécution (s) — null = pas d'attente (contrat frontend)
    #[serde(default)]
    pub pre_wait: Option<f64>,
    /// Follow : auto-GO cue suivante après N s (None = off)
    #[serde(default)]
    pub follow: Option<f64>,
    /// Timecode de déclenchement (s)
    #[serde(default)]
    pub timecode: Option<f64>,
    /// CO5 — capture filtrée par catégories INDÉPENDAMMENT du mode :
    /// les flags `scope` à false vident les catégories correspondantes
    /// dans le snapshot, que la cue soit Full ou Tracking. Défaut false
    /// (compat : le scope ne filtrait qu'en Tracking).
    #[serde(default)]
    pub capture_scoped: Option<bool>,
    /// CO5 — flux Store console : ne capturer QUE le programmer —
    /// zones/modulations tenues, positions manuelles, moves en jeu
    /// (lecture B : le move en jeu est dans le programmer par
    /// construction). Les catégories sans sémantique tenue (channels,
    /// macros globales, graphes, mappings) sont exclues.
    #[serde(default)]
    pub held_only: Option<bool>,
    /// CO5 — relâcher le programmer après capture. Correct pour Store
    /// (entrer dans la partition relâche) ; FAUX pour les captures
    /// d'update (maintenance d'une cue existante — l'opérateur n'a
    /// rien rangé, il continue de tenir). Défaut true (compat).
    #[serde(default)]
    pub release: Option<bool>,
}

/// Stocke un cue (snapshot complet)
#[tauri::command]
pub async fn store_cue(
    request: StoreCueRequest,
    state: State<'_, AppState>,
) -> Result<Cue, IpcError> {
    let sh = crate::commands::state::Shared::from_state(&state);
    store_cue_inner(request, sh)
}

/// Corps testable de la capture — CO5 : scope capture-time (tous modes),
/// held_only (flux Store = le programmer seul), release paramétré.
pub(crate) fn store_cue_inner(
    request: StoreCueRequest,
    sh: crate::commands::state::Shared,
) -> Result<Cue, IpcError> {
    // Capturer l'état runtime réel du backend (P1-P4) — l'engine détient la
    // vérité, le frontend ne voit qu'une partie de cet état.
    let (object_channels, channel_modulations, zones, per_track_depths) = {
        let merge_rt = lock_or_recover(&sh.merge_runtime);
        (
            merge_rt.object_channels(),
            // Capture complète : tout entre dans le snapshot, entités tenues
            // comprises — mais la partition ne porte jamais l'état tenu
            // (strip held) : un recall restaure du contenu de scène, pas
            // de l'état opérateur. Le tri live/partition sera l'affaire
            // des modes de capture (chantier CONSOLE CO5).
            merge_rt
                .modulations()
                .into_iter()
                // CO5 — Store = le programmer seul : filtrer aux tenues
                // AVANT le strip (le strip efface l'information).
                .filter(|m| !request.held_only.unwrap_or(false) || m.held)
                .map(|m| stagespace_engines::ChannelModulation { held: false, ..m })
                .collect(),
            merge_rt
                .zones()
                .into_iter()
                .filter(|z| !request.held_only.unwrap_or(false) || z.held)
                .map(|z| stagespace_engines::Zone { held: false, ..z })
                .collect(),
            merge_rt.track_depths(),
        )
    };
    let osc_mappings = lock_or_recover(&sh.osc_receiver).list_mappings();

    // Validation frontière : NaN/inf dans un snapshot → valeurs pourries
    // réinjectées au recall (fade NaN, positions NaN, depths NaN).
    if !request.fade_duration.is_finite() || request.fade_duration < 0.0 {
        return Err(IpcError::validation(
            "fade_duration must be a finite non-negative number",
        ));
    }
    for (track, pos) in &request.manual_positions {
        if !pos.iter().all(|v| v.is_finite()) {
            return Err(IpcError::validation(format!(
                "manual_positions[{track}] must be finite"
            )));
        }
    }
    for (i, d) in request.per_track_depths.iter().enumerate() {
        if !d.is_finite() {
            return Err(IpcError::validation(format!(
                "per_track_depths[{i}] must be finite"
            )));
        }
    }

    // Phase 5 : snapshot complet de chaque move actif — assez pour que
    // `recall_cue` puisse les recréer seul (graph, tracks, loop, direction).
    let moves: Vec<stagespace_engines::MoveSnapshot> = {
        let movements = lock_or_recover(&sh.movements);
        movements
            .values()
            .map(|m| {
                let (fade_in, fade_out) = m.runtime.fade();
                stagespace_engines::MoveSnapshot {
                    id: m.id.clone(),
                    name: m.name.clone(),
                    graph_json: m.graph_json.clone(),
                    signal_graph: m.signal_graph.clone(),
                    osc_ids: m.osc_ids.clone(),
                    track_indices: m.track_indices.clone(),
                    is_preview: m.is_preview,
                    origin: m.origin,
                    duration: m.duration,
                    loop_mode: m.loop_mode.clone(),
                    direction: m.direction.clone(),
                    // Depths/phases/audio mods + enveloppe de cycle — snapshotés
                    // depuis le runtime live (toujours à jour, hot-swaps inclus).
                    animation_state: m.runtime.animation_state(),
                    fade_in,
                    fade_out,
                    // Sémantiques continue — sans elles le recall revertait
                    // silencieusement le "End: hold"/"Anchor: current".
                    end_mode: Some(m.end_mode),
                    anchor_mode: Some(m.anchor_mode),
                    anchor_target: m.anchor_target,
                    anchor_pose: m.anchor_pose.clone(),
                    // Transform per-move du worker (0.8.0) — snapshotée
                    // depuis le runtime live (hot-swaps inclus), sinon le
                    // recall respawnerait le move avec une transform neutre.
                    macros: {
                        let snap = m.runtime.macros().snapshot();
                        Some(stagespace_engines::MacroSnapshot {
                            speed: snap.speed,
                            scale: snap.scale,
                            shift_x: snap.shift.x,
                            shift_y: snap.shift.y,
                            shift_z: snap.shift.z,
                            yaw: snap.yaw,
                            pitch: snap.pitch,
                            roll: snap.roll,
                        })
                    },
                    // Le backend ignore les slots (concept frontend) — le
                    // stamping U1 est fait côté frontend au retour du store.
                    slot_id: None,
                }
            })
            .collect()
    };

    // Tracking : filtre ce qui est enregistré — object_channels/
    // manual_positions/depths restreints aux tracks du scope ; catégories
    // scope=false → None/vide (le recall ne les touche pas).
    let tracking = request.mode == stagespace_engines::CueMode::Tracking;
    // CO5 — le scope filtre à la capture en Tracking (sémantique
    // historique) OU quand l'opérateur demande une capture par scope
    // explicite, quel que soit le mode (capture-scoped du tableau D4).
    let filter_by_scope = tracking || request.capture_scoped.unwrap_or(false);
    let scope = request.scope;
    let scoped = |idx: usize| -> bool {
        !tracking || request.track_indices.is_empty() || request.track_indices.contains(&idx)
    };
    let held_only = request.held_only.unwrap_or(false);
    let object_channels = if filter_by_scope && !scope.channels {
        None
    } else if held_only {
        // Store lecture B : les canaux ont leur sémantique tenue (sidecar
        // merge) — seules les paires tenues entrent dans la capture.
        let held_keys: std::collections::HashSet<_> = lock_or_recover(&sh.merge_runtime)
            .held_channel_keys()
            .into_iter()
            .collect();
        let mut filtered: std::collections::HashMap<usize, stagespace_engines::SpatialChannels> =
            std::collections::HashMap::new();
        for (idx, chs) in object_channels {
            let mut entry = stagespace_engines::SpatialChannels::default();
            for (ch, v) in chs.iter() {
                if held_keys.contains(&(idx, ch)) {
                    entry.set(ch, v);
                }
            }
            if !entry.is_empty() && scoped(idx) {
                filtered.insert(idx, entry);
            }
        }
        // Aucune paire tenue → None (et non Some vide) : au recall, None
        // signifie « ne pas toucher aux canaux » — une map vide entrerait
        // dans la branche Some et pourrait altérer des canaux live que la
        // cue n'a jamais capturés.
        if filtered.is_empty() {
            None
        } else {
            Some(filtered)
        }
    } else {
        Some(
            object_channels
                .into_iter()
                .filter(|(i, _)| scoped(*i))
                .collect::<std::collections::HashMap<_, _>>(),
        )
    };
    let channel_modulations = if filter_by_scope && !scope.channels {
        None
    } else {
        Some(channel_modulations)
    };
    let manual_positions: std::collections::HashMap<usize, [f64; 3]> =
        if filter_by_scope && !scope.positions {
            // Catégorie hors scope — rien ne part dans le snapshot (le recall
            // ne touche pas ce qui n'est pas enregistré).
            std::collections::HashMap::new()
        } else {
            request
                .manual_positions
                .into_iter()
                .filter(|(i, _)| !tracking || scope.positions && scoped(*i))
                .collect()
        };
    // Vecteur positionnel : garder l'alignement index → track. Le scope
    // ne filtre PAS ici (sinon l'index 5 retomberait à 0) — il s'applique
    // au recall, en merge par index sur les depths courantes.
    let per_track_depths = if filter_by_scope && !scope.positions {
        Vec::new()
    } else {
        per_track_depths
    };
    let moves = if filter_by_scope && !scope.moves {
        Vec::new()
    } else {
        moves
    };
    let cue = Cue {
        id: uuid::Uuid::new_v4().to_string(),
        schema_version: Some(stagespace_engines::CUE_SCHEMA_VERSION),
        name: request.name,
        description: request.description,
        graph: Some(request.graph),
        timestamp: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs_f64())
            .unwrap_or(0.0),
        macros: if (filter_by_scope && !scope.macros) || held_only {
            None
        } else {
            request.macros
        },
        track_indices: request.track_indices,
        fade_duration: request.fade_duration,
        cue_number: request.cue_number,
        global_graph: if (filter_by_scope && !scope.global_graph) || held_only {
            None
        } else {
            request.global_graph
        },
        signal_graph: if (filter_by_scope && !scope.signal_graph) || held_only {
            None
        } else {
            request.signal_graph
        },
        active_move_ids: if filter_by_scope && !scope.moves {
            Vec::new()
        } else {
            request.active_move_ids
        },
        // Capturé depuis le runtime (comme zones/channels) — le champ de la
        // request était toujours [] côté frontend.
        per_track_depths,
        manual_positions,
        spatial_macros: if (filter_by_scope && !scope.macros) || held_only {
            None
        } else {
            request.spatial_macros
        },
        object_channels,
        channel_modulations,
        osc_mappings: if (filter_by_scope && !scope.osc_mappings) || held_only {
            None
        } else {
            Some(osc_mappings)
        },
        zones: if filter_by_scope && !scope.zones {
            None
        } else {
            Some(zones)
        },
        moves,
        mode: request.mode,
        scope,
        pre_wait: request.pre_wait,
        follow: request.follow,
        timecode: request.timecode,
    };

    // Entrer dans la partition relâche implicitement — les entités capturées
    // sont désormais protégées par la cue elle-même ; l'opérateur repart
    // les mains libres (modèle console : la protection change de mains).
    // Toute réécriture ultérieure re-tient naturellement (toucher = tenir).
    if request.release.unwrap_or(true) {
        lock_or_recover(&sh.merge_runtime).release_all_held();
    }

    // Émettre l'événement pour que le frontend persiste le cue
    emit_ui(&sh.event_sink, "cue-stored", &cue);

    Ok(cue)
}

/// Snapshot de cue AUTHORED (capture score) — les champs sont fournis
/// explicitement par le frontend (état évalué de la partition au
/// curseur), contrairement à `store_cue` qui capture l'état runtime
/// live. `moves` sont des MoveSnapshot complets — le recall les
/// recrée comme s'ils avaient été capturés live.
#[derive(Debug, Deserialize, ts_rs::TS)]
#[ts(export)]
pub struct StoreScoreCueRequest {
    pub name: String,
    pub description: String,
    /// Snapshots des moves actifs à l'instant capturé (clips slot
    /// couvrant le curseur, convertis par le frontend).
    pub moves: Vec<stagespace_engines::MoveSnapshot>,
    pub macros: Option<MacroSnapshot>,
    pub spatial_macros: Option<SpatialMacroSnapshot>,
    pub track_indices: Vec<usize>,
    pub fade_duration: f64,
    #[serde(default)]
    pub cue_number: Option<String>,
    #[serde(default)]
    pub global_graph: Option<stagespace_engines::GraphJson>,
    #[serde(default)]
    pub signal_graph: Option<stagespace_engines::GraphJson>,
    #[serde(default)]
    pub per_track_depths: Vec<f64>,
    #[serde(default)]
    pub manual_positions: std::collections::HashMap<usize, [f64; 3]>,
    #[serde(default)]
    pub object_channels:
        Option<std::collections::HashMap<usize, stagespace_engines::SpatialChannels>>,
    #[serde(default)]
    pub channel_modulations: Option<Vec<stagespace_engines::ChannelModulation>>,
    #[serde(default)]
    pub zones: Option<Vec<stagespace_engines::Zone>>,
    #[serde(default)]
    pub mode: stagespace_engines::CueMode,
    #[serde(default)]
    pub scope: stagespace_engines::CueScope,
    #[serde(default)]
    pub pre_wait: Option<f64>,
    #[serde(default)]
    pub follow: Option<f64>,
    #[serde(default)]
    pub timecode: Option<f64>,
}

/// Stocke une cue construite depuis la partition score (re-capture
/// arrangement→cue — docs/score-sequencer.md). Même contrat que
/// `store_cue` : validation des valeurs finies, id/timestamp côté
/// backend, `cue-stored` émis. `osc_mappings` et le `graph` legacy
/// restent vides — pas d'entité timeline correspondante.
#[tauri::command]
pub async fn store_score_cue(
    request: StoreScoreCueRequest,
    state: State<'_, AppState>,
) -> Result<Cue, IpcError> {
    if !request.fade_duration.is_finite() || request.fade_duration < 0.0 {
        return Err(IpcError::validation(
            "fade_duration must be a finite non-negative number",
        ));
    }
    for (track, pos) in &request.manual_positions {
        if !pos.iter().all(|v| v.is_finite()) {
            return Err(IpcError::validation(format!(
                "manual_positions[{track}] must be finite"
            )));
        }
    }
    for (i, d) in request.per_track_depths.iter().enumerate() {
        if !d.is_finite() {
            return Err(IpcError::validation(format!(
                "per_track_depths[{i}] must be finite"
            )));
        }
    }
    let cue = Cue {
        id: uuid::Uuid::new_v4().to_string(),
        schema_version: Some(stagespace_engines::CUE_SCHEMA_VERSION),
        name: request.name,
        description: request.description,
        // Champ legacy (sub-graph unique) — les moves portent leurs
        // propres graph_json ; vide honnêtement.
        graph: Some(stagespace_engines::GraphJson::default()),
        timestamp: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs_f64())
            .unwrap_or(0.0),
        macros: request.macros,
        track_indices: request.track_indices,
        fade_duration: request.fade_duration,
        cue_number: request.cue_number,
        global_graph: request.global_graph,
        signal_graph: request.signal_graph,
        active_move_ids: request.moves.iter().map(|m| m.id.clone()).collect(),
        per_track_depths: request.per_track_depths,
        manual_positions: request.manual_positions,
        spatial_macros: request.spatial_macros,
        object_channels: request.object_channels,
        channel_modulations: request.channel_modulations,
        osc_mappings: None,
        zones: request.zones,
        moves: request.moves,
        mode: request.mode,
        scope: request.scope,
        pre_wait: request.pre_wait,
        follow: request.follow,
        timecode: request.timecode,
    };
    emit_ui(&state.event_sink, "cue-stored", &cue);
    Ok(cue)
}

// ─── Recall Cue ───

/// Rappelle un cue : désactiver/activer moves, hot-swap global graph, restaurer macros/depths/positions
///
/// C'est la commande la plus lourde du backend (compile des graphes, join de
/// threads workers, respawn de moves) — elle tourne sur `spawn_blocking`
/// pour ne pas affamer l'executor async pendant un live.
#[tauri::command]
pub async fn recall_cue(
    cue: Cue,
    time_offset: Option<f64>,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    let sh = crate::commands::state::Shared::from_state(&state);
    let sink = sh.event_sink.clone();
    let sh2 = sh.clone();
    let cue_moves: Vec<String> = cue.moves.iter().map(|m| m.id.clone()).collect();
    let result = tauri::async_runtime::spawn_blocking(move || recall_cue_inner(cue, sh))
        .await
        .map_err(|e| IpcError::internal(format!("Cue recall task failed: {e}")))?;
    // Seek TC : offset temporel appliqué aux moves du cue — un locate
    // reprend la trajectoire à tc - cue.timecode, pas à t=0.
    if let Some(off) = time_offset {
        if off.is_finite() && result.is_ok() {
            let movements = lock_or_recover(&sh2.movements);
            for id in &cue_moves {
                if let Some(m) = movements.get(id) {
                    m.runtime.set_time_offset(off);
                }
            }
        }
    }
    // Le recall tue/respawn des moves (même partiellement en cas d'échec) —
    // l'UI doit resynchroniser sa liste sinon elle affiche des zombies.
    emit_ui(&sink, "active-moves-update", ());
    result
}

/// Park/unpark un objet : les recalls de cues n'écrivent plus ses canaux
/// (reprise manuelle prioritaire — sémantique Park des consoles).
#[tauri::command]
pub async fn park_object(obj: usize, state: State<'_, AppState>) -> Result<String, IpcError> {
    lock_or_recover(&state.merge_runtime).park_object(obj);
    Ok(format!("object {obj} parked"))
}

#[tauri::command]
pub async fn unpark_object(obj: usize, state: State<'_, AppState>) -> Result<String, IpcError> {
    lock_or_recover(&state.merge_runtime).unpark_object(obj);
    Ok(format!("object {obj} unparked"))
}

/// Objets parkés (indices) — pour l'indicateur UI : un objet parké
/// échappe aux recalls, l'opérateur doit le voir.
#[tauri::command]
pub async fn get_parked_objects(state: State<'_, AppState>) -> Result<Vec<usize>, IpcError> {
    let set = lock_or_recover(&state.merge_runtime).parked_objects();
    let mut v: Vec<usize> = set.into_iter().collect();
    v.sort_unstable();
    Ok(v)
}

pub(crate) fn recall_cue_inner(
    cue: Cue,
    sh: crate::commands::state::Shared,
) -> Result<(), IpcError> {
    // Versioning du contrat : un cue écrit par une version future pourrait
    // porter des champs que ce backend ignore — échec explicite plutôt
    // qu'un recall partiel silencieux.
    if cue.schema_version.unwrap_or(0) > stagespace_engines::CUE_SCHEMA_VERSION {
        return Err(IpcError::validation(format!(
            "Cue '{}' uses schema_version {} > supported {} — written by a newer version",
            cue.name,
            cue.schema_version.unwrap_or(0),
            stagespace_engines::CUE_SCHEMA_VERSION
        )));
    }
    // Anti-recall concurrent : si un recall est déjà en cours, refuser
    if sh
        .recall_in_progress
        .compare_exchange(
            false,
            true,
            std::sync::atomic::Ordering::SeqCst,
            std::sync::atomic::Ordering::SeqCst,
        )
        .is_err()
    {
        return Err(IpcError::busy(
            "A cue recall is already in progress — please wait.".to_string(),
        ));
    }

    // Garantir que le flag est remis à false quoi qu'il arrive
    let _guard = RecallGuard(&sh.recall_in_progress);

    // Panic beat : un deactivate pendant le recall doit l'avorter —
    // respawner des moves après un panic renverrait des sources vivantes
    // alors que l'opérateur vient d'arrêter d'urgence.
    let panic_gen_at_start = sh.deactivate_gen.load(std::sync::atomic::Ordering::SeqCst);

    // Anti-loop OSC IN : ignorer les messages entrants pendant le recall —
    // le renderer renvoie souvent un echo des valeurs qu'on vient d'envoyer.
    // La fenêtre couvre le recall entier : fade_in des moves respawnés +
    // marge de settle (le fixe 500ms expirait avant la fin d'un long fade,
    // laissant passer les echos de fin de cue).
    // Clampée comme osc_suppress_in : un fade_duration géant (cue .hfg
    // éditée à la main) overflowait le u64 et paniquait à mi-recall.
    const MAX_SUPPRESS_MS: u64 = 120_000;
    let suppress_ms =
        (500.0 + cue.fade_duration.max(0.0) * 1000.0).min(MAX_SUPPRESS_MS as f64) as u64;
    lock_or_recover(&sh.osc_receiver).suppress_ms(suppress_ms);

    // Crossfade de l'output layer : tout ce que le post-merge lit hors
    // positions mergées (graph global, macros, positions manuelles,
    // depths, canaux, zones, modulations) est figé en `from` — les writes
    // ci-dessous écrivent la cible (Live) et le merge blende entre les
    // deux sur `cue.fade_duration` au lieu de sauter. fade=0 → no-op.
    lock_or_recover(&sh.merge_runtime).begin_transition(cue.fade_duration);

    // Mode Tracking : n'appliquer que les catégories cochées — les moves
    // hors cue continuent de tourner, les canaux/positions sont mergés
    // (jamais clear-all), les catégories scope=false ne sont pas touchées.
    let tracking = cue.mode == stagespace_engines::CueMode::Tracking;
    let scope = cue.scope;

    // 1. Hot-swap le graph global AVANT de désactiver les moves (fail-fast sans side effects)
    //    Si la compilation échoue, on retourne une erreur sans avoir modifié l'état.
    if let Some(global_graph) = cue
        .global_graph
        .as_ref()
        .filter(|_| !tracking || scope.global_graph)
    {
        let audio_state = {
            let merge_rt = lock_or_recover(&sh.merge_runtime);
            merge_rt
                .audio_state_arc()
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone()
        };

        let graph = build_graph_from_json(global_graph, &audio_state)
            .map_err(|e| IpcError::validation(format!("Failed to parse global graph: {e}")))?;

        let effects = stagespace_engines::extract_graph_effects(&graph)
            .map_err(|e| IpcError::validation(format!("Failed to extract graph effects: {e:?}")))?;

        let macros = lock_or_recover(&sh.merge_runtime).macros();

        let compile_params = stagespace_engines::PostProcessCompileParams { graph, macros };

        let post_process_fn = stagespace_engines::compile_post_process(compile_params)
            .map_err(|e| IpcError::validation(format!("Failed to compile global graph: {e:?}")))?;

        let merge_rt = lock_or_recover(&sh.merge_runtime);
        merge_rt.swap_post_process_fn(post_process_fn);
        merge_rt.set_move_ref(effects.move_ref);
        // Idem update_global_graph : un node Merge peut fixer la stratégie.
        if let Some(strategy) = effects.strategy {
            merge_rt.set_merge_strategy(strategy);
        }
    }

    // 1b. Idem pour le graph de modulation global (domaine signal → deltas
    //     de macros) : recompilé + swappé si le cue en porte un.
    if let Some(signal_graph_json) = cue
        .signal_graph
        .as_ref()
        .filter(|_| !tracking || scope.signal_graph)
    {
        let audio_state = {
            let merge_rt = lock_or_recover(&sh.merge_runtime);
            merge_rt
                .audio_state_arc()
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone()
        };
        let graph = build_graph_from_json(signal_graph_json, &audio_state)
            .map_err(|e| IpcError::validation(format!("Failed to parse signal graph: {e}")))?;
        let merge_rt = lock_or_recover(&sh.merge_runtime);
        // Un graphe signal sans SignalOut n'a aucune sortie — il ne peut
        // jamais avoir produit de modulation (snapshot d'une édition en
        // cours). Le traiter comme « pas de modulation » plutôt que de
        // faire échouer le recall entier sur un no-op.
        if graph
            .nodes
            .values()
            .any(|n| n.node_type == stagespace_engines::NodeType::SignalOut)
        {
            let signal_fn = stagespace_engines::compile_signal_graph(&graph).map_err(|e| {
                IpcError::validation(format!("Failed to compile signal graph: {e:?}"))
            })?;
            merge_rt.swap_signal_fn(signal_fn);
        } else {
            eprintln!("[WARN] recall: signal graph without SignalOut — treated as no modulation");
            merge_rt.swap_signal_fn(stagespace_engines::signal_compiler::empty_signal_fn());
        }
    } else if !tracking {
        // Le cue ne porte pas de graph signal → la modulation globale
        // est reset. Sans ça, la SignalFn du cue précédent survivrait au
        // recall (deltas stales sur les macros).
        lock_or_recover(&sh.merge_runtime)
            .swap_signal_fn(stagespace_engines::signal_compiler::empty_signal_fn());
    }

    // 2. Désactiver les moves absents du cue (Full uniquement — Tracking
    //    ne tue jamais un move non listé). Quand le cue porte des
    //    snapshots (Phase 5), `moves` est la vérité backend — un move spawné
    //    entre le poll frontend et le store y figure, alors qu'il manquerait
    //    dans active_move_ids (killed-then-respawned au lieu de continuer).
    if !tracking {
        let movements = lock_or_recover(&sh.movements);
        let active_ids: std::collections::HashSet<&str> = if cue.moves.is_empty() {
            cue.active_move_ids.iter().map(|s| s.as_str()).collect()
        } else {
            cue.moves.iter().map(|s| s.id.as_str()).collect()
        };

        let to_deactivate: Vec<String> = movements
            .keys()
            .filter(|id| !active_ids.contains(id.as_str()))
            .cloned()
            .collect();

        drop(movements);

        for id in to_deactivate {
            // Retirer de la map + unregister du merge + stop du worker.
            // Un id en cours d'activation (pending) n'est pas touché — il
            // s'auto-abortera via le check recall_in_progress de spawn_move.
            let movement = {
                let pending = lock_or_recover(&sh.pending_move_ids);
                let mut movements = lock_or_recover(&sh.movements);
                if pending.contains(&id) {
                    None
                } else {
                    movements.remove(&id)
                }
            };
            {
                let merge_rt = lock_or_recover(&sh.merge_runtime);
                merge_rt.unregister_move(&id);
            }
            if let Some(movement) = movement {
                // stop() join le thread proprement — fait HORS des locks.
                movement.runtime.stop();
            }
        }
    }

    // 3+4. Restaurer les macros — UNE écriture atomique (restore_all) :
    //      les 5 set_* séparés laissaient plusieurs frames lire un mix
    //      ancien/nouveau pendant le recall.
    if (!tracking || scope.macros) && (cue.macros.is_some() || cue.spatial_macros.is_some()) {
        let merge_rt = lock_or_recover(&sh.merge_runtime);
        let ms = merge_rt.macros();
        let mut snap = ms.snapshot();
        if let Some(ref macros) = cue.macros {
            snap.scale = macros.scale;
            snap.shift = nalgebra::Vector3::new(macros.shift_x, macros.shift_y, macros.shift_z);
            snap.yaw = macros.yaw;
            snap.pitch = macros.pitch;
            snap.roll = macros.roll;
        }
        if let Some(ref spatial) = cue.spatial_macros {
            snap.radius_scale = spatial.radius_scale;
            snap.height_offset = spatial.height_offset;
        }
        ms.restore_all(&snap);
    }

    // 5. Restaurer les per-track depths (Tracking + scope.positions →
    //    merge par index, jamais clear).
    if !cue.per_track_depths.is_empty() && (!tracking || scope.positions) {
        let merge_rt = lock_or_recover(&sh.merge_runtime);
        if !tracking {
            merge_rt.set_track_depths(cue.per_track_depths.clone());
        } else {
            // Merge par index : seules les tracks du scope sont écrites —
            // le vec du cue reste aligné sur la liste globale des tracks.
            let scoped = |i: usize| cue.track_indices.is_empty() || cue.track_indices.contains(&i);
            let mut cur = merge_rt.track_depths();
            if cur.len() < cue.per_track_depths.len() {
                cur.resize(cue.per_track_depths.len(), 1.0);
            }
            for (i, d) in cue.per_track_depths.iter().enumerate() {
                if scoped(i) {
                    cur[i] = *d;
                }
            }
            merge_rt.set_track_depths(cur);
        }
    }

    // 6. Restaurer les manual positions — Full = clear+set (snapshot
    //    exact) ; Tracking+scope.positions = merge (set, jamais clear).
    {
        let merge_rt = lock_or_recover(&sh.merge_runtime);
        if !tracking {
            // Park survit au recall : sauvegarder les positions manuelles
            // des objets parkés avant le clear, les restaurer après, et ne
            // jamais les écraser par le snapshot (même règle que les canaux).
            let parked = merge_rt.parked_objects();
            let kept: Vec<(usize, [f64; 3])> = parked
                .iter()
                .filter_map(|i| merge_rt.manual_position(*i).map(|p| (*i, p)))
                .collect();
            merge_rt.clear_all_manual_positions();
            for (idx, pos) in &cue.manual_positions {
                if parked.contains(idx) {
                    continue;
                }
                merge_rt.set_manual_position(*idx, *pos);
            }
            for (idx, pos) in kept {
                merge_rt.set_manual_position(idx, pos);
            }
        } else if scope.positions {
            for (idx, pos) in &cue.manual_positions {
                merge_rt.set_manual_position(*idx, *pos);
            }
        }
    }

    // 6b. Restaurer l'état Phase 4 (canaux, modulations, zones, mappings OSC IN)
    //     Champ absent (ancien cue) = ne pas toucher à l'état courant ;
    //     champ présent (même vide) = restaurer exactement le snapshot.
    {
        let merge_rt = lock_or_recover(&sh.merge_runtime);
        if let Some(ref channels) = cue.object_channels {
            // Full = snapshot exact (clear+set) ; Tracking = merge par
            // objet (un objet hors scope garde sa valeur).
            // Objets parkés : jamais touchés par une cue — leurs canaux
            // courants sont sauvegardés avant le clear et restaurés après.
            let parked = merge_rt.parked_objects();
            let kept: Vec<(usize, stagespace_engines::SpatialChannels)> =
                if !tracking && !parked.is_empty() {
                    let cur = merge_rt.object_channels();
                    parked
                        .iter()
                        .filter_map(|i| cur.get(i).copied().map(|c| (*i, c)))
                        .collect()
                } else {
                    Vec::new()
                };
            if !tracking {
                merge_rt.clear_object_channels_keep_held();
            }
            // Dominance console — même sémantique que zones/modulations :
            // une paire (objet, canal) *tenue* n'est jamais écrasée par la
            // version cue — le programmer domine jusqu'au release explicite.
            let held_keys: std::collections::HashSet<_> =
                merge_rt.held_channel_keys().into_iter().collect();
            if !tracking || scope.channels {
                for (idx, chs) in channels {
                    if parked.contains(idx) {
                        continue;
                    }
                    for (ch, v) in chs.iter() {
                        if held_keys.contains(&(*idx, ch)) {
                            continue;
                        }
                        merge_rt.set_object_channel(*idx, ch, v);
                    }
                }
            }
            for (idx, chs) in kept {
                for (ch, v) in chs.iter() {
                    merge_rt.set_object_channel(idx, ch, v);
                }
            }
        }
        if let Some(mods) = cue
            .channel_modulations
            .as_ref()
            .filter(|_| !tracking || scope.channels)
        {
            merge_rt.clear_modulations_keep_held();
            // Dominance console : une modulation *tenue* par l'opérateur
            // n'est jamais écrasée par la version cue de la même entité —
            // le programmer domine la playback jusqu'à libération explicite.
            // (Obligatoire aussi pour l'unicité : add_modulation empile sans
            // déduplication, la tenue survit au clear.)
            let held_ids: std::collections::HashSet<String> =
                merge_rt.held_modulation_ids().into_iter().collect();
            for rule in mods.iter() {
                if held_ids.contains(&rule.id) {
                    continue;
                }
                // Un cue au-delà du cap tronque au lieu d'échouer le recall
                // entier — les 64 premières règles suffisent en pratique.
                if merge_rt.add_modulation(rule.clone()).is_err() {
                    break;
                }
            }
        }
        if let Some(zs) = cue.zones.as_ref().filter(|_| !tracking || scope.zones) {
            merge_rt.clear_zones_keep_held();
            // Dominance console — même sémantique que les modulations :
            // la version tenue survit au clear et n'est pas écrasée.
            let held_ids: std::collections::HashSet<_> =
                merge_rt.held_zone_ids().into_iter().collect();
            for z in zs.iter() {
                if held_ids.contains(&z.id) {
                    continue;
                }
                if merge_rt.add_zone(z.clone()).is_err() {
                    break;
                }
            }
        }
    }
    if let Some(maps) = cue
        .osc_mappings
        .as_ref()
        .filter(|_| !tracking || scope.osc_mappings)
    {
        let receiver = lock_or_recover(&sh.osc_receiver);
        receiver.clear_mappings();
        for m in maps.iter() {
            // Un mapping invalide dans un vieux cue ne doit pas faire
            // échouer le recall — on log et on continue
            if let Err(e) = receiver.add_mapping(m.clone()) {
                eprintln!("[WARN] Skipping invalid OSC mapping '{}': {e}", m.address);
            }
        }
    }

    // Veto panic — un deactivate a eu lieu pendant le recall : le panic
    // gagne, on ne respawn rien. Le guard libère recall_in_progress.
    if sh.deactivate_gen.load(std::sync::atomic::Ordering::SeqCst) != panic_gen_at_start {
        return Err(IpcError::conflict(
            "Recall aborted — panic/deactivate during recall".to_string(),
        ));
    }

    // 7. Restaurer les moves snapshotés au store (Phase 5). Le backend
    //    recrée les workers lui-même — un move snapshoté reprend exactement
    //    son graphe, ses tracks, son loop/direction. Champ vide = cue ancien
    //    format → le frontend rejoue `cue.graph` (listener cue-recalled).
    let mut failed_moves: Vec<serde_json::Value> = Vec::new();
    if !cue.moves.is_empty() && (!tracking || scope.moves) {
        use crate::commands::merge_commands::{
            parse_direction, parse_loop_mode, spawn_move_for_recall, MoveSpec,
        };
        // Speed de repli (cues ancien format — pas de macros per-move) :
        // le cue-level s'appliquait uniformément à tous les moves.
        let fallback_speed = cue.macros.as_ref().map(|m| m.speed);
        for snap in &cue.moves {
            // Déjà actif et running → ne pas respawner (le move continue).
            let already_running = {
                let movements = lock_or_recover(&sh.movements);
                let worker_alive = movements
                    .get(&snap.id)
                    .is_some_and(|m| m.runtime.is_running());
                // Worker vivant mais retiré du merge (stale-kill) = zombie —
                // il faut respawn. is_running() seul ne suffit pas.
                let in_merge = lock_or_recover(&sh.merge_runtime).has_move(&snap.id);
                worker_alive && in_merge
            };
            if already_running {
                continue;
            }
            // Entrée fantôme (worker stoppé ou zombie hors-merge) → purger.
            let ghost = lock_or_recover(&sh.movements).remove(&snap.id);
            if let Some(mv) = ghost {
                mv.runtime.stop();
            }
            let spec = MoveSpec {
                id: snap.id.clone(),
                name: snap.name.clone(),
                graph_json: snap.graph_json.clone(),
                osc_ids: snap.osc_ids.clone(),
                track_indices: snap.track_indices.clone(),
                is_preview: snap.is_preview,
                origin: snap.origin,
                duration: snap.duration,
                loop_mode: parse_loop_mode(&snap.loop_mode),
                direction: parse_direction(&snap.direction),
                fade: Some((snap.fade_in, snap.fade_out)),
                // Macros per-move (0.8.0) : le snapshot du worker prime ;
                // cues ancien format → speed cue-level, transform neutre.
                speed: snap.macros.as_ref().map(|m| m.speed).or(fallback_speed),
                spatial_macros: snap.macros.as_ref().map(|m| {
                    crate::commands::merge_commands::SpatialMacroInit {
                        scale: m.scale,
                        shift: (m.shift_x, m.shift_y, m.shift_z),
                        rotation: (m.yaw, m.pitch, m.roll),
                    }
                }),
                animation_state: snap.animation_state.clone(),
                signal_graph: snap.signal_graph.clone(),
                end_mode: snap.end_mode.unwrap_or_default(),
                anchor_mode: snap.anchor_mode.unwrap_or_default(),
                anchor_target: snap.anchor_target,
                anchor_pose: snap.anchor_pose.clone(),
                clear_manual_positions: false,
            };
            match spawn_move_for_recall(spec, &sh) {
                Ok(_) => {
                    if cue.fade_duration > 0.0 {
                        lock_or_recover(&sh.merge_runtime)
                            .start_fade_in(&snap.id, cue.fade_duration);
                    }
                }
                // Un move qui échoue ne doit pas faire échouer le recall
                // entier — on log et on continue (partial recall visible).
                // La cause est embarquée dans le payload (U3) : un échec de
                // respawn est toujours antérieur à l'émission OSC (validation
                // tracks, compile du graphe…) — pointer le spatializer serait
                // un faux diagnostic.
                Err(e) => {
                    eprintln!("[WARN] recall: failed to respawn move '{}': {e}", snap.id);
                    failed_moves.push(serde_json::json!({
                        "id": snap.id,
                        "error": e.to_string(),
                    }));
                }
            }
        }
    }

    // Le payload porte les respawns échoués — un recall partiel ne doit pas
    // passer pour un succès côté UI.
    emit_ui(
        &sh.event_sink,
        "cue-recalled",
        serde_json::json!({ "cue_id": cue.id, "failed_moves": failed_moves }),
    );

    Ok(())
}

// ─── Recall partiel (CONSOLE CO3) ───

/// Sélection de composants pour le recall partiel — le triplet de D2
/// (catégories × tracks × composants) ramené à son cas réel : chaque
/// catégorie est une liste d'identités, les bools pour les indivisibles.
/// Liste vide = la catégorie n'est pas touchée, jamais.
#[derive(Debug, Clone, Default, serde::Deserialize)]
pub struct PartialRecallSelection {
    #[serde(default)]
    pub move_ids: Vec<String>,
    #[serde(default)]
    pub zone_ids: Vec<String>,
    #[serde(default)]
    pub modulation_ids: Vec<String>,
    #[serde(default)]
    pub position_objects: Vec<usize>,
    #[serde(default)]
    pub channel_objects: Vec<usize>,
    #[serde(default)]
    pub macros: bool,
    #[serde(default)]
    pub global_graph: bool,
    #[serde(default)]
    pub signal_graph: bool,
}

/// Recall partiel — « recall la sélection ». Sémantique D2 arrêtée :
/// - ne touche que ce qui est sélectionné — upsert pur, JAMAIS de clear,
///   JAMAIS de kill de moves (un recall partiel ne tue rien, quoi qu'il
///   arrive — c'est ce qui le distingue structurellement du recall Tracking)
/// - le crossfade output-layer s'applique tel quel (fade de la cue)
/// - la dominance programmer s'applique : une zone/modulation *tenue* n'est
///   pas écrasée même quand l'opérateur la sélectionne — cohérence du modèle
///   console (on ne crée pas d'exception invisible ; l'opérateur qui veut la
///   version cue relâche d'abord, et les badges tenue lui disent pourquoi
///   « rien ne s'est passé »)
/// - un move sélectionné déjà running n'est pas respawné (il continue) —
///   la sélection l'applique seulement s'il est mort/absent
#[tauri::command]
pub async fn recall_cue_partial(
    cue: Cue,
    selection: PartialRecallSelection,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    let sh = crate::commands::state::Shared::from_state(&state);
    let sink = sh.event_sink.clone();
    let cue_id = cue.id.clone();
    tauri::async_runtime::spawn_blocking(move || recall_cue_partial_inner(cue, selection, sh))
        .await
        .map_err(|e| IpcError::internal(format!("Partial recall task failed: {e}")))??;
    // L'événement porte partial:true — le frontend rafraîchit son état
    // comme pour un recall complet, sans rejouer les legacy listeners.
    emit_ui(
        &sink,
        "cue-recalled",
        serde_json::json!({ "cue_id": cue_id, "failed_moves": [], "partial": true }),
    );
    Ok(())
}

/// Extraction vers l'état live (CO2) — matérialise les composants
/// sélectionnés d'une cue comme état opérateur, SANS exécution :
///
/// - **pas de crossfade** — placement chirurgical instantané, pas une
///   performance (le fondu exécuté est le territoire du recall)
/// - **tenu** — toucher = tenir : les zones/modulations extraites
///   naissent held, l'opérateur en est propriétaire (CO4). Pas de skip
///   de dominance : l'extraction EST le toucher — écraser une entité
///   tenue du même id est exactement l'intention déclarée.
/// - **moves exclus** — un move live est de l'exécution (spawn), pas du
///   placement. L'extraction d'un move a sa destination propre : la
///   library (frontend pur).
/// - macros incluses — la transform globale est de l'état plaçable.
#[tauri::command]
pub async fn extract_cue_to_live(
    cue: Cue,
    selection: PartialRecallSelection,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    let sh = crate::commands::state::Shared::from_state(&state);
    tauri::async_runtime::spawn_blocking(move || extract_cue_to_live_inner(cue, selection, sh))
        .await
        .map_err(|e| IpcError::internal(format!("Extract task failed: {e}")))??;
    Ok(())
}

pub(crate) fn extract_cue_to_live_inner(
    cue: Cue,
    selection: PartialRecallSelection,
    sh: crate::commands::state::Shared,
) -> Result<(), IpcError> {
    {
        // Macros globales — upsert atomique, même primitive que le recall.
        if selection.macros && (cue.macros.is_some() || cue.spatial_macros.is_some()) {
            let merge_rt = lock_or_recover(&sh.merge_runtime);
            let ms = merge_rt.macros();
            let mut snap = ms.snapshot();
            if let Some(ref macros) = cue.macros {
                snap.scale = macros.scale;
                snap.shift = nalgebra::Vector3::new(macros.shift_x, macros.shift_y, macros.shift_z);
                snap.yaw = macros.yaw;
                snap.pitch = macros.pitch;
                snap.roll = macros.roll;
            }
            if let Some(ref spatial) = cue.spatial_macros {
                snap.radius_scale = spatial.radius_scale;
                snap.height_offset = spatial.height_offset;
            }
            ms.restore_all(&snap);
        }

        // Positions manuelles — placement opérateur par nature.
        {
            let merge_rt = lock_or_recover(&sh.merge_runtime);
            for obj in &selection.position_objects {
                if let Some(pos) = cue.manual_positions.get(obj) {
                    merge_rt.set_manual_position(*obj, *pos);
                }
            }
        }

        // Canaux objets — upsert par objet.
        if let Some(ref channels) = cue.object_channels {
            let merge_rt = lock_or_recover(&sh.merge_runtime);
            for obj in &selection.channel_objects {
                if let Some(chs) = channels.get(obj) {
                    for (ch, v) in chs.iter() {
                        merge_rt.set_object_channel(*obj, ch, v);
                    }
                }
            }
        }

        // Zones — upsert en HELD : l'extraction est un acte de placement
        // opérateur. Pas de dominance — toucher une entité tenue du même
        // id est l'intention même.
        if let Some(ref zones) = cue.zones {
            let merge_rt = lock_or_recover(&sh.merge_runtime);
            for z in zones.iter() {
                if !selection.zone_ids.contains(&z.id) {
                    continue;
                }
                let mut placed = z.clone();
                placed.held = true;
                if !merge_rt.update_zone_by_id(&z.id, placed.clone())
                    && merge_rt.add_zone(placed).is_err()
                {
                    break;
                }
            }
        }

        // Modulations — même upsert en held.
        if let Some(ref mods) = cue.channel_modulations {
            let merge_rt = lock_or_recover(&sh.merge_runtime);
            for rule in mods.iter() {
                if !selection.modulation_ids.contains(&rule.id) {
                    continue;
                }
                let mut placed = rule.clone();
                placed.held = true;
                let existing_idx = merge_rt.modulations().iter().position(|m| m.id == rule.id);
                match existing_idx {
                    Some(idx) => {
                        merge_rt.update_modulation(idx, placed);
                    }
                    None => {
                        if merge_rt.add_modulation(placed).is_err() {
                            break;
                        }
                    }
                }
            }
        }
        Ok::<(), IpcError>(())
    }
}

pub(crate) fn recall_cue_partial_inner(
    cue: Cue,
    selection: PartialRecallSelection,
    sh: crate::commands::state::Shared,
) -> Result<(), IpcError> {
    if cue.schema_version.unwrap_or(0) > stagespace_engines::CUE_SCHEMA_VERSION {
        return Err(IpcError::validation(format!(
            "Cue '{}' uses schema_version {} > supported {}",
            cue.name,
            cue.schema_version.unwrap_or(0),
            stagespace_engines::CUE_SCHEMA_VERSION
        )));
    }
    if sh
        .recall_in_progress
        .compare_exchange(
            false,
            true,
            std::sync::atomic::Ordering::SeqCst,
            std::sync::atomic::Ordering::SeqCst,
        )
        .is_err()
    {
        return Err(IpcError::busy(
            "A cue recall is already in progress — please wait.".to_string(),
        ));
    }
    let _guard = RecallGuard(&sh.recall_in_progress);
    let panic_gen_at_start = sh.deactivate_gen.load(std::sync::atomic::Ordering::SeqCst);

    const MAX_SUPPRESS_MS: u64 = 120_000;
    let suppress_ms =
        (500.0 + cue.fade_duration.max(0.0) * 1000.0).min(MAX_SUPPRESS_MS as f64) as u64;
    lock_or_recover(&sh.osc_receiver).suppress_ms(suppress_ms);
    lock_or_recover(&sh.merge_runtime).begin_transition(cue.fade_duration);

    // Graphes indivisibles — même code que le recall complet, en plus simple :
    // sélectionnés ou non, jamais de reset (l'absence de sélection n'est pas
    // une remise à zéro — ne rien toucher est le défaut du partiel).
    if selection.global_graph {
        if let Some(global_graph) = cue.global_graph.as_ref() {
            let audio_state = {
                let merge_rt = lock_or_recover(&sh.merge_runtime);
                merge_rt
                    .audio_state_arc()
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .clone()
            };
            let graph = build_graph_from_json(global_graph, &audio_state)
                .map_err(|e| IpcError::validation(format!("Failed to parse global graph: {e}")))?;
            let effects = stagespace_engines::extract_graph_effects(&graph).map_err(|e| {
                IpcError::validation(format!("Failed to extract graph effects: {e:?}"))
            })?;
            let macros = lock_or_recover(&sh.merge_runtime).macros();
            let compile_params = stagespace_engines::PostProcessCompileParams { graph, macros };
            let post_process_fn = stagespace_engines::compile_post_process(compile_params)
                .map_err(|e| {
                    IpcError::validation(format!("Failed to compile global graph: {e:?}"))
                })?;
            let merge_rt = lock_or_recover(&sh.merge_runtime);
            merge_rt.swap_post_process_fn(post_process_fn);
            merge_rt.set_move_ref(effects.move_ref);
            if let Some(strategy) = effects.strategy {
                merge_rt.set_merge_strategy(strategy);
            }
        }
    }
    if selection.signal_graph {
        if let Some(signal_graph_json) = cue.signal_graph.as_ref() {
            let audio_state = {
                let merge_rt = lock_or_recover(&sh.merge_runtime);
                merge_rt
                    .audio_state_arc()
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .clone()
            };
            let graph = build_graph_from_json(signal_graph_json, &audio_state)
                .map_err(|e| IpcError::validation(format!("Failed to parse signal graph: {e}")))?;
            let merge_rt = lock_or_recover(&sh.merge_runtime);
            if graph
                .nodes
                .values()
                .any(|n| n.node_type == stagespace_engines::NodeType::SignalOut)
            {
                let signal_fn = stagespace_engines::compile_signal_graph(&graph).map_err(|e| {
                    IpcError::validation(format!("Failed to compile signal graph: {e:?}"))
                })?;
                merge_rt.swap_signal_fn(signal_fn);
            }
        }
    }

    // Macros globales — upsert atomique comme le recall complet.
    if selection.macros && (cue.macros.is_some() || cue.spatial_macros.is_some()) {
        let merge_rt = lock_or_recover(&sh.merge_runtime);
        let ms = merge_rt.macros();
        let mut snap = ms.snapshot();
        if let Some(ref macros) = cue.macros {
            snap.scale = macros.scale;
            snap.shift = nalgebra::Vector3::new(macros.shift_x, macros.shift_y, macros.shift_z);
            snap.yaw = macros.yaw;
            snap.pitch = macros.pitch;
            snap.roll = macros.roll;
        }
        if let Some(ref spatial) = cue.spatial_macros {
            snap.radius_scale = spatial.radius_scale;
            snap.height_offset = spatial.height_offset;
        }
        ms.restore_all(&snap);
    }

    // Positions manuelles — upsert par objet, seulement les sélectionnés.
    // Jamais de clear : les tracks hors sélection gardent leur état.
    {
        let merge_rt = lock_or_recover(&sh.merge_runtime);
        for obj in &selection.position_objects {
            if let Some(pos) = cue.manual_positions.get(obj) {
                merge_rt.set_manual_position(*obj, *pos);
            }
        }
    }

    // Canaux objets — upsert par objet.
    if let Some(ref channels) = cue.object_channels {
        let merge_rt = lock_or_recover(&sh.merge_runtime);
        for obj in &selection.channel_objects {
            if let Some(chs) = channels.get(obj) {
                for (ch, v) in chs.iter() {
                    merge_rt.set_object_channel(*obj, ch, v);
                }
            }
        }
    }

    // Zones — upsert par id (update si l'entité vit, add sinon). Dominance :
    // une zone tenue n'est pas écrasée — cohérence console, cf. doc comment.
    if let Some(ref zones) = cue.zones {
        let merge_rt = lock_or_recover(&sh.merge_runtime);
        let held_ids: std::collections::HashSet<String> =
            merge_rt.held_zone_ids().into_iter().collect();
        for z in zones.iter() {
            if !selection.zone_ids.contains(&z.id) || held_ids.contains(&z.id) {
                continue;
            }
            if !merge_rt.update_zone_by_id(&z.id, z.clone())
                && merge_rt.add_zone(z.clone()).is_err()
            {
                break;
            }
        }
    }

    // Modulations — même upsert par id : add_modulation empile sans
    // dédupliquer, l'update in-place passe par la recherche d'index.
    if let Some(ref mods) = cue.channel_modulations {
        let merge_rt = lock_or_recover(&sh.merge_runtime);
        let held_ids: std::collections::HashSet<String> =
            merge_rt.held_modulation_ids().into_iter().collect();
        for rule in mods.iter() {
            if !selection.modulation_ids.contains(&rule.id) || held_ids.contains(&rule.id) {
                continue;
            }
            let existing_idx = merge_rt.modulations().iter().position(|m| m.id == rule.id);
            match existing_idx {
                Some(idx) => {
                    merge_rt.update_modulation(idx, rule.clone());
                }
                None => {
                    if merge_rt.add_modulation(rule.clone()).is_err() {
                        break;
                    }
                }
            }
        }
    }

    // Veto panic — même règle que le recall complet : un deactivate pendant
    // le recall gagne, on ne respawn rien.
    if sh.deactivate_gen.load(std::sync::atomic::Ordering::SeqCst) != panic_gen_at_start {
        return Err(IpcError::conflict(
            "Recall aborted — panic/deactivate during recall".to_string(),
        ));
    }

    // Moves — spawn si absent/mort, jamais de kill, jamais de respawn d'un
    // move running (il continue). Réutilise le chemin exact du recall complet.
    if !selection.move_ids.is_empty() {
        use crate::commands::merge_commands::{
            parse_direction, parse_loop_mode, spawn_move_for_recall, MoveSpec,
        };
        let fallback_speed = cue.macros.as_ref().map(|m| m.speed);
        for snap in cue.moves.iter() {
            if !selection.move_ids.contains(&snap.id) {
                continue;
            }
            let already_running = {
                let movements = lock_or_recover(&sh.movements);
                let worker_alive = movements
                    .get(&snap.id)
                    .is_some_and(|m| m.runtime.is_running());
                let in_merge = lock_or_recover(&sh.merge_runtime).has_move(&snap.id);
                worker_alive && in_merge
            };
            if already_running {
                continue;
            }
            let ghost = lock_or_recover(&sh.movements).remove(&snap.id);
            if let Some(mv) = ghost {
                mv.runtime.stop();
            }
            let spec = MoveSpec {
                id: snap.id.clone(),
                name: snap.name.clone(),
                graph_json: snap.graph_json.clone(),
                osc_ids: snap.osc_ids.clone(),
                track_indices: snap.track_indices.clone(),
                is_preview: snap.is_preview,
                origin: snap.origin,
                duration: snap.duration,
                loop_mode: parse_loop_mode(&snap.loop_mode),
                direction: parse_direction(&snap.direction),
                fade: Some((snap.fade_in, snap.fade_out)),
                speed: snap.macros.as_ref().map(|m| m.speed).or(fallback_speed),
                spatial_macros: snap.macros.as_ref().map(|m| {
                    crate::commands::merge_commands::SpatialMacroInit {
                        scale: m.scale,
                        shift: (m.shift_x, m.shift_y, m.shift_z),
                        rotation: (m.yaw, m.pitch, m.roll),
                    }
                }),
                animation_state: snap.animation_state.clone(),
                signal_graph: snap.signal_graph.clone(),
                end_mode: snap.end_mode.unwrap_or_default(),
                anchor_mode: snap.anchor_mode.unwrap_or_default(),
                anchor_target: snap.anchor_target,
                anchor_pose: snap.anchor_pose.clone(),
                clear_manual_positions: false,
            };
            if spawn_move_for_recall(spec, &sh).is_ok() && cue.fade_duration > 0.0 {
                lock_or_recover(&sh.merge_runtime).start_fade_in(&snap.id, cue.fade_duration);
            }
        }
    }

    Ok(())
}
