//! Commandes CLI : gestion des moves (activate, list, stop, macros, strategy, speed)

use crate::cli_state;
use crate::graph_presets;
use stagespace_engines::{AnchorMode, LoopMode, MergeStrategy, PlayDirection};
use stagespace_tauri::commands::merge_commands::{remove_move_now, spawn_move, MoveSpec};
use std::str::FromStr;

use super::helpers::{osc_ids_to_indices, parse_args, parse_track_list};

pub fn cmd_activate_move(args: &[&str]) -> Result<String, String> {
    if args.is_empty() {
        return Err("Usage: activate-move <template> [--tracks 1,2,3] [--duration 4] [--preview] [--name name] [--anchor origin|current|follow|pose] [--target track_id]".to_string());
    }

    let template = args[0];
    let opts = parse_args(&args[1..]);

    let state = cli_state::state();
    let all_osc_ids = state.get_osc_ids();
    let n_objects = state.track_count();

    let track_str = opts.get("tracks").map(|s| s.as_str()).unwrap_or("all");
    let osc_ids = parse_track_list(track_str, &all_osc_ids)?;
    if osc_ids.is_empty() {
        return Err("No tracks selected. Use --tracks 1,2,3 or --tracks all".to_string());
    }

    let track_indices = osc_ids_to_indices(&osc_ids, &all_osc_ids);
    // Ids demandés hors de la liste OSC courante : sans cette erreur le move
    // s'activerait avec moins de tracks — voire zéro — en silence.
    if track_indices.len() != osc_ids.len() {
        let known: std::collections::HashSet<u32> = all_osc_ids.iter().copied().collect();
        let missing: Vec<u32> = osc_ids
            .iter()
            .copied()
            .filter(|id| !known.contains(id))
            .collect();
        return Err(format!(
            "Tracks {missing:?} hors de la liste OSC courante {all_osc_ids:?} — move refusé (aucune track muette)"
        ));
    }
    let duration: f64 = opts
        .get("duration")
        .and_then(|s| s.parse().ok())
        .unwrap_or(4.0);
    let is_preview = opts.contains_key("preview");
    let name = opts
        .get("name")
        .cloned()
        .unwrap_or_else(|| template.to_string());

    // Générer le graphe
    let graph_json = graph_presets::build_template_graph(template, n_objects, duration)?;
    let move_id = state.next_move_id(&name);

    // Origin = isobarycentre des tracks ciblées (appliquée par le worker via
    // MoveSpec.origin → move_transform).
    let origin = state.compute_centroid(&track_indices);

    // Anchor — même boundary que le frontend : l'opérateur nomme un
    // track_id, le wire attend l'obj_index dans all_osc_ids.
    let anchor_mode = match opts.get("anchor").map(|s| s.as_str()) {
        None => AnchorMode::default(),
        Some("origin") => AnchorMode::Origin,
        Some("current") => AnchorMode::Current,
        Some("follow") => AnchorMode::Follow,
        Some("pose") => AnchorMode::Pose,
        Some(other) => {
            return Err(format!(
                "anchor inconnu '{other}' — origin|current|follow|pose"
            ))
        }
    };
    let anchor_target = match opts.get("target") {
        None => None,
        Some(t) => {
            let track: u32 = t
                .parse()
                .map_err(|_| format!("target '{t}' invalide — un track_id"))?;
            match all_osc_ids.iter().position(|&id| id == track) {
                Some(idx) => Some(idx as u32),
                None => {
                    return Err(format!(
                        "target track {track} hors de la liste OSC {all_osc_ids:?} — follow refusé (cible introuvable)"
                    ))
                }
            }
        }
    };

    // La liste globale du merge = TOUTES les tracks connues (pas le
    // sous-ensemble du move) — sinon track_indices (index dans all_osc_ids)
    // pointerait hors bornes ou sur les mauvaises tracks. Set AVANT le spawn :
    // register_move cale les indices sur cette liste.
    state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .set_osc_ids(all_osc_ids.clone());

    // Spawn via le MoveService partagé — même chemin que l'app Tauri :
    // réservation d'id, compile hors lock, worker PositionBuffer,
    // registration merge + démarrage, cleanup complet si une étape échoue.
    let spec = MoveSpec {
        id: move_id.clone(),
        name: name.clone(),
        graph_json,
        osc_ids,
        track_indices,
        is_preview,
        origin: Some(origin),
        duration,
        loop_mode: LoopMode::Loop,
        direction: PlayDirection::Forward,
        fade: None,
        speed: None,
        spatial_macros: None,
        animation_state: None,
        signal_graph: None,
        end_mode: stagespace_engines::EndMode::default(),
        anchor_mode,
        anchor_target,
        anchor_pose: None,
        clear_manual_positions: false,
    };
    spawn_move(spec, &state.shared).map_err(|e| e.to_string())?;

    let mode = if is_preview { "preview" } else { "live" };
    Ok(format!("Move '{name}' activated (id={move_id}, tracks={track_str}, mode={mode}, duration={duration}s)"))
}

/// Active un graphe depuis un fichier JSON (format éditeur `GraphJson`) —
/// même pipeline que l'app : parse → validation → compile → worker → merge.
/// Usage: activate-graph <file.json> [--tracks 1,2,3] [--duration 4] [--name name] [--preview]
pub fn cmd_activate_graph(args: &[&str]) -> Result<String, String> {
    if args.is_empty() {
        return Err("Usage: activate-graph <file.json> [--tracks 1,2,3] [--duration 4] [--name name] [--preview]".to_string());
    }
    let path = args[0];
    let opts = parse_args(&args[1..]);

    let text = std::fs::read_to_string(path).map_err(|e| format!("Cannot read {path}: {e}"))?;
    let graph_json: stagespace_engines::GraphJson =
        serde_json::from_str(&text).map_err(|e| format!("Invalid graph JSON in {path}: {e}"))?;

    let state = cli_state::state();
    let all_osc_ids = state.get_osc_ids();

    let track_str = opts.get("tracks").map(|s| s.as_str()).unwrap_or("all");
    let osc_ids = parse_track_list(track_str, &all_osc_ids)?;
    if osc_ids.is_empty() {
        return Err("No tracks selected. Use --tracks 1,2,3 or --tracks all".to_string());
    }

    let track_indices = osc_ids_to_indices(&osc_ids, &all_osc_ids);
    // Ids demandés hors de la liste OSC courante : sans cette erreur le move
    // s'activerait avec moins de tracks — voire zéro — en silence.
    if track_indices.len() != osc_ids.len() {
        let known: std::collections::HashSet<u32> = all_osc_ids.iter().copied().collect();
        let missing: Vec<u32> = osc_ids
            .iter()
            .copied()
            .filter(|id| !known.contains(id))
            .collect();
        return Err(format!(
            "Tracks {missing:?} hors de la liste OSC courante {all_osc_ids:?} — move refusé (aucune track muette)"
        ));
    }
    let duration: f64 = opts
        .get("duration")
        .and_then(|s| s.parse().ok())
        .unwrap_or(4.0);
    let is_preview = opts.contains_key("preview");
    let name = opts.get("name").cloned().unwrap_or_else(|| {
        std::path::Path::new(path)
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "graph".to_string())
    });

    // --signal <file.json> : graphe de modulation attaché au move
    // (SignalOut → macros / param:<node>:<key>).
    let signal_graph = match opts.get("signal") {
        Some(p) => {
            let text = std::fs::read_to_string(p)
                .map_err(|e| format!("Cannot read signal graph {p}: {e}"))?;
            Some(
                serde_json::from_str::<stagespace_engines::GraphJson>(&text)
                    .map_err(|e| format!("Invalid signal graph JSON in {p}: {e}"))?,
            )
        }
        None => None,
    };

    let move_id = state.next_move_id(&name);
    let origin = state.compute_centroid(&track_indices);

    state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .set_osc_ids(all_osc_ids.clone());

    let spec = MoveSpec {
        id: move_id.clone(),
        name: name.clone(),
        graph_json,
        osc_ids,
        track_indices,
        is_preview,
        origin: Some(origin),
        duration,
        loop_mode: LoopMode::Loop,
        direction: PlayDirection::Forward,
        fade: None,
        speed: None,
        spatial_macros: None,
        animation_state: None,
        signal_graph,
        end_mode: stagespace_engines::EndMode::default(),
        anchor_mode: stagespace_engines::AnchorMode::default(),
        anchor_target: None,
        anchor_pose: None,
        clear_manual_positions: false,
    };
    spawn_move(spec, &state.shared).map_err(|e| e.to_string())?;

    let mode = if is_preview { "preview" } else { "live" };
    Ok(format!("Move '{name}' activated from {path} (id={move_id}, tracks={track_str}, mode={mode}, duration={duration}s)"))
}

/// Push le graphe global (post-processing) depuis un fichier JSON —
/// même pipeline que `update_global_graph` : parse → extract effects →
/// compile post-process → swap sur le merge runtime.
/// Usage: global-graph <file.json>
pub fn cmd_global_graph(args: &[&str]) -> Result<String, String> {
    if args.is_empty() {
        return Err("Usage: global-graph <file.json>".to_string());
    }
    let path = args[0];
    let text = std::fs::read_to_string(path).map_err(|e| format!("Cannot read {path}: {e}"))?;
    let graph_json: stagespace_engines::GraphJson = serde_json::from_str(&text)
        .map_err(|e| format!("Invalid global graph JSON in {path}: {e}"))?;
    graph_json
        .check_version()
        .map_err(|e| format!("Unsupported schema version: {e}"))?;

    let state = cli_state::state();
    let audio_state = {
        let merge_rt = state
            .shared
            .merge_runtime
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        merge_rt
            .audio_state_arc()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    };

    let graph = stagespace_tauri::graph::parser::build_graph_from_json(&graph_json, &audio_state)
        .map_err(|e| format!("Failed to parse global graph: {e}"))?;

    let effects = stagespace_engines::extract_graph_effects(&graph)
        .map_err(|e| format!("Failed to extract graph effects: {e:?}"))?;

    let macros = state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .macros();

    let compile_params = stagespace_engines::PostProcessCompileParams { graph, macros };
    let post_process_fn = stagespace_engines::compile_post_process(compile_params)
        .map_err(|e| format!("Failed to compile global graph: {e:?}"))?;

    let merge_rt = state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    merge_rt.swap_post_process_fn(post_process_fn);
    merge_rt.set_move_ref(effects.move_ref);
    if let Some(strategy) = effects.strategy {
        merge_rt.set_merge_strategy(strategy);
    }
    Ok(format!("Global graph loaded from {path}"))
}

pub fn cmd_list_moves(_args: &[&str]) -> Result<String, String> {
    let state = cli_state::state();
    let movements = state
        .shared
        .movements
        .lock()
        .unwrap_or_else(|e| e.into_inner());

    if movements.is_empty() {
        return Ok("No active moves".to_string());
    }

    let mut out = format!(
        "{:<20} {:<15} {:<10} {:<8} {:<15}\n",
        "ID", "Name", "Mode", "Tracks", "Track IDs"
    );
    out.push_str(&"─".repeat(70));
    out.push('\n');
    for m in movements.values() {
        let mode = if m.is_preview { "preview" } else { "live" };
        let track_ids: Vec<String> = m.osc_ids.iter().map(|id| id.to_string()).collect();
        out.push_str(&format!(
            "{:<20} {:<15} {:<10} {:<8} {}\n",
            m.id,
            m.name,
            mode,
            m.osc_ids.len(),
            track_ids.join(",")
        ));
    }
    Ok(out)
}

pub fn cmd_set_macros(args: &[&str]) -> Result<String, String> {
    let opts = parse_args(args);
    let state = cli_state::state();
    let merge_rt = state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let macros = merge_rt.macros();

    let mut changes = Vec::new();

    if let Some(v) = opts.get("scale").and_then(|s| s.parse::<f64>().ok()) {
        macros.set_scale(v);
        changes.push(format!("scale={v}"));
    }
    let current_shift = macros.get_shift();
    let new_sx = opts
        .get("shift-x")
        .and_then(|s| s.parse().ok())
        .unwrap_or(current_shift.x);
    let new_sy = opts
        .get("shift-y")
        .and_then(|s| s.parse().ok())
        .unwrap_or(current_shift.y);
    let new_sz = opts
        .get("shift-z")
        .and_then(|s| s.parse().ok())
        .unwrap_or(current_shift.z);
    if new_sx != current_shift.x || new_sy != current_shift.y || new_sz != current_shift.z {
        macros.set_shift(new_sx, new_sy, new_sz);
        changes.push(format!("shift=({new_sx}, {new_sy}, {new_sz})"));
    }
    let (cy, cp, cr) = macros.get_rotation();
    let new_yaw = opts.get("yaw").and_then(|s| s.parse().ok()).unwrap_or(cy);
    let new_pitch = opts.get("pitch").and_then(|s| s.parse().ok()).unwrap_or(cp);
    let new_roll = opts.get("roll").and_then(|s| s.parse().ok()).unwrap_or(cr);
    if new_yaw != cy || new_pitch != cp || new_roll != cr {
        macros.set_rotation(new_yaw, new_pitch, new_roll);
        changes.push(format!(
            "rotation=(yaw={new_yaw}, pitch={new_pitch}, roll={new_roll})"
        ));
    }
    if let Some(v) = opts.get("radius-scale").and_then(|s| s.parse::<f64>().ok()) {
        macros.set_radius_scale(v);
        changes.push(format!("radius_scale={v}"));
    }
    if let Some(v) = opts
        .get("height-offset")
        .and_then(|s| s.parse::<f64>().ok())
    {
        macros.set_height_offset(v);
        changes.push(format!("height_offset={v}"));
    }

    if changes.is_empty() {
        let s = macros.get_shift();
        Ok(format!(
            "Current macros: scale={}, shift=({}, {}, {}), rotation=(yaw={}, pitch={}, roll={})",
            macros.get_scale(),
            s.x,
            s.y,
            s.z,
            cy,
            cp,
            cr
        ))
    } else {
        Ok(format!("Macros updated: {}", changes.join(", ")))
    }
}

pub fn cmd_set_merge_strategy(args: &[&str]) -> Result<String, String> {
    if args.is_empty() {
        return Err("Usage: set-merge-strategy <override|crossfade|blend|priority>".to_string());
    }
    let strategy = args[0];
    let strat = match strategy {
        "override" => MergeStrategy::Override,
        "crossfade" => MergeStrategy::Crossfade,
        "blend" => MergeStrategy::Blend,
        "priority" => MergeStrategy::Priority,
        _ => {
            return Err(format!(
                "Unknown strategy: '{strategy}'. Available: override, crossfade, blend, priority"
            ))
        }
    };
    let state = cli_state::state();
    state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .set_merge_strategy(strat);
    Ok(format!("Merge strategy set to '{strategy}'"))
}

pub fn cmd_set_move_speed(args: &[&str]) -> Result<String, String> {
    if args.len() < 2 {
        return Err("Usage: set-move-speed <move-id> <speed>".to_string());
    }
    let move_id = args[0];
    let speed: f64 = args[1]
        .parse()
        .map_err(|_| format!("Invalid speed value: {}", args[1]))?;

    let state = cli_state::state();
    let movements = state
        .shared
        .movements
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let movement = movements
        .get(move_id)
        .or_else(|| {
            let lower = move_id.to_lowercase();
            movements
                .iter()
                .find(|(k, _)| k.to_lowercase() == lower)
                .map(|(_, v)| v)
        })
        .ok_or_else(|| format!("Move '{move_id}' not found"))?;
    movement.runtime.macros().set_speed(speed);
    Ok(format!("Move '{move_id}' speed set to {speed}"))
}

pub fn cmd_stop_move(args: &[&str]) -> Result<String, String> {
    if args.is_empty() {
        return Err("Usage: stop-move <move-id>".to_string());
    }
    let move_id = args[0];
    let state = cli_state::state();

    // Trouver l'ID réel (case-insensitive)
    let real_id = {
        let movements = state
            .shared
            .movements
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if movements.contains_key(move_id) {
            move_id.to_string()
        } else {
            let lower = move_id.to_lowercase();
            movements
                .keys()
                .find(|k| k.to_lowercase() == lower)
                .cloned()
                .ok_or_else(|| format!("Move '{move_id}' not found"))?
        }
    };

    // Retirer via le MoveService partagé : unregister merge + remove +
    // runtime.stop() (join du worker — avant, le thread restait détaché
    // et continuait à écrire dans un buffer orphelin).
    if remove_move_now(&real_id, &state.shared) {
        Ok(format!("Move '{real_id}' stopped"))
    } else {
        Err(format!("Move '{move_id}' not found"))
    }
}

pub fn cmd_stop_all(_args: &[&str]) -> Result<String, String> {
    let state = cli_state::state();
    let ids: Vec<String> = state
        .shared
        .movements
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .keys()
        .cloned()
        .collect();

    if ids.is_empty() {
        return Ok("No active moves to stop".to_string());
    }

    // MoveService partagé : unregister + remove + stop du worker par move.
    for id in &ids {
        remove_move_now(id, &state.shared);
    }

    Ok(format!("Stopped {} move(s): {}", ids.len(), ids.join(", ")))
}

/// Définit un canal spatial étendu pour un objet
/// Usage: set-channel <object_index> <channel> <value>
pub fn cmd_set_channel(args: &[&str]) -> Result<String, String> {
    if args.len() < 3 {
        return Err(
            "Usage: set-channel <object_index> <gain|spread|distance|presence|yaw|aperture|lfe> <value>"
                .to_string(),
        );
    }
    let obj: usize = args[0]
        .parse()
        .map_err(|_| format!("Invalid object index: {}", args[0]))?;
    let channel = stagespace_engines::osc_sender::SpatialChannel::from_str(args[1])?;
    let value: f64 = args[2]
        .parse()
        .map_err(|_| format!("Invalid value: {}", args[2]))?;

    let state = cli_state::state();
    let merge_rt = state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    merge_rt.set_object_channel(obj, channel, value);
    Ok(format!(
        "Channel '{}' set to {} for object {}",
        args[1], value, obj
    ))
}

/// Efface un canal spatial pour un objet
/// Usage: clear-channel <object_index> [channel]  (sans channel = tous)
pub fn cmd_clear_channel(args: &[&str]) -> Result<String, String> {
    if args.is_empty() {
        return Err("Usage: clear-channel <object_index|all> [channel]".to_string());
    }

    let state = cli_state::state();
    let merge_rt = state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner());

    if args[0] == "all" {
        merge_rt.clear_all_object_channels();
        return Ok("All spatial channels cleared".to_string());
    }

    let obj: usize = args[0]
        .parse()
        .map_err(|_| format!("Invalid object index: {}", args[0]))?;
    let channel = if args.len() > 1 {
        Some(stagespace_engines::osc_sender::SpatialChannel::from_str(
            args[1],
        )?)
    } else {
        None
    };
    merge_rt.clear_object_channel(obj, channel);
    Ok(format!("Channel(s) cleared for object {obj}"))
}

/// Ajoute une règle de modulation cinématique (source → canal spatial)
/// Usage: mod-add <speed|accel|jerk|angvel> <channel> <scale> [offset] [min] [max] [obj] [listener x,y,z]
pub fn cmd_mod_add(args: &[&str]) -> Result<String, String> {
    if args.len() < 3 {
        return Err(
            "Usage: mod-add <speed|accel|jerk|angvel> <channel> <scale> [offset] [min] [max] [obj] [listener x,y,z]"
                .to_string(),
        );
    }
    let source = stagespace_engines::kinematics::KinematicSource::from_str(args[0])?;
    let channel = stagespace_engines::osc_sender::SpatialChannel::from_str(args[1])?;
    let scale: f64 = args[2]
        .parse()
        .map_err(|_| format!("Invalid scale: {}", args[2]))?;

    // '-' = valeur par défaut pour un argument optionnel positionnel
    let parse_opt = |i: usize| -> Result<Option<f64>, String> {
        match args.get(i) {
            Some(&"-") | None => Ok(None),
            Some(s) => s
                .parse::<f64>()
                .map(Some)
                .map_err(|_| format!("Invalid number: {s}")),
        }
    };
    let offset = parse_opt(3)?.unwrap_or(0.0);
    let min = parse_opt(4)?.unwrap_or(f64::NEG_INFINITY);
    let max = parse_opt(5)?.unwrap_or(f64::INFINITY);
    let object = match args.get(6) {
        Some(&"-") | None => None,
        Some(s) => Some(
            s.parse::<usize>()
                .map_err(|_| format!("Invalid object index: {s}"))?,
        ),
    };

    // args[7] = listener "x,y,z" — position du point d'écoute pour `angvel`
    let listener = match args.get(7) {
        Some(&"-") | None => None,
        Some(s) => {
            let parts: Vec<f64> = s.split(',').filter_map(|t| t.trim().parse().ok()).collect();
            if parts.len() != 3 {
                return Err(format!("Invalid listener (expected 'x,y,z'): {s}"));
            }
            Some([parts[0], parts[1], parts[2]])
        }
    };

    let mut rule = stagespace_engines::kinematics::ChannelModulation::new(source, channel, scale);
    rule.offset = offset;
    rule.min = min;
    rule.max = max;
    rule.object = object;
    if let Some(l) = listener {
        rule.listener = l;
    }

    let state = cli_state::state();
    let merge_rt = state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let idx = merge_rt.add_modulation(rule)?;
    Ok(format!(
        "Modulation #{} added: {} → {} (scale {}, offset {}, range [{}..{}]{})",
        idx,
        args[0],
        args[1],
        scale,
        offset,
        min,
        max,
        object
            .map(|o| format!(", obj {o}"))
            .unwrap_or_else(|| ", all objects".to_string())
    ))
}

/// Liste les règles de modulation actives
/// Usage: mod-list
pub fn cmd_mod_list(_args: &[&str]) -> Result<String, String> {
    let state = cli_state::state();
    let merge_rt = state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let rules = merge_rt.modulations();
    if rules.is_empty() {
        return Ok("No modulations".to_string());
    }
    let mut out = String::from("Modulations:\n");
    for (i, r) in rules.iter().enumerate() {
        out.push_str(&format!(
            "  #{} {:?} → {:?} scale={} offset={} range=[{}..{}] obj={:?}\n",
            i, r.source, r.channel, r.scale, r.offset, r.min, r.max, r.object
        ));
    }
    Ok(out)
}

/// Supprime une ou toutes les règles de modulation
/// Usage: mod-clear <index|all>
pub fn cmd_mod_clear(args: &[&str]) -> Result<String, String> {
    if args.is_empty() {
        return Err("Usage: mod-clear <index|all>".to_string());
    }
    let state = cli_state::state();
    let merge_rt = state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    if args[0] == "all" {
        merge_rt.clear_modulations();
        return Ok("All modulations cleared".to_string());
    }
    let idx: usize = args[0]
        .parse()
        .map_err(|_| format!("Invalid index: {}", args[0]))?;
    if merge_rt.remove_modulation(idx) {
        Ok(format!("Modulation #{idx} removed"))
    } else {
        Err(format!("No modulation at index {idx}"))
    }
}

/// Définit le lissage cinématique
/// Usage: kin-smoothing <0.0-0.99>
pub fn cmd_kin_smoothing(args: &[&str]) -> Result<String, String> {
    if args.is_empty() {
        return Err("Usage: kin-smoothing <0.0-0.99>".to_string());
    }
    let value: f64 = args[0]
        .parse()
        .map_err(|_| format!("Invalid value: {}", args[0]))?;
    let state = cli_state::state();
    let merge_rt = state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    merge_rt.set_kinematic_smoothing(value);
    Ok(format!("Kinematic smoothing set to {value}"))
}

// ─── Zones (P4) ─────────────────────────────────────────────────────────────

/// Parse "gain=0.5,spread=1" → SpatialChannels
fn parse_zone_channels(s: &str) -> Result<stagespace_engines::SpatialChannels, String> {
    let mut channels = stagespace_engines::SpatialChannels::default();
    for pair in s.split(',') {
        let (name, val) = pair
            .split_once('=')
            .ok_or_else(|| format!("Invalid channel spec '{pair}' (expected ch=value)"))?;
        let ch = stagespace_engines::SpatialChannel::from_str(name.trim())?;
        let v: f64 = val
            .trim()
            .parse()
            .map_err(|_| format!("Invalid channel value: {val}"))?;
        channels.set(ch, v);
    }
    Ok(channels)
}

/// Usage:
///   zone-add sphere <cx> <cy> <cz> <radius> --channels gain=0.5,spread=1 [--falloff 0.5] [--objs 0,2]
///   zone-add box <minx> <miny> <minz> <maxx> <maxy> <maxz> --channels gain=0 [--falloff 0.5]
pub fn cmd_zone_add(args: &[&str]) -> Result<String, String> {
    let positional: Vec<&&str> = args.iter().filter(|a| !a.starts_with("--")).collect();
    if positional.len() < 5 {
        return Err(
            "Usage: zone-add <sphere cx cy cz r | box minx miny minz maxx maxy maxz> --channels ch=v,... [--falloff f] [--objs i,j]"
                .to_string(),
        );
    }
    let num = |i: usize| -> Result<f64, String> {
        positional
            .get(i)
            .ok_or_else(|| format!("Missing positional arg #{i}"))?
            .parse::<f64>()
            .map_err(|_| format!("Invalid number: {}", positional[i]))
    };
    let shape = match *positional[0] {
        "sphere" => stagespace_engines::ZoneShape::Sphere {
            center: [num(1)?, num(2)?, num(3)?],
            radius: num(4)?,
        },
        "box" => stagespace_engines::ZoneShape::Box {
            min: [num(1)?, num(2)?, num(3)?],
            max: [num(4)?, num(5)?, num(6)?],
        },
        s => return Err(format!("Unknown zone shape '{s}' (sphere|box)")),
    };

    let opts = parse_args(args);
    let channels = match opts.get("channels") {
        Some(spec) => parse_zone_channels(spec)?,
        None => return Err("Missing --channels ch=value,...".to_string()),
    };
    if channels.is_empty() {
        return Err("Zone requires at least one channel".to_string());
    }
    let falloff = opts
        .get("falloff")
        .map(|s| s.parse::<f64>())
        .transpose()
        .map_err(|_| "Invalid --falloff".to_string())?
        .unwrap_or(0.0)
        .max(0.0);
    let objects = opts
        .get("objs")
        .map(|s| {
            s.split(',')
                .map(|p| p.trim().parse::<usize>())
                .collect::<Result<Vec<_>, _>>()
                .map_err(|_| format!("Invalid --objs: {s}").to_string())
        })
        .transpose()?;

    let zone = stagespace_engines::Zone {
        id: stagespace_engines::zones::gen_zone_id(),
        name: String::new(),
        shape,
        falloff,
        channels,
        objects,
        enabled: !opts.contains_key("disabled"),
        effect: None,
        held: false,
    };
    let state = cli_state::state();
    let merge_rt = state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let idx = merge_rt.add_zone(zone)?;
    Ok(format!("Zone #{idx} added"))
}

/// Usage: zone-list
pub fn cmd_zone_list(_args: &[&str]) -> Result<String, String> {
    let state = cli_state::state();
    let merge_rt = state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let zones = merge_rt.zones();
    if zones.is_empty() {
        return Ok("No zones".to_string());
    }
    let mut out = format!("Zones ({}):\n", zones.len());
    for (i, z) in zones.iter().enumerate() {
        let shape = match &z.shape {
            stagespace_engines::ZoneShape::Sphere { center, radius } => {
                format!("sphere c={center:?} r={radius}")
            }
            stagespace_engines::ZoneShape::Box { min, max } => {
                format!("box {min:?}→{max:?}")
            }
        };
        let chs: Vec<String> = z
            .channels
            .iter()
            .map(|(ch, v)| format!("{ch:?}={v}"))
            .collect();
        let objs = z
            .objects
            .as_ref()
            .map(|o| format!(" objs={o:?}"))
            .unwrap_or_default();
        let state = if z.enabled { "" } else { " [disabled]" };
        out.push_str(&format!(
            "  #{i} {shape} falloff={} ch=[{}]{objs}{state}\n",
            z.falloff,
            chs.join(",")
        ));
    }
    Ok(out)
}

/// Usage: zone-clear <index|all>
pub fn cmd_zone_clear(args: &[&str]) -> Result<String, String> {
    if args.is_empty() {
        return Err("Usage: zone-clear <index|all>".to_string());
    }
    let state = cli_state::state();
    let merge_rt = state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    if args[0] == "all" {
        merge_rt.clear_zones();
        return Ok("All zones cleared".to_string());
    }
    let idx: usize = args[0]
        .parse()
        .map_err(|_| format!("Invalid index: {}", args[0]))?;
    if merge_rt.remove_zone(idx) {
        Ok(format!("Zone #{idx} removed"))
    } else {
        Err(format!("No zone at index {idx}"))
    }
}

/// Usage: diagnose <file.json> [--context sub|global|signal] [--move <file.json>]
/// Diagnostics live du graphe — mêmes règles que le backend/éditeur.
pub fn cmd_diagnose(args: &[&str]) -> Result<String, String> {
    if args.is_empty() {
        return Err(
            "Usage: diagnose <file.json> [--context sub|global|signal] [--move <file.json>]"
                .to_string(),
        );
    }
    let path = args[0];
    let mut context = "sub".to_string();
    let mut move_path: Option<&str> = None;
    let mut i = 1;
    while i < args.len() {
        match args[i] {
            "--context" => {
                context = args.get(i + 1).copied().unwrap_or("sub").to_string();
                i += 2;
            }
            "--move" => {
                move_path = args.get(i + 1).copied();
                i += 2;
            }
            other => return Err(format!("Unknown flag '{other}'")),
        }
    }
    let read_graph = |p: &str| -> Result<stagespace_engines::GraphJson, String> {
        let text = std::fs::read_to_string(p).map_err(|e| format!("Cannot read {p}: {e}"))?;
        let g: stagespace_engines::GraphJson =
            serde_json::from_str(&text).map_err(|e| format!("Invalid graph JSON in {p}: {e}"))?;
        g.check_version()
            .map_err(|e| format!("Unsupported schema version in {p}: {e}"))?;
        Ok(g)
    };
    let graph_json = read_graph(path)?;
    let move_json = move_path.map(read_graph).transpose()?;

    let ctx = match context.as_str() {
        "sub" => stagespace_engines::GraphContext::SubGraph,
        "global" => stagespace_engines::GraphContext::Global,
        "signal" => stagespace_engines::GraphContext::Signal,
        other => return Err(format!("Unknown context '{other}' (sub|global|signal)")),
    };

    let state = cli_state::state();
    let audio_state = {
        let merge_rt = state
            .shared
            .merge_runtime
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        merge_rt
            .audio_state_arc()
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    };
    let graph = stagespace_tauri::graph::parser::build_graph_from_json(&graph_json, &audio_state)
        .map_err(|e| format!("Failed to parse graph: {e}"))?;
    let move_graph = match move_json {
        Some(mg) => Some(
            stagespace_tauri::graph::parser::build_graph_from_json(&mg, &audio_state)
                .map_err(|e| format!("Failed to parse move graph: {e}"))?,
        ),
        None => None,
    };

    let issues = stagespace_engines::diagnose(&graph, ctx, move_graph.as_ref());
    if issues.is_empty() {
        return Ok(format!("{path}: no issues"));
    }
    let mut out = format!("{path}: {} issue(s)\n", issues.len());
    for i in &issues {
        let sev = match i.severity {
            stagespace_engines::IssueSeverity::Error => "ERROR",
            stagespace_engines::IssueSeverity::Warning => "WARN ",
        };
        let nodes = if i.node_ids.is_empty() {
            String::new()
        } else {
            format!(" [{}]", i.node_ids.join(", "))
        };
        out.push_str(&format!("  {sev} {}{nodes}\n", i.message));
    }
    Ok(out.trim_end().to_string())
}
