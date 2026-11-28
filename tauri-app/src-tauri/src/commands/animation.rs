use super::error::IpcError;
use super::state::lock_or_recover;
use crate::commands::merge_commands::{
    check_stateful_playback, resolve_track_indices, spawn_move, MoveSpec, SpatialMacroInit,
};
use crate::commands::state::Shared;
use crate::AppState;
use stagespace_engines::{
    Animation, AnimationLoopMode, AnimationState, Direction, LoopMode, PlayDirection,
};
use tauri::State;

// ═══════════════════════════════════════════════════════════════
// ANIMATION SYSTEM — le modèle vivant (game changer)
// ═══════════════════════════════════════════════════════════════

/// Lance une animation via `spawn_move` — le chemin unique de création de
/// worker. L'OSC sort exclusivement par le MergeRuntime (une seule stream,
/// métriques/fades/zones/global post-processing couverts).
///
/// `osc_address`/`osc_port`/`osc_profile` sont acceptés pour compat IPC mais
/// ignorés : la cible OSC appartient au MergeRuntime (config lock pendant le
/// playback).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn launch_animation(
    animation: Animation,
    osc_ids: Vec<u32>,
    origin: Option<[f64; 3]>,
    is_preview: bool,
    osc_address: String,
    osc_port: u16,
    osc_profile: String,
    state: State<'_, AppState>,
) -> Result<String, IpcError> {
    let _ = (osc_address, osc_port, osc_profile); // merge-owned OSC target
    let movement_id = format!("anim-{}", animation.id);

    // track_indices = position de chaque osc_id dans la liste globale du
    // merge (les ids absents y sont ajoutés).
    let track_indices = resolve_track_indices(&state.merge_runtime, &osc_ids);

    let loop_mode = match animation.loop_mode {
        AnimationLoopMode::Loop => LoopMode::Loop,
        AnimationLoopMode::OneShot => LoopMode::OneShot,
    };
    let direction = match animation.direction {
        Direction::Forward => PlayDirection::Forward,
        Direction::Backward => PlayDirection::Backward,
        Direction::PingPong => PlayDirection::PingPong,
    };

    let spec = MoveSpec {
        id: movement_id.clone(),
        name: animation.name.clone(),
        graph_json: animation.graph_json.clone(),
        osc_ids: osc_ids.clone(),
        track_indices,
        is_preview,
        origin,
        duration: animation.duration,
        loop_mode,
        direction,
        fade: Some((animation.fade_in, animation.fade_out)),
        speed: Some(animation.speed),
        spatial_macros: Some(SpatialMacroInit {
            scale: animation.scale,
            shift: (animation.offset_x, animation.offset_y, animation.offset_z),
            rotation: (animation.yaw, animation.pitch, animation.roll),
        }),
        animation_state: Some(AnimationState::from_animation(&animation, &osc_ids)),
        signal_graph: animation.signal_graph.clone(),
        end_mode: stagespace_engines::EndMode::default(),
        anchor_mode: stagespace_engines::AnchorMode::default(),
        anchor_target: None,
        anchor_pose: None,
        clear_manual_positions: false,
    };

    let sh = Shared::from_state(&state);
    tauri::async_runtime::spawn_blocking(move || spawn_move(spec, &sh))
        .await
        .map_err(|e| IpcError::internal(format!("Task join error: {e}")))??;

    Ok(movement_id)
}

/// Met à jour l'animation state d'un movement en cours (depth, phase_offset, audio mods)
#[tauri::command]
pub async fn update_animation_state(
    movement_id: String,
    animation: Animation,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    let sh = Shared::from_state(&state);
    update_animation_state_inner(&movement_id, animation, &sh)
}

/// Implémentation testable hors `tauri::State` — même invariant que la
/// commande IPC : un edit playback/transform recompile le worker sans
/// perdre la modulation active.
pub(crate) fn update_animation_state_inner(
    movement_id: &str,
    animation: Animation,
    sh: &Shared,
) -> Result<(), IpcError> {
    let mut movements = lock_or_recover(&sh.movements);
    let movement = movements
        .get_mut(movement_id)
        .ok_or_else(|| IpcError::not_found(format!("Movement {movement_id} not found")))?;
    let osc_ids = movement.osc_ids.clone();
    let anim_state = AnimationState::from_animation(&animation, &osc_ids);
    // Même règle qu'au spawn : direction non-forward ou phase offsets ≠0
    // produisent des evals à t décroissant → resim depuis t=0 à chaque frame
    // → stale-kill. Ce chemin est appelé throttlé (~30Hz) à chaque edit
    // Inspector, y compris le slider Spread — le guard doit vivre ici.
    let has_phase = anim_state
        .track_phase_offsets
        .iter()
        .any(|o| o.abs() > 1e-9);
    check_stateful_playback(
        &movement.graph_json,
        animation.direction == Direction::Forward,
        has_phase,
    )?;
    movement.runtime.set_animation_state(anim_state);
    // Durée hot-swappable — et sync du snapshot Movement, sinon un cue
    // store/recall ramène la durée/loop/direction d'avant l'edit.
    movement.runtime.set_duration(animation.duration);
    movement.duration = animation.duration;
    movement.loop_mode = match animation.loop_mode {
        AnimationLoopMode::Loop => "loop".to_string(),
        AnimationLoopMode::OneShot => "oneshot".to_string(),
    };
    movement.direction = match animation.direction {
        Direction::Forward => "forward".to_string(),
        Direction::Backward => "backward".to_string(),
        Direction::PingPong => "ping_pong".to_string(),
    };
    // Mettre à jour les macros aussi
    movement.runtime.macros().set_speed(animation.speed);
    movement.runtime.macros().set_scale(animation.scale);
    movement
        .runtime
        .macros()
        .set_shift(animation.offset_x, animation.offset_y, animation.offset_z);
    movement
        .runtime
        .macros()
        .set_rotation(animation.yaw, animation.pitch, animation.roll);
    // Mettre à jour loop_mode et direction en live
    let loop_mode_val = match animation.loop_mode {
        AnimationLoopMode::Loop => LoopMode::Loop,
        AnimationLoopMode::OneShot => LoopMode::OneShot,
    };
    movement.runtime.set_loop_mode(loop_mode_val);
    let dir_val = match animation.direction {
        Direction::Forward => PlayDirection::Forward,
        Direction::Backward => PlayDirection::Backward,
        Direction::PingPong => PlayDirection::PingPong,
    };
    movement.runtime.set_direction(dir_val);
    movement
        .runtime
        .set_fade(animation.fade_in, animation.fade_out);

    // Signal graph per-move : recompile + swap atomique avec le graphe du
    // move — les cibles `param:` se lient à la table de slots partagée.
    // IMPORTANT : la modulation live n'est PAS portée par cette commande.
    // `animation.signal_graph` est une projection de document souvent absente
    // côté frontend ; la traiter comme un clear effaçait la modulation à
    // chaque edit playback/transform (speed, scale, yaw…), obligeant à un
    // repush manuel. La vérité live est le snapshot du Movement, écrit au
    // spawn et par `update_signal_graph` ; un clear explicite passe par ce
    // chemin dédié avec un graphe vide.
    let signal_graph_json = movement.signal_graph.clone();
    let move_graph_json = movement.graph_json.clone();
    let held_positions = movement.runtime.held_positions();
    let audio_state = lock_or_recover(&sh.audio_state);
    let move_graph = crate::graph::parser::build_graph_from_json(&move_graph_json, &audio_state)
        .map_err(|e| IpcError::validation(format!("Move graph parse: {e}")))?;
    let slots = stagespace_engines::param_slots::ParamSlots::build(&move_graph);
    let sig_fn = match &signal_graph_json {
        Some(sig_json) => {
            let sig_graph = crate::graph::parser::build_graph_from_json(sig_json, &audio_state)
                .map_err(|e| IpcError::validation(format!("Signal graph parse: {e}")))?;
            stagespace_engines::compile_move_signal_graph(&sig_graph, &move_graph, &slots)
                .map_err(|e| IpcError::validation(format!("Signal graph compile: {e:?}")))?
        }
        None => stagespace_engines::empty_signal_fn(),
    };
    drop(audio_state);
    let pose_ctx = Some((
        movement.osc_ids.as_slice(),
        movement.track_indices.as_slice(),
    ));
    let compiled = crate::graph::compilation::compile_graph_live(
        &move_graph,
        sh,
        Some(slots.clone()),
        Some(held_positions.clone()),
        pose_ctx,
        Some(movement.runtime.engine_states()),
        Some(movement.runtime.external_positions()),
    )
    .map_err(IpcError::validation)?;
    // engine_states = None : le sampler ne partage jamais le cache des
    // engines live (avancerait leur sim_t).
    let sample_fn = crate::graph::compilation::compile_graph_live(
        &move_graph,
        sh,
        Some(slots.clone()),
        Some(held_positions),
        pose_ctx,
        None,
        Some(movement.runtime.external_positions()),
    )
    .map_err(IpcError::validation)?;
    movement
        .runtime
        .swap_compiled(compiled, sample_fn, sig_fn, slots);
    // Snapshot Movement inchangé : `update_signal_graph` est le seul writer
    // live de la modulation. Le recompile ci-dessus ne fait que re-lier la
    // modulation existante aux ParamSlots fraîchement construits.
    Ok(())
}
