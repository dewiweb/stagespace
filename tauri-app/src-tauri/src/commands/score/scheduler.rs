//! Thread horloge du séquenceur — `spawn_score_thread` orchestre la
//! lecture : file d'événements (`build_events`), tir des clips
//! (`fire_clip`) via les mêmes primitives que les modes opérateur,
//! évaluation des courbes au tick, miroir `tl.active` publié pour le
//! hot-swap et les kills (`kill_score_moves`), hard-wrap du loop.
use super::curves::{
    end_of, eval_curves, resolve_param_targets, sample_curve_ended, AbsCurves, CurveTarget,
};
use super::types::{
    cursor_pos_ms, timeline_has_content, timeline_state, ActiveMove, OscAutoLane, OscCurveType,
    ScoreClip, ScoreClipPayload, ScoreKeyframe, ScoreTimeline, SCORE_MOVE_PREFIX,
};
use crate::commands::cue_commands::recall_cue_inner;
use crate::commands::error::IpcError;
use crate::commands::merge_commands::move_management::{
    deactivate_all_arc, deactivate_move_arc, spawn_move, spec_from_request,
};
use crate::commands::poses::{goto_pose, morph_pose, snap_pose};
use crate::commands::state::{emit_ui, lock_or_recover, Shared};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Publie le miroir `tl.active` depuis l'état local du scheduler —
/// gardé par génération : un thread mourant ne pollue pas le suivant.
/// Le miroir sert au hot-swap (survie des clips inchangés) et aux
/// kills ciblés (`stop`/`seek`).
/// Namespace des ids de moves par curseur (S4 poly-temporel). Le
/// maître garde le préfixe historique `sc-` (compat hot-swap/tests/
/// persistence) ; les curseurs additionnels préfixent en `sc~<id>-`.
/// Le tilde est protecteur : `sc~x-…` ne commence PAS par `sc-`, les
/// filtres maître n'avalent jamais les moves des autres curseurs.
pub(crate) fn cursor_move_prefix(cursor_id: &str) -> String {
    if cursor_id == "master" {
        SCORE_MOVE_PREFIX.to_string()
    } else {
        format!("sc~{cursor_id}-")
    }
}

/// Un id de move score — tous curseurs confondus (balayage kill).
pub(crate) fn is_score_move(id: &str) -> bool {
    id.starts_with(SCORE_MOVE_PREFIX) || id.starts_with("sc~")
}

/// Réécrit les movement_ids d'une liste de clips pour le namespace
/// curseur — appliquée UNE FOIS au spawn du thread : toute la mécanique
/// interne (build_events, expected_move_id, fire, EndMove, inheritance)
/// opère sur des strings déjà namespacées, inchangée. Le maître n'est
/// pas réécrit (ids identiques à aujourd'hui).
pub(crate) fn namespace_clips(clips: &[ScoreClip], cursor_id: &str) -> Vec<ScoreClip> {
    if cursor_id == "master" {
        return clips.to_vec();
    }
    let from = SCORE_MOVE_PREFIX;
    let to = cursor_move_prefix(cursor_id);
    clips
        .iter()
        .map(|c| {
            let mut c = c.clone();
            if let ScoreClipPayload::Slot { request, .. } = &mut c.payload {
                if let Some(rest) = request.movement_id.strip_prefix(from) {
                    request.movement_id = format!("{to}{rest}");
                }
            }
            c
        })
        .collect()
}

/// Réécrit les movement_ids pour la passe `cycle` d'une lecture
/// bouclée — reconstruite à chaque passe depuis la copie immuable du
/// thread (jamais de composition `-c1-c2`). Le cycle 0 garde les ids
/// nus : comportement strictement identique hors boucle et à la
/// première passe. À partir du premier wrap, le suffixe `-c<cycle>`
/// rend chaque incarnation distincte — le re-fire d'un clip placé au
/// début de la boucle ne collisionne plus avec l'instance du cycle
/// précédent encore en fade-out (la désactivation du hard-cut est
/// asynchrone : sans suffixe le spawn était refusé — conflict — et la
/// boucle jouait silencieuse un cycle sur deux, S5-e). Le fade du
/// cycle mourant se termine pendant que la nouvelle incarnation joue —
/// fondu propre au rebouclage, jamais de clic. Le compteur vit dans
/// l'état curseur et survit aux respawns : inheritance et EndMove
/// restent exacts après un hot-swap en cours de boucle.
pub(crate) fn cycle_suffix_clips(clips: &[ScoreClip], cycle: u64) -> Vec<ScoreClip> {
    if cycle == 0 {
        return clips.to_vec();
    }
    clips
        .iter()
        .map(|c| {
            let mut c = c.clone();
            if let ScoreClipPayload::Slot { request, .. } = &mut c.payload {
                request.movement_id = format!("{}-c{cycle}", request.movement_id);
            }
            c
        })
        .collect()
}

pub(crate) fn publish_active(
    tl_arc: &Arc<Mutex<ScoreTimeline>>,
    gen: u64,
    lane_active: &HashMap<String, Vec<(String, f64, String)>>,
    curve_targets: &HashMap<String, CurveTarget>,
    cursor_prefix: &str,
) {
    let mut tl = lock_or_recover(tl_arc);
    if tl.generation != gen {
        return;
    }
    // Merge par curseur — chaque thread ne réécrit que SES moves
    // (namespace), jamais ceux des autres curseurs. Le préfixe maître
    // `sc-` ne collisionne pas : les autres cursent en `sc~`.
    let mut active: HashMap<String, ActiveMove> = tl
        .active
        .iter()
        .filter(|(id, _)| !id.starts_with(cursor_prefix))
        .map(|(id, am)| (id.clone(), am.clone()))
        .collect();
    for (lane, moves) in lane_active {
        for (id, fade, clip_id) in moves {
            let e = active.entry(id.clone()).or_insert_with(|| ActiveMove {
                clip_id: clip_id.clone(),
                lanes: Vec::new(),
                fade: *fade,
                curve: curve_targets.get(id).cloned(),
            });
            e.lanes.push(lane.clone());
        }
    }
    tl.active = active;
}

/// Move id attendu pour l'itération `k` d'un clip Slot — miroir de la
/// construction dans `fire_clip` (`sc-<clip>` posé à la résolution,
/// suffixe `-k` en repeat). Sert au skip des moves hérités (hot-swap).
pub(crate) fn expected_move_id(clip: &ScoreClip, k: u64) -> Option<String> {
    match &clip.payload {
        ScoreClipPayload::Slot { request, .. } => Some(if clip.repeat_every_ms.is_some() {
            format!("{}-{k}", request.movement_id)
        } else {
            request.movement_id.clone()
        }),
        _ => None,
    }
}

/// Tue tous les moves score — `tl.active` + balayage des `sc-*` non
/// trackés (résidus, moves spawnés par cue etc.). `immediate` = fade 0
/// (seek/hot-swap : cut déterministe, l'id est libre pour le respawn
/// immédiat) ; sinon les fades déclarées jouent (stop = "appliquer la
/// fin déclarée" — même sémantique que le stop des autres modes).
/// `honor_end_mode` reste toujours honoré : un move `hold` écrit sa
/// position tenue même sur un cut.
pub(crate) fn kill_score_moves(sh: &Shared, tl: &mut ScoreTimeline, immediate: bool) {
    let mut kills: Vec<(String, f64)> = tl
        .active
        .iter()
        .map(|(id, am)| (id.clone(), if immediate { 0.0 } else { am.fade }))
        .collect();
    for id in lock_or_recover(&sh.movements)
        .keys()
        .filter(|id| is_score_move(id))
        .cloned()
        .collect::<Vec<_>>()
    {
        if !tl.active.contains_key(&id) {
            kills.push((id, 0.0));
        }
    }
    for (id, fade) in kills {
        let _ = deactivate_move_arc(&id, fade, true, sh);
    }
    tl.active.clear();
    emit_ui(&sh.event_sink, "active-moves-update", ());
}

/// Kill des moves d'UN curseur — filtrage par préfixe namespacé.
/// Même mécanique que `kill_score_moves` (fade honoré sauf `immediate`,
/// balayage des orphelins du namespace) mais scoped : le retrait ou le
/// seek d'un curseur ne massacre jamais les autres lectures (PT3).
pub(crate) fn kill_cursor_moves(
    sh: &Shared,
    tl: &mut ScoreTimeline,
    cursor_id: &str,
    immediate: bool,
) {
    let prefix = cursor_move_prefix(cursor_id);
    let mut kills: Vec<(String, f64)> = tl
        .active
        .iter()
        .filter(|(id, _)| id.starts_with(&prefix))
        .map(|(id, am)| (id.clone(), if immediate { 0.0 } else { am.fade }))
        .collect();
    for id in lock_or_recover(&sh.movements)
        .keys()
        .filter(|id| id.starts_with(&prefix))
        .cloned()
        .collect::<Vec<_>>()
    {
        if !tl.active.contains_key(&id) {
            kills.push((id, 0.0));
        }
    }
    for (id, fade) in kills {
        let _ = deactivate_move_arc(&id, fade, true, sh);
    }
    tl.active.retain(|id, _| !id.starts_with(&prefix));
    emit_ui(&sh.event_sink, "active-moves-update", ());
}

/// Media sync out — timecode du transport vers la cible régie, à
/// chaque tick du scheduler (même cadence que l'éval des courbes,
/// ≤50 ms). No-op si media-sync n'est pas configuré.
fn emit_score_tc(sh: &Shared, cursor_ms: u64) {
    lock_or_recover(&sh.osc_receiver).send_media_timecode(cursor_ms as f64 / 1000.0);
}

/// (Re)spawn du thread scheduler — partagé par play/update/seek :
/// bump la génération (tue l'ancien thread ≤50 ms), pose `started_at`,
/// seed l'état actif hérité (`tl.active` ∩ `movements` — les moves des
/// clips inchangés survivent au hot-swap) et lance l'horloge à
/// `seek_ms`. `loop_region` est relu en continu dans le thread → les
/// changements de boucle s'appliquent sans respawn.
/// (Re)spawn des threads scheduler — un par curseur (S4 poly-temporel).
/// Partagé par play/update/seek : bump la génération globale (tue tous
/// les threads ≤50 ms), démarre tous les curseurs, seed l'héritage
/// hot-swap filtré par namespace et lance un thread par curseur sur sa
/// copie de clips réécrite. `loop_region` et `clock_rate` sont relus
/// en continu dans les threads → changements sans respawn.
pub(crate) fn spawn_score_thread(
    sh: &Shared,
    tl_arc: &Arc<Mutex<ScoreTimeline>>,
) -> Result<(), IpcError> {
    let (
        gen,
        clips,
        global_fx_curves,
        modulation_curves,
        object_curves,
        spatial_fx_curves,
        osc_curves,
        curve_end_modes,
        cursors,
        active_snapshot,
    ) = {
        let mut tl = lock_or_recover(tl_arc);
        // Rolling (recorder) : une partition vide ROULE quand même — le
        // thread tail-idle en attendant la fin de prise (cf. garde de la
        // commande play, même règle — les deux doivent rester en phase).
        if !timeline_has_content(&tl) && !tl.rolling {
            for c in tl.cursors.iter_mut() {
                c.started_at = None;
            }
            return Err(IpcError::validation("score timeline empty"));
        }
        tl.generation += 1;
        // Tous les curseurs démarrent ensemble (v1 — transport global) :
        // chacun lit la MÊME partition à sa position et son taux. C'est
        // le canon temporel — le matériel est unique, les lectures
        // multiples.
        for c in tl.cursors.iter_mut() {
            c.started_at = Some(Instant::now());
        }
        let cursors: Vec<(String, u64)> = tl
            .cursors
            .iter()
            .map(|c| (c.id.clone(), c.seek_ms))
            .collect();
        (
            tl.generation,
            tl.clips.clone(),
            tl.global_fx_curves.clone(),
            tl.modulation_curves.clone(),
            tl.object_curves.clone(),
            tl.spatial_fx_curves.clone(),
            tl.osc_curves.clone(),
            tl.curve_end_modes.clone(),
            cursors,
            tl.active.clone(),
        )
    };

    for (cursor_id, seek) in cursors {
        spawn_one_cursor(
            sh,
            tl_arc,
            gen,
            cursor_id,
            seek,
            &clips,
            &global_fx_curves,
            &modulation_curves,
            &object_curves,
            &spatial_fx_curves,
            &osc_curves,
            &curve_end_modes,
            &active_snapshot,
        );
    }
    Ok(())
}

/// Spawn du thread d'UN curseur — seeding hot-swap filtré par
/// namespace + namespacing des clips + lancement. Partagé par le
/// dispatcher (tous les curseurs au play/update/seek) et par
/// `score_cursor_add` (entrée live d'un curseur en cours de lecture —
/// hérite de la même mécanique, seeding naturellement vide pour un
/// curseur neuf).
#[allow(clippy::too_many_arguments)]
pub(crate) fn spawn_one_cursor(
    sh: &Shared,
    tl_arc: &Arc<Mutex<ScoreTimeline>>,
    gen: u64,
    cursor_id: String,
    seek: u64,
    clips: &[ScoreClip],
    global_fx_curves: &HashMap<String, Vec<ScoreKeyframe>>,
    modulation_curves: &HashMap<String, Vec<ScoreKeyframe>>,
    object_curves: &HashMap<usize, HashMap<String, Vec<ScoreKeyframe>>>,
    spatial_fx_curves: &HashMap<String, Vec<ScoreKeyframe>>,
    osc_curves: &HashMap<String, OscAutoLane>,
    curve_end_modes: &HashMap<String, super::types::CurveEnd>,
    active_snapshot: &HashMap<String, ActiveMove>,
) {
    let is_master = cursor_id == "master";
    let prefix = cursor_move_prefix(&cursor_id);
    // Seeding hot-swap PAR curseur — le namespace isole l'inheritance :
    // jamais un move du maître hérité par un autre curseur. Un move
    // hérité ne repart que s'il est encore enregistré dans `movements`
    // (mort entre-temps → skip).
    let movements = lock_or_recover(&sh.movements);
    let mut lane_active: HashMap<String, Vec<(String, f64, String)>> = HashMap::new();
    let mut curve_targets: HashMap<String, CurveTarget> = HashMap::new();
    for (id, am) in active_snapshot {
        if !id.starts_with(&prefix) || !movements.contains_key(id) {
            continue;
        }
        for lane in &am.lanes {
            lane_active.entry(lane.clone()).or_default().push((
                id.clone(),
                am.fade,
                am.clip_id.clone(),
            ));
        }
        if let Some(c) = &am.curve {
            curve_targets.insert(id.clone(), c.clone());
        }
    }
    drop(movements);
    let ns_clips = namespace_clips(clips, &cursor_id);
    // Génération propre du curseur — capturée au spawn : un seek du
    // curseur la bump, le thread meurt sans emporter les autres.
    let cursor_gen = lock_or_recover(tl_arc)
        .cursors
        .iter()
        .find(|c| c.id == cursor_id)
        .map(|c| c.generation)
        .unwrap_or(0);
    spawn_cursor_thread(
        sh,
        tl_arc,
        gen,
        cursor_gen,
        cursor_id,
        seek,
        ns_clips,
        global_fx_curves.clone(),
        modulation_curves.clone(),
        object_curves.clone(),
        spatial_fx_curves.clone(),
        osc_curves.clone(),
        curve_end_modes.clone(),
        lane_active,
        curve_targets,
        is_master,
    );
}

/// Thread d'UN curseur (S4 poly-temporel) — chaque curseur lit la même
/// partition à sa position, son taux, sa boucle. Les ids de moves sont
/// déjà namespacés dans `clips` (réécriture au dispatcher) : toute la
/// mécanique interne est celle d'avant, inchangée. `is_master` gate les
/// privilèges du maître (doctrine S4) : courbes absolues, timecode out,
/// events transport.
#[allow(clippy::too_many_arguments)]
fn spawn_cursor_thread(
    sh: &Shared,
    tl_arc: &Arc<Mutex<ScoreTimeline>>,
    gen: u64,
    cursor_gen: u64,
    cursor_id: String,
    seek: u64,
    clips: Vec<ScoreClip>,
    global_fx_curves: HashMap<String, Vec<ScoreKeyframe>>,
    modulation_curves: HashMap<String, Vec<ScoreKeyframe>>,
    object_curves: HashMap<usize, HashMap<String, Vec<ScoreKeyframe>>>,
    spatial_fx_curves: HashMap<String, Vec<ScoreKeyframe>>,
    osc_curves: HashMap<String, OscAutoLane>,
    curve_end_modes: HashMap<String, super::types::CurveEnd>,
    lane_active: HashMap<String, Vec<(String, f64, String)>>,
    curve_targets: HashMap<String, CurveTarget>,
    is_master: bool,
) {
    let sink = sh.event_sink.clone();
    let sh = sh.clone();
    let tl_arc = tl_arc.clone();
    std::thread::spawn(move || {
        // Filet de sécurité : un panic dans le scheduler laisserait
        // `started_at` posé (transport zombie) et des moves score
        // orphelins. `catch_unwind` ferme l'état et remonte un nack.
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            // Lane → moves score actifs [(move_id, fade, clip_id)].
            // En mode `exclusive` la liste reste ≤1 (un nouveau clip
            // coupe le précédent — console) ; en `stacked` les moves se
            // composent dans le merge.
            let mut lane_active = lane_active;
            // Cibles de courbes : move score → (macros per-move du worker,
            // t0 absolu, table). Rempli au fire (clips Slot avec curves),
            // vidé au EndMove/cut/hard-wrap.
            let mut curve_targets = curve_targets;
            let master_macros = lock_or_recover(&sh.merge_runtime).macros();
            // Source `SignalOsc` — handle EXTERNE (RwLock) : les écritures
            // modulation suivent les rebinds du receiver OSC.
            let osc_source = lock_or_recover(&sh.merge_runtime).osc_values_source();
            // Cycles de lecture : sans loop un seul passage ; avec loop, le
            // transport reboucle à `loop_start` (hard-wrap — les moves
            // score du cycle sont coupés avant de repartir, sémantique
            // "redémarrer la phrase" déterministe). La région est relue
            // par événement → `score_timeline_set_loop` s'applique live.
            let mut cycle_start = seek;
            // Vivacité du thread — génération globale (stop/seek
            // maître/load tuent tout), présence du curseur (sa
            // suppression tue son thread) ET sa génération propre (son
            // seek ne tue que lui — les autres curseurs jouent sans
            // interruption, doctrine PT3).
            let thread_alive = |tl: &ScoreTimeline| {
                tl.generation == gen
                    && tl
                        .cursors
                        .iter()
                        .any(|c| c.id == cursor_id && c.generation == cursor_gen)
            };
            // Doctrine S4 — les courbes temps-absolu appartiennent au
            // seul maître. Les autres curseurs évaluent leurs courbes
            // de CLIPS (per-move, curve_targets) mais jamais les lanes.
            let empty_gfx: HashMap<String, Vec<ScoreKeyframe>> = HashMap::new();
            let empty_obj: HashMap<usize, HashMap<String, Vec<ScoreKeyframe>>> = HashMap::new();
            let empty_end: HashMap<String, super::types::CurveEnd> = HashMap::new();
            let empty_osc: HashMap<String, OscAutoLane> = HashMap::new();
            let abs_curves = if is_master {
                AbsCurves {
                    global_fx: &global_fx_curves,
                    modulation: &modulation_curves,
                    object: &object_curves,
                    spatial_fx: &spatial_fx_curves,
                    osc: &osc_curves,
                    end_modes: &curve_end_modes,
                }
            } else {
                AbsCurves {
                    global_fx: &empty_gfx,
                    modulation: &empty_gfx,
                    object: &empty_obj,
                    spatial_fx: &empty_gfx,
                    osc: &empty_osc,
                    end_modes: &empty_end,
                }
            };
            // Filtre delta/heartbeat de l'automation OSC — thread-local :
            // un seek/play recrée le thread donc le filtre, et tout se
            // ré-annonce — la sémantique voulue (le récepteur retrouve
            // l'état à la nouvelle position de lecture).
            let mut osc_auto_state = OscAutoState::default();
            // Fin de contenu des courbes temps-absolu : dernier
            // keyframe, toutes lanes confondues. Après le dernier
            // événement le scheduler attend ce point en continuant
            // d'évaluer — une queue de courbe au-delà du dernier clip
            // reste vivante, et une partition courbes-seules joue.
            let kf_end = |m: &HashMap<String, Vec<ScoreKeyframe>>| {
                m.values()
                    .flat_map(|kfs| kfs.iter().map(|k| k.t))
                    .max()
                    .unwrap_or(0)
            };
            let curves_end = [
                kf_end(&global_fx_curves),
                kf_end(&modulation_curves),
                kf_end(&spatial_fx_curves),
                osc_curves
                    .values()
                    .flat_map(|l| l.keyframes.iter().map(|k| k.t))
                    .max()
                    .unwrap_or(0),
                object_curves
                    .values()
                    .flat_map(|m| m.values())
                    .flat_map(|kfs| kfs.iter().map(|k| k.t))
                    .max()
                    .unwrap_or(0),
            ]
            .into_iter()
            .max()
            .unwrap_or(0);
            'outer: loop {
                // Curseur partagé — dérivation canonique relue à chaque
                // appel : le varispeed du chase TC (clock_rate) et le
                // ré-ancrage de boucle s'appliquent sans respawn, aucun
                // move tué pour de la gigue réseau (rebase soft, S4).
                let cursor = || {
                    let tl = lock_or_recover(&tl_arc);
                    tl.cursors
                        .iter()
                        .find(|c| c.id == cursor_id)
                        .map(cursor_pos_ms)
                        .unwrap_or(0)
                };
                // Passe courante — ids suffixés par cycle de boucle
                // (S5-e). Le compteur est relu dans l'état partagé à
                // chaque passe : source unique, cohérent même si un
                // respawn a recréé le thread en cours de boucle.
                let cycle = {
                    let tl = lock_or_recover(&tl_arc);
                    if !thread_alive(&tl) {
                        return;
                    }
                    tl.cursors
                        .iter()
                        .find(|c| c.id == cursor_id)
                        .map(|c| c.cycle)
                        .unwrap_or(0)
                };
                let pass_clips = cycle_suffix_clips(&clips, cycle);
                for (t, ev) in build_events(&pass_clips, cycle_start) {
                    // Borne de boucle relue : un set_loop pendant la
                    // lecture s'applique dès le prochain événement.
                    let lp = {
                        let tl = lock_or_recover(&tl_arc);
                        if !thread_alive(&tl) {
                            return;
                        }
                        tl.cursors
                            .iter()
                            .find(|c| c.id == cursor_id)
                            .and_then(|c| c.loop_region)
                    };
                    if lp.map(|(_, e)| t >= e).unwrap_or(false) {
                        break;
                    }
                    loop {
                        if cursor() >= t {
                            break;
                        }
                        if !thread_alive(&lock_or_recover(&tl_arc)) {
                            return;
                        }
                        std::thread::sleep(
                            Duration::from_millis(t - cursor()).min(Duration::from_millis(50)),
                        );
                        // Tick courbes — chaque réveil ≤50 ms écrit les
                        // valeurs échantillonnées au curseur courant.
                        eval_curves(
                            cursor(),
                            &curve_targets,
                            &sh.merge_runtime,
                            &master_macros,
                            &abs_curves,
                            &osc_source,
                        );
                        eval_osc_automation(
                            &sh,
                            abs_curves.osc,
                            &mut osc_auto_state,
                            cursor(),
                            abs_curves.end_modes,
                        );
                        if is_master {
                            emit_score_tc(&sh, cursor());
                        }
                    }
                    if !thread_alive(&lock_or_recover(&tl_arc)) {
                        return;
                    }
                    match ev {
                        Ev::Fire(i, k, offset) => {
                            // Hot-swap : un move hérité (clip inchangé)
                            // n'est pas re-spawné — il continue sa vie.
                            let inherited = expected_move_id(&pass_clips[i], k).is_some_and(|id| {
                                lane_active.values().flatten().any(|(x, _, _)| *x == id)
                            });
                            if !inherited {
                                fire_clip(
                                    &pass_clips[i],
                                    k,
                                    offset,
                                    &sh,
                                    &mut lane_active,
                                    &mut curve_targets,
                                    &sink,
                                );
                            }
                        }
                        Ev::EndMove(id, fade) => {
                            for v in lane_active.values_mut() {
                                v.retain(|x| x.0 != id);
                            }
                            curve_targets.remove(&id);
                            if let Err(e) = deactivate_move_arc(&id, fade, true, &sh) {
                                emit_ui(
                                    &sink,
                                    "score-nack",
                                    serde_json::json!({ "clip_id": id, "reason": format!("fin de clip: {e}") }),
                                );
                            }
                        }
                    }
                    // Le miroir tl.active suit chaque mutation — c'est
                    // lui que le hot-swap et les kills consultent.
                    publish_active(
                        &tl_arc,
                        gen,
                        &lane_active,
                        &curve_targets,
                        &cursor_move_prefix(&cursor_id),
                    );
                    // Les courbes du clip qui vient de tirer écrivent leurs
                    // valeurs de t0 immédiatement (sinon ≤50 ms de retard).
                    eval_curves(
                        cursor(),
                        &curve_targets,
                        &sh.merge_runtime,
                        &master_macros,
                        &abs_curves,
                        &osc_source,
                    );
                    eval_osc_automation(
                        &sh,
                        abs_curves.osc,
                        &mut osc_auto_state,
                        cursor(),
                        abs_curves.end_modes,
                    );
                    if is_master {
                        emit_score_tc(&sh, cursor());
                    }
                }
                let lp = lock_or_recover(&tl_arc).master().loop_region;
                match lp {
                    Some((lstart, lend)) if lend > lstart => {
                        // Attendre la borne de boucle (les événements peuvent
                        // finir avant lend — trou de queue).
                        loop {
                            if cursor() >= lend {
                                break;
                            }
                            if !thread_alive(&lock_or_recover(&tl_arc)) {
                                return;
                            }
                            std::thread::sleep(
                                Duration::from_millis(lend - cursor())
                                    .min(Duration::from_millis(50)),
                            );
                            eval_curves(
                                cursor(),
                                &curve_targets,
                                &sh.merge_runtime,
                                &master_macros,
                                &abs_curves,
                                &osc_source,
                            );
                            eval_osc_automation(
                                &sh,
                                abs_curves.osc,
                                &mut osc_auto_state,
                                cursor(),
                                abs_curves.end_modes,
                            );
                            if is_master {
                                emit_score_tc(&sh, cursor());
                            }
                        }
                        if !thread_alive(&lock_or_recover(&tl_arc)) {
                            return;
                        }
                        // Hard-cut : couper tous les moves score du cycle
                        // avant le rebouclage — chaque cycle repart propre.
                        // Un move multi-lanes apparaît dans la liste de
                        // chaque lane couverte → dédup avant le cut.
                        let drained: Vec<(String, f64)> = {
                            let mut seen = HashSet::new();
                            lane_active
                                .drain()
                                .flat_map(|(_, v)| v)
                                .filter(|(id, _, _)| seen.insert(id.clone()))
                                .map(|(id, fade, _)| (id, fade))
                                .collect()
                        };
                        for (id, fade) in drained {
                            curve_targets.remove(&id);
                            let _ = deactivate_move_arc(&id, fade, true, &sh);
                        }
                        publish_active(
                            &tl_arc,
                            gen,
                            &lane_active,
                            &curve_targets,
                            &cursor_move_prefix(&cursor_id),
                        );
                        emit_ui(&sink, "active-moves-update", ());
                        // Rebase du curseur partagé — l'état rapporté reflète
                        // le retour visuel à loop_start.
                        {
                            let mut tl = lock_or_recover(&tl_arc);
                            if !thread_alive(&tl) {
                                return;
                            }
                            // Ré-ancrage du SEUL curseur concerné — les
                            // autres cursent leur propre boucle. Le
                            // compteur de cycle avance avec le wrap :
                            // la passe suivante tire des ids suffixés
                            // distincts (S5-e — cf. cycle_suffix_clips).
                            if let Some(c) = tl.cursors.iter_mut().find(|c| c.id == cursor_id) {
                                c.seek_ms = lstart;
                                c.started_at = Some(Instant::now());
                                c.cycle += 1;
                            }
                        }
                        if is_master {
                            let st = timeline_state(&lock_or_recover(&tl_arc));
                            emit_ui(&sink, "score-timeline", st);
                        }
                        cycle_start = lstart;
                    }
                    _ => {
                        // Queue de partition : les courbes écrivent
                        // jusqu'à leur dernier keyframe. ROLLING (recorder) :
                        // le transport ne meurt pas en fin de contenu — le
                        // curseur déroule dans le vide, il est l'horloge
                        // visible de la prise. Le flag est relu à chaque
                        // réveil : retombé, la mort naturelle reprend.
                        // En rolling, heartbeat transport 500 ms — la
                        // cadence naturelle des events (wrap/mort/panic)
                        // ne tire jamais dans le vide, or le frontend en
                        // a besoin : extension du canvas de la prise et
                        // ré-ancrage du curseur passent par ce funnel.
                        let mut last_tl_emit = Instant::now();
                        while cursor() < curves_end || lock_or_recover(&tl_arc).rolling {
                            if !thread_alive(&lock_or_recover(&tl_arc)) {
                                return;
                            }
                            // Cadence : fine à l'approche du dernier
                            // keyframe (précision de mort d'origine),
                            // 50 ms dans le vide rolling — jamais de spin.
                            let remaining = curves_end.saturating_sub(cursor());
                            let wait = if remaining == 0 {
                                50
                            } else {
                                remaining.clamp(1, 50)
                            };
                            std::thread::sleep(Duration::from_millis(wait));
                            eval_curves(
                                cursor(),
                                &curve_targets,
                                &sh.merge_runtime,
                                &master_macros,
                                &abs_curves,
                                &osc_source,
                            );
                            eval_osc_automation(
                                &sh,
                                abs_curves.osc,
                                &mut osc_auto_state,
                                cursor(),
                                abs_curves.end_modes,
                            );
                            if is_master {
                                emit_score_tc(&sh, cursor());
                                if lock_or_recover(&tl_arc).rolling
                                    && last_tl_emit.elapsed() >= Duration::from_millis(500)
                                {
                                    last_tl_emit = Instant::now();
                                    let st = timeline_state(&lock_or_recover(&tl_arc));
                                    emit_ui(&sink, "score-timeline", st);
                                }
                            }
                        }
                        break 'outer;
                    }
                }
            }
            let mut tl = lock_or_recover(&tl_arc);
            if tl.generation == gen {
                if let Some(c) = tl.cursors.iter_mut().find(|c| c.id == cursor_id) {
                    // S5-a — la position de mort devient l'ancre AVANT la
                    // fermeture : le playhead reste là où la partition
                    // s'est éteinte au lieu de reculer à l'ancre de
                    // départ (la dérivation canonique retombe sur
                    // `seek_ms` seul dès que `started_at` est None).
                    c.seek_ms = cursor_pos_ms(c);
                    c.started_at = None;
                }
            }
            let st = timeline_state(&tl);
            drop(tl);
            if is_master {
                emit_ui(&sink, "score-timeline", st);
            }
        }));
        if let Err(payload) = r {
            eprintln!("score scheduler panic: {payload:?}");
            let mut tl = lock_or_recover(&tl_arc);
            if tl.generation == gen {
                if let Some(c) = tl.cursors.iter_mut().find(|c| c.id == cursor_id) {
                    // S5-a — même sémantique au panic : figer là où le
                    // transport s'est arrêté, pas reculer à l'ancre.
                    c.seek_ms = cursor_pos_ms(c);
                    c.started_at = None;
                }
            }
            let st = timeline_state(&tl);
            drop(tl);
            if is_master {
                emit_ui(&sink, "score-timeline", st);
            }
            emit_ui(
                &sink,
                "score-nack",
                serde_json::json!({ "clip_id": "", "reason": "scheduler panic — lecture arrêtée" }),
            );
        }
    });
}

pub(crate) enum Ev {
    /// clip index, itération (repeat), offset_ms (seek à cheval)
    Fire(usize, u64, u64),
    /// movement_id, fade_out
    EndMove(String, f64),
}

/// Compile les clips résolus en liste d'événements ordonnée à partir
/// de `seek`. Un clip `repeat_every_ms` s'expande en copies à
/// `start + k·every` bornées par sa fenêtre `duration_ms` — les
/// répétitions sont matérialisées au play (pas de scheduler
/// infini) : déterministe, borné (4096 itérations max), seek sûr.
pub(crate) fn build_events(clips: &[ScoreClip], seek: u64) -> Vec<(u64, Ev)> {
    let mut events: Vec<(u64, Ev)> = Vec::new();
    for (i, c) in clips.iter().enumerate() {
        // Expansion des répétitions — (fire_at, itération, fin du move
        // score pour cette itération). repeat_every requiert duration_ms
        // (la fenêtre borne les copies) — sans fenêtre, une seule fois
        // + avertissement (jamais de génération non bornée).
        let iterations: Vec<(u64, u64, Option<u64>)> = match (c.repeat_every_ms, c.duration_ms) {
            (Some(every), Some(window)) if every > 0 => {
                let mut v = Vec::new();
                for k in 0u64..4096 {
                    let fk = c.start_ms + k * every;
                    if fk >= c.start_ms + window {
                        break;
                    }
                    v.push((fk, k, Some((fk + every).min(c.start_ms + window))));
                }
                v
            }
            (Some(_), _) => {
                eprintln!(
                    "[score] clip '{}': repeat_every ignoré — duration_ms requis",
                    c.id
                );
                vec![(c.start_ms, 0, None)]
            }
            _ => vec![(c.start_ms, 0, c.duration_ms.map(|d| c.start_ms + d))],
        };
        for (fire_at, k, iter_end) in iterations {
            if fire_at >= seek {
                events.push((fire_at, Ev::Fire(i, k, 0)));
            } else if matches!(c.payload, ScoreClipPayload::Slot { .. })
                && iter_end.map(|e| e > seek).unwrap_or(true)
            {
                // Itération de slot à cheval sur le curseur → offset.
                events.push((seek, Ev::Fire(i, k, seek - fire_at)));
            }
            // Cue markers déjà passés : skippés (documenté — pas de catch-up).
            if let (Some(e), ScoreClipPayload::Slot { request, .. }) = (iter_end, &c.payload) {
                if e > seek {
                    // fade_out effectif : l'override clip-local prime
                    // sur le fade de l'animation du slot.
                    let fade = c
                        .fade_out_ms
                        .map(|m| m as f64 / 1000.0)
                        .or_else(|| request.animation.as_ref().map(|a| a.fade_out))
                        .unwrap_or(0.5);
                    let mv_id = if c.repeat_every_ms.is_some() {
                        format!("{}-{k}", request.movement_id)
                    } else {
                        request.movement_id.clone()
                    };
                    events.push((e, Ev::EndMove(mv_id, fade)));
                }
            }
        }
    }
    events.sort_by_key(|(t, _)| *t);
    events
}

/// Exécute un clip — mêmes chemins que les actions opérateur/OSC.
/// Lane réservée — les moves respawnés par les recalls de cue s'y
/// enregistrent pour le cleanup wrap/stop (barrière d'état, design
/// §Cues on the timeline). Même id côté frontend (`CONDUCTOR_LANE`).
pub(crate) const CONDUCTOR_LANE: &str = "conductor";

pub(crate) fn fire_clip(
    clip: &ScoreClip,
    iteration: u64,
    offset_ms: u64,
    sh: &Shared,
    lane_active: &mut HashMap<String, Vec<(String, f64, String)>>,
    curve_targets: &mut HashMap<String, CurveTarget>,
    sink: &Arc<Mutex<Option<crate::commands::state::EventSink>>>,
) {
    match &clip.payload {
        ScoreClipPayload::Slot { request, macros } => {
            // Mode exclusive PAR LANE : les moves score actifs sur
            // chaque lane exclusive occupée sont coupés d'abord —
            // dernier clip gagne (console). Sur les lanes stacked ils
            // continuent : leurs sorties se composent dans le merge.
            for lane in clip.lanes.iter().filter(|l| !l.stacked) {
                if let Some(prev) = lane_active.remove(&lane.id) {
                    for (prev_id, prev_fade, _) in prev {
                        curve_targets.remove(&prev_id);
                        let _ = deactivate_move_arc(&prev_id, prev_fade, true, sh);
                        // Un move multi-lanes coupé ici resterait
                        // enregistré actif sur ses autres lanes (état
                        // stale + futur deactivate en trop) — purge.
                        for v in lane_active.values_mut() {
                            v.retain(|x| x.0 != prev_id);
                        }
                    }
                }
            }
            let mut req = request.as_ref().clone();
            // Itérations d'un clip répété : id suffixé par itération —
            // chaque copie est un move distinct (les EndMove ciblent par id).
            if clip.repeat_every_ms.is_some() {
                req.movement_id = format!("{}-{iteration}", req.movement_id);
            }
            // Fades clip-local : override de l'animation du slot quand
            // présents (None = héritage). L'override du fade_out est
            // aussi celui stocké pour les cuts/EndMove ultérieurs.
            if let Some(a) = req.animation.as_mut() {
                if let Some(ms) = clip.fade_in_ms {
                    a.fade_in = ms as f64 / 1000.0;
                }
                if let Some(ms) = clip.fade_out_ms {
                    a.fade_out = ms as f64 / 1000.0;
                }
            }
            match spawn_move(spec_from_request(req.clone()), sh) {
                Ok(_) => {
                    // Transform per-move (0.8.0) : les macros du slot sont
                    // seedées au worker par spec_from_request (payload
                    // animation) — ne plus les appliquer au merge global
                    // (double-application + écrasement du global opérateur).
                    let _ = macros;
                    if offset_ms > 0 || !clip.curves.is_empty() {
                        if let Some(mv) = lock_or_recover(&sh.movements).get(&req.movement_id) {
                            if offset_ms > 0 {
                                mv.runtime.set_time_offset(offset_ms as f64 / 1000.0);
                            }
                            // Courbes clip-scoped → macros per-move du
                            // worker (scope PerMove). t0 = début ABSOLU
                            // de cette itération (start + k·repeat) —
                            // le spanning (offset>0) n'affecte que la
                            // phase interne du move, pas le temps de
                            // courbe qui suit le curseur timeline.
                            if !clip.curves.is_empty() {
                                // Cibles `param:` résolues sur le
                                // graph_json de la request (id node ou
                                // type-wide — mêmes règles que le
                                // signal compiler), base lue dans les
                                // params du node.
                                let param_targets = clip
                                    .curves
                                    .keys()
                                    .filter(|k| k.starts_with("param:"))
                                    .map(|k| (k.clone(), resolve_param_targets(&req.graph_json, k)))
                                    .collect();
                                curve_targets.insert(
                                    req.movement_id.clone(),
                                    CurveTarget {
                                        macros: mv.runtime.macros(),
                                        param_deltas: mv.runtime.param_deltas(),
                                        param_targets,
                                        t0_ms: clip.start_ms
                                            + iteration * clip.repeat_every_ms.unwrap_or(0),
                                        curves: clip.curves.clone(),
                                    },
                                );
                            }
                        }
                    }
                    let fade_out = req.animation.as_ref().map(|a| a.fade_out).unwrap_or(0.5);
                    // Le move s'enregistre dans TOUTES ses lanes : il
                    // est coupé si l'une d'elles (exclusive) reçoit un
                    // nouveau clip, et drainé au hard-wrap partout.
                    for lane in &clip.lanes {
                        lane_active.entry(lane.id.clone()).or_default().push((
                            req.movement_id.clone(),
                            fade_out,
                            clip.id.clone(),
                        ));
                    }
                    emit_ui(sink, "active-moves-update", ());
                }
                // Spawn impossible = événement visible en show —
                // nack opérateur comme le busy-skip des cues.
                Err(e) => emit_ui(
                    sink,
                    "score-nack",
                    serde_json::json!({ "clip_id": clip.id, "reason": e.to_string() }),
                ),
            }
        }
        ScoreClipPayload::Cue(cue) => {
            // recall_cue_inner gère le flag concurrent (CAS + RAII) —
            // un recall opérateur en cours → Err(busy), le clip est skippé.
            match recall_cue_inner((**cue).clone(), sh.clone()) {
                Ok(()) => {
                    // Barrière d'état (design §Cues on the timeline) :
                    // un recall Full a tué les moves non listés — les
                    // moves score trackés sont morts, le score perd
                    // l'autorité jusqu'au prochain clip. Purge sinon les
                    // entrées stales pollueraient cuts/wraps futurs.
                    if cue.mode == stagespace_engines::CueMode::Full {
                        lane_active.clear();
                        curve_targets.clear();
                    }
                    // Les moves respawnés par le snapshot (ids statiques,
                    // connus dans cue.moves) s'enregistrent sur la lane
                    // conductor pour le cleanup wrap/stop — sans ça ils
                    // fuiraient entre les cycles de loop.
                    let respawned: Vec<(String, f64, String)> = cue
                        .moves
                        .iter()
                        .map(|m| (m.id.clone(), 0.0, clip.id.clone()))
                        .collect();
                    if !respawned.is_empty() {
                        lane_active
                            .entry(CONDUCTOR_LANE.to_string())
                            .or_default()
                            .extend(respawned);
                    }
                    emit_ui(sink, "active-moves-update", ());
                }
                // Busy-skip remonté à l'opérateur — une cue manquée dans
                // un show est un événement visible, pas un log backend.
                Err(e) => emit_ui(
                    sink,
                    "score-nack",
                    serde_json::json!({ "clip_id": clip.id, "reason": e.to_string() }),
                ),
            }
        }
        ScoreClipPayload::StopAll => {
            let _ = deactivate_all_arc(0.0, true, sh);
            // Barrière aussi : tout ce que le score avait spawné est mort.
            lane_active.clear();
            curve_targets.clear();
        }
        ScoreClipPayload::Panic => {
            let _ = deactivate_all_arc(0.0, false, sh);
            lane_active.clear();
            curve_targets.clear();
        }
        ScoreClipPayload::Positions { positions } => {
            // Même chemin que /stagespace/position — takeover manuel
            // des objets listés (persiste jusqu'à override/clear).
            let rt = lock_or_recover(&sh.merge_runtime);
            for (obj, pos) in positions {
                rt.set_manual_position(*obj, *pos);
            }
        }
        ScoreClipPayload::Pose {
            name,
            mode,
            from_pose,
            duration,
            easing,
        } => {
            // Résolution au fire — les poses vivent backend : le contenu
            // courant est lu au tir (édition de pose = live reference).
            // Mêmes fonctions que les commandes pose_goto/pose_morph/
            // pose_snap — erreurs loguées, jamais silencieuses en show.
            let result = match mode.as_str() {
                "snap" => {
                    // Résolution canonique — la pose système virtuelle
                    // `origins` est snappable depuis la timeline comme
                    // partout ailleurs (acte 20).
                    let pose = crate::commands::poses::resolve_pose(sh, name);
                    match pose {
                        Some(p) => snap_pose(sh, &p).map(|_| ()),
                        None => Err(IpcError::not_found(format!("Pose '{name}' not found"))),
                    }
                }
                "goto" => goto_pose(sh, name, *duration, easing.clone()).map(|_| ()),
                "morph" => match from_pose {
                    Some(from) => morph_pose(sh, from, name, *duration, easing.clone()).map(|_| ()),
                    None => Err(IpcError::validation(format!(
                        "clip pose '{name}' : morph sans from_pose"
                    ))),
                },
                other => Err(IpcError::validation(format!(
                    "clip pose '{name}' : mode inconnu '{other}'"
                ))),
            };
            if let Err(e) = result {
                eprintln!("[SCORE] clip pose '{name}' ({mode}) — {e}");
            }
        }
        ScoreClipPayload::SignalGraph { graph } => {
            // update_signal_graph scope global — graph vide = reset.
            let signal_fn = if graph.nodes.is_empty() {
                Some(stagespace_engines::signal_compiler::empty_signal_fn())
            } else {
                let audio_state = lock_or_recover(&sh.audio_state);
                crate::graph::parser::build_graph_from_json(graph, &audio_state)
                    .map_err(|e| format!("parse: {e}"))
                    .and_then(|g| {
                        stagespace_engines::compile_signal_graph(&g)
                            .map_err(|e| format!("compile: {e:?}"))
                    })
                    .map_err(|e| {
                        emit_ui(
                            sink,
                            "score-nack",
                            serde_json::json!({ "clip_id": clip.id, "reason": format!("signal graph: {e}") }),
                        );
                        e
                    })
                    .ok()
            };
            if let Some(f) = signal_fn {
                lock_or_recover(&sh.merge_runtime).swap_signal_fn(f);
            }
        }
        ScoreClipPayload::PostGraph { graph } => {
            // recall_cue étape 1 : parse → effets → compile → swap. Un
            // graphe invalide logue sans crasher (ni la lecture ni le
            // post-process courant ne sont interrompus).
            let rt = lock_or_recover(&sh.merge_runtime);
            let audio_state = lock_or_recover(&sh.audio_state);
            let compiled = crate::graph::parser::build_graph_from_json(graph, &audio_state)
                .map_err(|e| format!("parse: {e}"))
                .and_then(|g| {
                    let effects = stagespace_engines::extract_graph_effects(&g)
                        .map_err(|e| format!("effects: {e:?}"))?;
                    let f = stagespace_engines::compile_post_process(
                        stagespace_engines::PostProcessCompileParams {
                            graph: g,
                            macros: rt.macros(),
                        },
                    )
                    .map_err(|e| format!("compile: {e:?}"))?;
                    Ok((f, effects))
                });
            match compiled {
                Ok((f, effects)) => {
                    rt.swap_post_process_fn(f);
                    rt.set_move_ref(effects.move_ref);
                    if let Some(strategy) = effects.strategy {
                        rt.set_merge_strategy(strategy);
                    }
                }
                Err(e) => emit_ui(
                    sink,
                    "score-nack",
                    serde_json::json!({ "clip_id": clip.id, "reason": format!("global graph: {e}") }),
                ),
            }
        }
        ScoreClipPayload::ChanMods { modulations } => {
            // recall_cue : clear + install de la table MANUELLE —
            // les règles Velocity du graphe (graph_modulations) ne
            // sont pas touchées (disjoint).
            let rt = lock_or_recover(&sh.merge_runtime);
            rt.clear_modulations();
            let mut rejected = 0usize;
            for r in modulations {
                if rt.add_modulation(r.clone()).is_err() {
                    rejected += 1;
                }
            }
            if rejected > 0 {
                emit_ui(
                    sink,
                    "score-nack",
                    serde_json::json!({ "clip_id": clip.id, "reason": format!("{rejected} modulation(s) rejetée(s)") }),
                );
            }
        }
        ScoreClipPayload::Zones { zones } => {
            // recall_cue : clear + install des zones MANUELLES — les
            // zones du graphe (graph_zones) ne sont pas touchées.
            let rt = lock_or_recover(&sh.merge_runtime);
            rt.clear_zones();
            let mut rejected = 0usize;
            for z in zones {
                if rt.add_zone(z.clone()).is_err() {
                    rejected += 1;
                }
            }
            if rejected > 0 {
                emit_ui(
                    sink,
                    "score-nack",
                    serde_json::json!({ "clip_id": clip.id, "reason": format!("{rejected} zone(s) rejetée(s)") }),
                );
            }
        }
        ScoreClipPayload::Gesture { name, strength } => {
            // /stagespace/gesture — impulsion sur les objets émis.
            lock_or_recover(&sh.merge_runtime).gesture(name, *strength);
        }
        ScoreClipPayload::Park { objects } => {
            let rt = lock_or_recover(&sh.merge_runtime);
            if objects.is_empty() {
                emit_ui(
                    sink,
                    "score-nack",
                    serde_json::json!({ "clip_id": clip.id, "reason": "park sans cible" }),
                );
            }
            for &o in objects {
                rt.park_object(o);
            }
        }
        ScoreClipPayload::Unpark { objects } => {
            let rt = lock_or_recover(&sh.merge_runtime);
            if objects.is_empty() {
                rt.clear_parked();
            } else {
                for &o in objects {
                    rt.unpark_object(o);
                }
            }
        }
        ScoreClipPayload::Throw { objects, vel } => {
            let rt = lock_or_recover(&sh.merge_runtime);
            for &o in objects {
                rt.throw_object(o, *vel);
            }
        }
        ScoreClipPayload::ManualClear { objects } => {
            let rt = lock_or_recover(&sh.merge_runtime);
            if objects.is_empty() {
                rt.clear_all_manual_positions();
            } else {
                for &o in objects {
                    rt.clear_manual_position(o);
                }
            }
        }
        ScoreClipPayload::Attention { obj } => {
            let rt = lock_or_recover(&sh.merge_runtime);
            match obj {
                Some(o) => rt.attention_focus(*o),
                None => rt.attention_release(),
            }
        }
        ScoreClipPayload::OscOut { target, addr, args } => {
            fire_osc_out(sh, target, addr, args);
        }
        ScoreClipPayload::LiveAction { name, arg } => {
            // Le score « appuie sur le bouton » de l'opérateur —
            // dispatché côté frontend (soundcheck/solo/view/cueArm…
            // vivent dans les do*, pas dans le runtime spatial).
            emit_ui(
                sink,
                "score-live-action",
                serde_json::json!({ "name": name, "arg": arg }),
            );
        }
    }
}

/// Émet le message OSC d'un clip `OscOut` — fire-and-forget comme le
/// reste du scheduler. `target` explicite = "host:port" ; sinon la
/// cible OSC out du show (le renderer). Garde `osc_armed` (dry-run =
/// rien ne part) et refuse le loopback `/stagespace/*` vers notre
/// propre port d'entrée (un clip qui re-déclencherait le show-control
/// bouclerait — footgun, pas feature).
fn fire_osc_out(sh: &Shared, target: &Option<String>, addr: &str, args: &[super::types::OscArg]) {
    let wire: Vec<rosc::OscType> = args
        .iter()
        .map(|a| match a {
            super::types::OscArg::Int(v) => rosc::OscType::Long(*v),
            super::types::OscArg::Float(v) => rosc::OscType::Double(*v),
            super::types::OscArg::Str(v) => rosc::OscType::String(v.clone()),
            super::types::OscArg::Bool(v) => rosc::OscType::Bool(*v),
        })
        .collect();
    send_osc_wire(sh, target, addr, wire);
}

/// Primitive d'émission partagée ponctuel/automation — gardes
/// `osc_armed` (dry-run = rien ne part) et loopback `/stagespace/*`
/// vers notre propre port d'entrée (un message qui re-déclencherait
/// le show-control bouclerait — footgun, pas feature), résolution de
/// cible (`host:port` explicite sinon destination du show), fire-and-
/// forget UDP.
fn send_osc_wire(sh: &Shared, target: &Option<String>, addr: &str, args: Vec<rosc::OscType>) {
    {
        let rt = lock_or_recover(&sh.merge_runtime);
        if !rt.osc_armed() {
            return;
        }
    }
    let dest = match target.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(t) => t.to_string(),
        None => {
            let (h, p) = lock_or_recover(&sh.osc_out_target).clone();
            format!("{h}:{p}")
        }
    };
    // Garde loopback : /stagespace/* vers notre propre port d'entrée.
    if addr.starts_with("/stagespace/") {
        let in_port = lock_or_recover(&sh.osc_receiver).port;
        let port_str = in_port.to_string();
        let local = matches!(
            dest.split(':').next(),
            Some("127.0.0.1") | Some("localhost") | Some("0.0.0.0") | Some("::1")
        ) && dest.rsplit(':').next() == Some(port_str.as_str());
        if local {
            eprintln!("[SCORE] OscOut {addr} → {dest} ignoré (loopback show-control)");
            return;
        }
    }
    let msg = rosc::OscMessage {
        addr: addr.to_string(),
        args,
    };
    match rosc::encoder::encode(&rosc::OscPacket::Message(msg)) {
        Ok(bytes) => match std::net::UdpSocket::bind("0.0.0.0:0") {
            Ok(sock) => {
                if let Err(e) = sock.send_to(&bytes, &dest) {
                    eprintln!("[SCORE] OscOut {addr} → {dest}: {e}");
                }
            }
            Err(e) => eprintln!("[SCORE] OscOut {addr} → {dest}: socket {e}"),
        },
        Err(e) => eprintln!("[SCORE] OscOut {addr}: encode {e:?}"),
    }
}

// ─── Automation OSC — lanes keyframées émises en continu au tick ───

/// Valeur wire formatée d'une automation — les types canoniques du
/// contrôle continu OSC (f32/i32/bool — les récepteurs stricts type
/// grandMA/touchosc n'implémentent souvent pas f64/i64 ; le ponctuel
/// historique garde ses types à lui, les deux mondes cohabitent car
/// les adresses diffèrent).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum OscWire {
    F(f32),
    I(i32),
    B(bool),
}

impl OscWire {
    fn into_rosc(self) -> rosc::OscType {
        match self {
            OscWire::F(v) => rosc::OscType::Float(v),
            OscWire::I(v) => rosc::OscType::Int(v),
            OscWire::B(v) => rosc::OscType::Bool(v),
        }
    }

    /// Égalité de filtrage — exacte pour int/bool, epsilon relatif
    /// pour float : un plateau bezier peut produire un bruit ~1e-16
    /// (lerp d'extrémités égales n'est pas bit-exact en flottant) qui
    /// survit parfois à la conversion f32 aux frontières de
    /// représentation — un filtre exact y flapperait. L'epsilon reste
    /// très en dessous de la résolution des contrôles réels (14 bits
    /// ≈ 6e-5) : toute variation musicalement pertinente passe.
    fn same_as(self, other: OscWire) -> bool {
        match (self, other) {
            (OscWire::F(a), OscWire::F(b)) => (a - b).abs() <= 1e-6 * a.abs().max(b.abs()).max(1.0),
            _ => self == other,
        }
    }
}

/// Formatage du f64 samplé vers le type wire de la sous-piste —
/// float direct, int arrondi (saturant aux bornes i32 via `as`),
/// bool au seuil 0.5.
pub(crate) fn format_osc_wire(t: OscCurveType, v: f64) -> OscWire {
    match t {
        OscCurveType::Float => OscWire::F(v as f32),
        OscCurveType::Int => OscWire::I(v.round() as i32),
        OscCurveType::Bool => OscWire::B(v >= 0.5),
    }
}

/// Heartbeat automation — même cadence que le re-send positions : un
/// récepteur redémarré retrouve l'état tenu sans intervention.
const OSC_AUTO_HEARTBEAT: Duration = Duration::from_millis(1000);

/// État delta/heartbeat de l'automation — dernier wire émis par
/// sous-piste + instant d'émission. Thread-local au scheduler : un
/// seek/play recrée le thread donc le filtre — la ré-annonce initiale
/// est voulue (le récepteur retrouve l'état à la nouvelle position).
#[derive(Default)]
pub(crate) struct OscAutoState {
    sent: HashMap<String, (OscWire, Instant)>,
}

impl OscAutoState {
    /// Décision d'émission — pure, l'instant est paramètre : nouveau
    /// wire différent du dernier émis, ou heartbeat dû. L'annonce
    /// initiale (clé absente) émet toujours.
    pub(crate) fn due(&mut self, key: &str, wire: OscWire, now: Instant) -> bool {
        match self.sent.get(key) {
            Some((last, at))
                if last.same_as(wire)
                    && now.saturating_duration_since(*at) < OSC_AUTO_HEARTBEAT =>
            {
                false
            }
            _ => {
                self.sent.insert(key.to_string(), (wire, now));
                true
            }
        }
    }
}

/// Évalue les automations OSC au curseur — appelé à chaque tick du
/// scheduler juste après `eval_curves`, sur la même vue filtrée des
/// lanes (vide pour les non-maîtres — doctrine S4 héritée
/// structurellement). Échantillonne chaque sous-piste, formate selon
/// son typage et émet en delta-filtré : le continu statique ne coûte
/// qu'un heartbeat, le mouvant suit au tick ~20 Hz.
fn eval_osc_automation(
    sh: &Shared,
    lanes: &HashMap<String, OscAutoLane>,
    state: &mut OscAutoState,
    cursor_ms: u64,
    end_modes: &HashMap<String, super::types::CurveEnd>,
) {
    if lanes.is_empty() {
        return;
    }
    // Garde armée unique par tick — dry-run = silence total pendant
    // que la partition continue de tourner (répétition sans renderer).
    if !lock_or_recover(&sh.merge_runtime).osc_armed() {
        return;
    }
    let now = Instant::now();
    for (addr, lane) in lanes {
        let end = end_of(end_modes, "osc", addr);
        let Some(v) = sample_curve_ended(&lane.keyframes, cursor_ms, end) else {
            continue;
        };
        let wire = format_osc_wire(lane.value_type, v);
        if state.due(addr, wire, now) {
            send_osc_wire(sh, &lane.target, addr, vec![wire.into_rosc()]);
        }
    }
}
