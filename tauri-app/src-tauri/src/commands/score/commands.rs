//! Commandes IPC du transport score — `load`/`play`/`update`/`stop`/
//! `seek`/`state`/`set_loop`. Toutes partagent la même machine de
//! rebase (`spawn_score_thread` + `kill_score_moves` + miroir
//! `tl.active`) ; les états sont poussés via `score-timeline`.
use super::scheduler::{kill_cursor_moves, kill_score_moves, spawn_one_cursor, spawn_score_thread};
use super::types::{
    cursor_now_ms, cursor_pos_ms, freeze_cursor, timeline_has_content, timeline_state, ScoreClip,
    ScoreCursor, ScoreKeyframe, ScoreTimelineState, SCORE_MOVE_PREFIX,
};
use crate::commands::error::IpcError;
use crate::commands::merge_commands::move_management::deactivate_move_arc;
use crate::commands::state::{emit_ui, lock_or_recover, Shared};
use crate::AppState;
use std::collections::{HashMap, HashSet};
use tauri::State;

/// Charge la partition de clips (stoppe la lecture, reset le curseur).
/// Les clips sont triés par start — le lecteur les consomme en ordre.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn score_timeline_load(
    clips: Vec<ScoreClip>,
    duration_ms: u64,
    global_fx_curves: HashMap<String, Vec<ScoreKeyframe>>,
    modulation_curves: HashMap<String, Vec<ScoreKeyframe>>,
    object_curves: HashMap<usize, HashMap<String, Vec<ScoreKeyframe>>>,
    spatial_fx_curves: HashMap<String, Vec<ScoreKeyframe>>,
    osc_curves: HashMap<String, crate::commands::score::types::OscAutoLane>,
    curve_end_modes: Option<HashMap<String, crate::commands::score::types::CurveEnd>>,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    let sh = Shared::from_state(&state);
    let mut tl = lock_or_recover(&state.score_timeline);
    tl.generation += 1;
    tl.master_mut().started_at = None;
    tl.master_mut().seek_ms = 0;
    // Load = reset complet : les moves score du doc précédent sont
    // coupés net (un nouveau doc ne doit pas hériter de l'ancien). Le
    // kill est synchrone (fade 0 — les ids sont libres à la sortie) :
    // la numérotation des cycles repart propre avec le nouveau document.
    kill_score_moves(&sh, &mut tl, true);
    for c in tl.cursors.iter_mut() {
        c.cycle = 0;
    }
    let mut sorted = clips;
    sorted.sort_by_key(|c| c.start_ms);
    // Keyframes triés par t — l'évaluation fait un partition_point.
    for c in &mut sorted {
        for kfs in c.curves.values_mut() {
            kfs.sort_by_key(|k| k.t);
        }
    }
    let mut gfx = global_fx_curves;
    for kfs in gfx.values_mut() {
        kfs.sort_by_key(|k| k.t);
    }
    let mut mods = modulation_curves;
    for kfs in mods.values_mut() {
        kfs.sort_by_key(|k| k.t);
    }
    let mut objs = object_curves;
    for params in objs.values_mut() {
        for kfs in params.values_mut() {
            kfs.sort_by_key(|k| k.t);
        }
    }
    let mut sfx = spatial_fx_curves;
    for kfs in sfx.values_mut() {
        kfs.sort_by_key(|k| k.t);
    }
    let mut osc = osc_curves;
    for lane in osc.values_mut() {
        lane.keyframes.sort_by_key(|k| k.t);
    }
    tl.clips = sorted;
    tl.global_fx_curves = gfx;
    tl.modulation_curves = mods;
    tl.object_curves = objs;
    tl.spatial_fx_curves = sfx;
    tl.osc_curves = osc;
    tl.curve_end_modes = curve_end_modes.unwrap_or_default();
    tl.duration_ms = duration_ms;
    Ok(())
}

/// Lance la lecture — thread horloge qui exécute les clips sur Shared.
/// Spanning : un clip Slot qui chevauche le curseur démarre immédiatement
/// avec `set_time_offset(cursor - start)` ; les cue markers passés sont
/// skippés (l'état initial reste l'affaire de l'opérateur/conduite).
#[tauri::command]
pub async fn score_timeline_play(state: State<'_, AppState>) -> Result<(), IpcError> {
    let sh = Shared::from_state(&state);
    let tl_arc = state.score_timeline.clone();
    {
        let tl = lock_or_recover(&tl_arc);
        // Rolling (recorder) : une partition vide ROULE quand même — le
        // transport est l'horloge de la prise, pas un lecteur de contenu.
        if !timeline_has_content(&tl) && !tl.rolling {
            return Err(IpcError::validation("score timeline empty"));
        }
    }
    // Fresh play : les ids score sont déterministes (`sc-<clip>`) — un
    // move survivant ferait échouer le spawn au conflit d'id. Balayage
    // des résidus ; les moves opérateur ne sont pas touchés.
    {
        let mut tl = lock_or_recover(&tl_arc);
        kill_score_moves(&sh, &mut tl, true);
    }
    spawn_score_thread(&sh, &tl_arc)?;
    // État play poussé aussi — resync des vues (remote, reload).
    let st = timeline_state(&lock_or_recover(&state.score_timeline));
    emit_ui(&state.event_sink, "score-timeline", st);
    Ok(())
}

/// Hot-swap de la partition PENDANT la lecture : remplace clips et
/// courbes au curseur vivant. `dead_clip_ids` (calculé côté frontend —
/// les clips sont `Deserialize`-only) = ids disparus ou modifiés : leurs
/// moves sont coupés net (la spec a changé — garder l'ancien move serait
/// mensonger) ; les moves des clips inchangés survivent dans `tl.active`
/// et sont hérités par le nouveau scheduler (pas de coupure audible).
/// Arrêté → équivalent à `load` en conservant le curseur.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn score_timeline_update(
    clips: Vec<ScoreClip>,
    duration_ms: u64,
    global_fx_curves: HashMap<String, Vec<ScoreKeyframe>>,
    modulation_curves: HashMap<String, Vec<ScoreKeyframe>>,
    object_curves: HashMap<usize, HashMap<String, Vec<ScoreKeyframe>>>,
    spatial_fx_curves: HashMap<String, Vec<ScoreKeyframe>>,
    osc_curves: HashMap<String, crate::commands::score::types::OscAutoLane>,
    curve_end_modes: Option<HashMap<String, crate::commands::score::types::CurveEnd>>,
    dead_clip_ids: Vec<String>,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    let sh = Shared::from_state(&state);
    let tl_arc = state.score_timeline.clone();
    let playing = {
        let mut tl = lock_or_recover(&tl_arc);
        let playing = tl.master().started_at.is_some();
        // Le thread courant meurt ≤50 ms — avant les kills pour que ses
        // derniers événements ne puissent pas re-remplir `tl.active`.
        tl.generation += 1;
        // Rebase du curseur vivant : seek_ms devient la base du prochain
        // cycle (started_at reposé au spawn). La dérivation canonique —
        // `elapsed × clock_rate` — compte le varispeed du chase TC :
        // l'addition brute perdait le facteur quand le master est slewé.
        if tl.master().started_at.is_some() {
            let pos = cursor_now_ms(&tl);
            tl.master_mut().seek_ms = pos;
        }
        let v = tl.master().seek_ms.min(duration_ms);
        tl.master_mut().seek_ms = v;
        // Kills : moves des clips morts + balayage sc-* non trackés.
        let dead: HashSet<&str> = dead_clip_ids.iter().map(String::as_str).collect();
        let kills: Vec<String> = tl
            .active
            .iter()
            .filter(|(_, am)| dead.contains(am.clip_id.as_str()))
            .map(|(id, _)| id.clone())
            .collect();
        tl.active
            .retain(|_, am| !dead.contains(am.clip_id.as_str()));
        for id in kills {
            let _ = deactivate_move_arc(&id, 0.0, true, &sh);
        }
        for id in lock_or_recover(&sh.movements)
            .keys()
            .filter(|id| id.starts_with(SCORE_MOVE_PREFIX))
            .cloned()
            .collect::<Vec<_>>()
        {
            if !tl.active.contains_key(&id) {
                let _ = deactivate_move_arc(&id, 0.0, true, &sh);
            }
        }
        // Swap du doc — mêmes tris que `load`.
        let mut sorted = clips;
        sorted.sort_by_key(|c| c.start_ms);
        for c in &mut sorted {
            for kfs in c.curves.values_mut() {
                kfs.sort_by_key(|k| k.t);
            }
        }
        let mut gfx = global_fx_curves;
        for kfs in gfx.values_mut() {
            kfs.sort_by_key(|k| k.t);
        }
        let mut mods = modulation_curves;
        for kfs in mods.values_mut() {
            kfs.sort_by_key(|k| k.t);
        }
        let mut objs = object_curves;
        for params in objs.values_mut() {
            for kfs in params.values_mut() {
                kfs.sort_by_key(|k| k.t);
            }
        }
        let mut sfx = spatial_fx_curves;
        for kfs in sfx.values_mut() {
            kfs.sort_by_key(|k| k.t);
        }
        let mut osc = osc_curves;
        for lane in osc.values_mut() {
            lane.keyframes.sort_by_key(|k| k.t);
        }
        tl.clips = sorted;
        tl.global_fx_curves = gfx;
        tl.modulation_curves = mods;
        tl.object_curves = objs;
        tl.spatial_fx_curves = sfx;
        tl.osc_curves = osc;
        tl.curve_end_modes = curve_end_modes.unwrap_or_default();
        tl.duration_ms = duration_ms;
        playing
    };
    if playing {
        spawn_score_thread(&sh, &tl_arc)?;
    }
    emit_ui(&sh.event_sink, "active-moves-update", ());
    let st = timeline_state(&lock_or_recover(&tl_arc));
    emit_ui(&sh.event_sink, "score-timeline", st);
    Ok(())
}

/// Stoppe la lecture — le stop des autres modes : les moves score
/// sont désactivés selon leurs fades et end_mode déclarés (un `hold`
/// écrit sa position tenue). Les moves opérateur ne sont pas touchés.
#[tauri::command]
pub async fn score_timeline_stop(state: State<'_, AppState>) -> Result<(), IpcError> {
    let sh = Shared::from_state(&state);
    let tl_arc = state.score_timeline.clone();
    {
        let mut tl = lock_or_recover(&tl_arc);
        tl.generation += 1;
        // Stop = transport global — TOUS les curseurs gèlent (leurs
        // threads meurent à la génération ; sans le clear ils resteraient
        // des horloges zombies dont la position rapportée dériverait).
        // Le compteur de cycle avance aussi : les fades du stop sont
        // asynchrones — sans le bump, un replay rapide dans la fenêtre
        // de fade re-tirerait les mêmes ids que les instances encore
        // mourantes (même conflit que S5-e, cf. cycle_suffix_clips).
        // Stop = pause honnête du transport : chaque curseur gèle à sa
        // position exacte (rebase avant coupure d'horloge — sans quoi la
        // position rapportée retombait au dernier locate et la reprise
        // reculait au point de play). Le cycle avance dans freeze_cursor.
        let duration_ms = tl.duration_ms;
        for c in tl.cursors.iter_mut() {
            freeze_cursor(c, duration_ms);
        }
        tl.master_mut().clock_rate = 1.0; // le slew meurt avec le transport
                                          // Stop = comme dans les autres modes : les moves que le score a
                                          // spawnés sont désactivés selon leurs fades et end_mode déclarés
                                          // (honor_end_mode — un `hold` écrit sa position tenue). Les
                                          // moves opérateur ne sont pas touchés (dual authority).
        kill_score_moves(&sh, &mut tl, false);
    }
    let st = timeline_state(&lock_or_recover(&tl_arc));
    emit_ui(&state.event_sink, "score-timeline", st);
    Ok(())
}

/// Déplace le curseur — arrêté : simple rebase. En lecture : scrub —
/// tous les moves score sont du "mauvais temps", ils sont coupés net et
/// le scheduler repart au nouveau curseur (les clips chevauchant le
/// point d'arrivée repartent avec leur offset de spanning).
#[tauri::command]
pub async fn score_timeline_seek(ms: u64, state: State<'_, AppState>) -> Result<(), IpcError> {
    let sh = Shared::from_state(&state);
    let tl_arc = state.score_timeline.clone();
    let playing = {
        let mut tl = lock_or_recover(&tl_arc);
        // Clamp à la durée — un seek hors partition n'a pas de sens.
        tl.master_mut().seek_ms = ms.min(tl.duration_ms);
        tl.master_mut().clock_rate = 1.0; // locate franc = reprise de sync fraîche
        let playing = tl.master().started_at.is_some();
        if playing {
            // Tue le thread courant AVANT les kills — sinon ses
            // derniers événements re-rempliraient `tl.active`.
            tl.generation += 1;
            kill_score_moves(&sh, &mut tl, true);
        }
        playing
    };
    if playing {
        spawn_score_thread(&sh, &tl_arc)?;
    }
    let st = timeline_state(&lock_or_recover(&tl_arc));
    emit_ui(&state.event_sink, "score-timeline", st);
    Ok(())
}

/// Rebase soft du chase TC (S4) — varispeed : change le taux d'horloge
/// du transport SANS tuer aucun move. Le curseur ne saute jamais :
/// ré-ancrage atomique (`seek_ms`/`started_at` re-posés à la position
/// courante exacte, puis `clock_rate` appliqué à la suite). La dérive
/// se résorbe progressivement — aucun événement loupé ni re-tiré, la
/// gigue réseau routinière ne massacre plus la scène. Le rebase hard
/// (`score_timeline_seek`) reste la réponse aux locates francs.
///
/// No-op à l'arrêt : le slew n'a de sens que sur un transport vivant
/// (le prochain play repart à 1.0 de toute façon).
#[tauri::command]
pub async fn score_timeline_set_rate(
    rate: f64,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    if !rate.is_finite() || !(0.5..=2.0).contains(&rate) {
        return Err(IpcError::validation(
            "score_timeline_set_rate: rate must be finite in [0.5, 2.0]",
        ));
    }
    let tl_arc = state.score_timeline.clone();
    {
        let mut tl = lock_or_recover(&tl_arc);
        if tl.master().started_at.is_none() {
            return Ok(()); // arrêté — no-op documenté
        }
        // Ré-ancrage atomique : la position courante devient la nouvelle
        // base — continuité exacte du curseur au changement de taux.
        let pos = cursor_now_ms(&tl);
        tl.master_mut().seek_ms = pos;
        tl.master_mut().started_at = Some(std::time::Instant::now());
        tl.master_mut().clock_rate = rate;
    }
    let st = timeline_state(&lock_or_recover(&tl_arc));
    emit_ui(&state.event_sink, "score-timeline", st);
    Ok(())
}

/// État de la timeline — resync UI après reload (PLAY affiché, curseur).
#[tauri::command]
pub async fn score_timeline_state(
    state: State<'_, AppState>,
) -> Result<ScoreTimelineState, IpcError> {
    Ok(timeline_state(&lock_or_recover(&state.score_timeline)))
}

/// Arme/désarme la region de boucle [start, end) — rebouclage du
/// transport (hard-wrap : les moves score du cycle sont coupés au
/// rebouclage). Live-safe : le scheduler relit `loop_region` à chaque
/// événement — un changement en lecture s'applique dès le prochain
/// événement/wrap, sans respawn ni coupure.
#[tauri::command]
pub async fn score_timeline_set_loop(
    start_ms: Option<u64>,
    end_ms: Option<u64>,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    let mut tl = lock_or_recover(&state.score_timeline);
    tl.master_mut().loop_region = match (start_ms, end_ms) {
        (Some(s), Some(e)) if e > s => Some((s, e)),
        (None, None) => None,
        _ => {
            return Err(IpcError::validation(
                "loop requires start < end (both set or neither)",
            ))
        }
    };
    let st = timeline_state(&tl);
    drop(tl);
    emit_ui(&state.event_sink, "score-timeline", st);
    Ok(())
}

// ─── PT3 — curseurs additionnels (S4 poly-temporel, option B) ───
// La partition est unique, les lectures multiples. Doctrine : le
// maître reste le seul évaluateur des courbes absolues et le seul
// chasé par le TC ; les curseurs additionnels ne tirent que les clips.
// Leurs moves sont namespacés `sc~<id>-` et l'exclusivité de lane est
// propre à chaque curseur — aucun massacre croisé.

/// Validation du taux d'un curseur — ratios musicaux larges (le canon
/// veut 0.5×/2×, les strates extrêmes restent possibles), borné pour
/// rejeter les entrées absurdes. Positif strictement : pas de reverse
/// en v1 (build_events assume le temps croissant).
fn validate_cursor_rate(rate: f64) -> Result<(), IpcError> {
    if !rate.is_finite() || !(0.05..=20.0).contains(&rate) {
        return Err(IpcError::validation(
            "cursor rate must be finite in [0.05, 20.0]",
        ));
    }
    Ok(())
}

/// Ajoute un curseur de lecture — entrée canonique : la voix nouvelle
/// entre en tête de partition (seek 0), même si le transport est déjà
/// en cours. En lecture, son thread démarre immédiatement : le curseur
/// rejoint la performance sans interrompre les autres. Retourne l'id
/// généré (`c2`, `c3`… — alphanumérique strict : le namespacing des
/// moves repose sur l'absence de tirets dans l'id).
/// Rolling mode du recorder — le transport survit à la fin du contenu
/// tant que vrai. Posé AVANT le play en mode append (le garde de la
/// partition vide le consulte) et à chaud en overdub (le scheduler le
/// relit à chaque réveil de 50 ms). Retombé, la mort naturelle reprend.
#[tauri::command]
pub async fn score_timeline_set_rolling(
    rolling: bool,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    {
        let mut tl = lock_or_recover(&state.score_timeline);
        tl.rolling = rolling;
    }
    // Resync des vues — le flag n'est pas dans le snapshot wire, mais la
    // poussée d'état réaligne les éventuels fronts déconnectés.
    let st = timeline_state(&lock_or_recover(&state.score_timeline));
    emit_ui(&state.event_sink, "score-timeline", st);
    Ok(())
}

#[tauri::command]
pub async fn score_cursor_add(
    rate: f64,
    id: Option<String>,
    state: State<'_, AppState>,
) -> Result<String, IpcError> {
    validate_cursor_rate(rate)?;
    if let Some(want) = &id {
        // Id explicite (restauration d'un arrangement sauvegardé) —
        // alphanumérique strict : le namespacing des moves (`sc~<id>-`)
        // exige l'absence de tirets, le maître est réservé.
        if want == "master"
            || want.is_empty()
            || !want.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
        {
            return Err(IpcError::validation(
                "cursor id must be alphanumeric/underscore, not 'master'",
            ));
        }
    }
    let sh = Shared::from_state(&state);
    let tl_arc = state.score_timeline.clone();
    let (new_id, spawn) = {
        let mut tl = lock_or_recover(&tl_arc);
        let id = match &id {
            Some(want) => {
                if tl.cursors.iter().any(|c| &c.id == want) {
                    return Err(IpcError::validation(format!(
                        "cursor '{want}' already exists"
                    )));
                }
                want.clone()
            }
            None => {
                // Premier N libre ≥ 2 — les ids ne sont jamais réutilisés
                // dans la même session de lecture tant que le curseur existe.
                let mut n = 2u32;
                while tl.cursors.iter().any(|c| c.id == format!("c{n}")) {
                    n += 1;
                }
                format!("c{n}")
            }
        };
        let playing = tl.master().started_at.is_some();
        tl.cursors.push(ScoreCursor {
            id: id.clone(),
            seek_ms: 0,
            started_at: if playing {
                Some(std::time::Instant::now())
            } else {
                None
            },
            clock_rate: rate,
            loop_region: None,
            generation: 0,
            cycle: 0,
        });
        let spawn = if playing {
            // Données copiées sous le même lock — spawn immédiat après.
            Some((
                tl.generation,
                id.clone(),
                tl.clips.clone(),
                tl.global_fx_curves.clone(),
                tl.modulation_curves.clone(),
                tl.object_curves.clone(),
                tl.spatial_fx_curves.clone(),
                tl.osc_curves.clone(),
                tl.curve_end_modes.clone(),
                tl.active.clone(),
            ))
        } else {
            None
        };
        (id, spawn)
    };
    if let Some((gen, id, clips, gfx, mods, objs, sfx, osc, ends, active)) = spawn {
        spawn_one_cursor(
            &sh, &tl_arc, gen, id, 0, &clips, &gfx, &mods, &objs, &sfx, &osc, &ends, &active,
        );
    }
    let st = timeline_state(&lock_or_recover(&tl_arc));
    emit_ui(&state.event_sink, "score-timeline", st);
    Ok(new_id)
}

/// Retire un curseur — ses moves namespacés sont coupés avec leur fade
/// déclaré (le retrait n'est pas un massacre : la strate s'éteint
/// musicalement). Atomique sous le lock : le thread du curseur meurt
/// à la prochaine vérification de vivacité (≤50 ms) sans pouvoir tirer
/// un dernier événement orphelin. Le maître est inamovible.
#[tauri::command]
pub async fn score_cursor_remove(id: String, state: State<'_, AppState>) -> Result<(), IpcError> {
    if id == "master" {
        return Err(IpcError::validation("the master cursor cannot be removed"));
    }
    let sh = Shared::from_state(&state);
    let tl_arc = state.score_timeline.clone();
    {
        let mut tl = lock_or_recover(&tl_arc);
        if !tl.cursors.iter().any(|c| c.id == id) {
            return Err(IpcError::validation(format!("unknown cursor '{id}'")));
        }
        // Kill AVANT le retrait, sous le même lock : tout move tiré
        // avant la mort du thread est couvert par le balayage namespacé.
        kill_cursor_moves(&sh, &mut tl, &id, false);
        tl.cursors.retain(|c| c.id != id);
    }
    let st = timeline_state(&lock_or_recover(&tl_arc));
    emit_ui(&state.event_sink, "score-timeline", st);
    Ok(())
}

/// Taux varispeed d'un curseur — ré-ancrage atomique (la position
/// courante devient la base, continuité exacte), relu en continu par
/// le thread : aucun move tué, aucun événement loupé. S'applique à
/// tout curseur — attention, le taux du maître appartient au chase TC
/// quand il est armé (le chase l'écrase à chaque correction).
#[tauri::command]
pub async fn score_cursor_set_rate(
    id: String,
    rate: f64,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    validate_cursor_rate(rate)?;
    let tl_arc = state.score_timeline.clone();
    {
        let mut tl = lock_or_recover(&tl_arc);
        let Some(c) = tl.cursors.iter_mut().find(|c| c.id == id) else {
            return Err(IpcError::validation(format!("unknown cursor '{id}'")));
        };
        if c.started_at.is_none() {
            // Arrêté : le taux est mémorisé, il s'appliquera au play.
            c.clock_rate = rate;
        } else {
            let pos = cursor_pos_ms(c);
            c.seek_ms = pos;
            c.started_at = Some(std::time::Instant::now());
            c.clock_rate = rate;
        }
    }
    let st = timeline_state(&lock_or_recover(&tl_arc));
    emit_ui(&state.event_sink, "score-timeline", st);
    Ok(())
}

/// Seek d'un curseur additionnel — repositionnement propre : SEUL son
/// thread meurt (génération propre bumpée), ses moves namespacés sont
/// coupés, son thread respawn à la position demandée. Les autres
/// curseurs — dont le maître — jouent sans la moindre interruption :
/// c'est exactement l'inverse du seek maître (locate global violent,
/// `score_timeline_seek`). Spanning identique : les clips chevauchant
/// le point d'arrivée repartent avec leur offset.
#[tauri::command]
pub async fn score_cursor_seek(
    id: String,
    ms: u64,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    if id == "master" {
        return Err(IpcError::validation(
            "master seek: use score_timeline_seek (global locate)",
        ));
    }
    let sh = Shared::from_state(&state);
    let tl_arc = state.score_timeline.clone();
    let spawn = {
        let mut tl = lock_or_recover(&tl_arc);
        if !tl.cursors.iter().any(|c| c.id == id) {
            return Err(IpcError::validation(format!("unknown cursor '{id}'")));
        }
        let playing = tl.master().started_at.is_some();
        let target = ms.min(tl.duration_ms);
        // Tue le thread du curseur AVANT les kills — sinon ses derniers
        // événements re-rempliraient `tl.active` (même garde que le
        // seek maître, à l'échelle du curseur).
        if let Some(c) = tl.cursors.iter_mut().find(|c| c.id == id) {
            c.generation += 1;
        }
        kill_cursor_moves(&sh, &mut tl, &id, true);
        if let Some(c) = tl.cursors.iter_mut().find(|c| c.id == id) {
            c.seek_ms = target;
            if playing {
                c.started_at = Some(std::time::Instant::now());
            }
        }
        if playing {
            Some((
                tl.generation,
                target,
                tl.clips.clone(),
                tl.global_fx_curves.clone(),
                tl.modulation_curves.clone(),
                tl.object_curves.clone(),
                tl.spatial_fx_curves.clone(),
                tl.osc_curves.clone(),
                tl.curve_end_modes.clone(),
                tl.active.clone(),
            ))
        } else {
            None
        }
    };
    if let Some((gen, target, clips, gfx, mods, objs, sfx, osc, ends, active)) = spawn {
        spawn_one_cursor(
            &sh, &tl_arc, gen, id, target, &clips, &gfx, &mods, &objs, &sfx, &osc, &ends, &active,
        );
    }
    let st = timeline_state(&lock_or_recover(&tl_arc));
    emit_ui(&state.event_sink, "score-timeline", st);
    Ok(())
}

/// Remplace l'arrangement de curseurs additionnels — restauration
/// d'un show (PT4) : atomique sous un lock, aucune chorégraphie
/// d'IPC. Les curseurs absents de la liste sont retirés (leurs moves
/// s'éteignent avec fade), ceux qui manquent sont créés à l'id exact
/// demandé. Les curseurs CONSERVÉS (même id dans les deux) gardent
/// thread et position — seul leur taux est ré-ancré s'il a changé :
/// recharger le même show en cours de lecture ne coupe rien.
/// Entrée en tête de partition pour les nouveaux — la position n'est
/// jamais restaurée (état de transport éphémère, doctrine PT4).
#[tauri::command]
pub async fn score_cursors_replace(
    cursors: Vec<ScoreCursorSpec>,
    state: State<'_, AppState>,
) -> Result<(), IpcError> {
    // Validation complète AVANT toute mutation — le remplacement est
    // tout-ou-rien : un arrangement invalide ne laisse pas un état
    // à moitié remplacé.
    let mut seen = std::collections::HashSet::new();
    for spec in &cursors {
        validate_cursor_rate(spec.rate)?;
        if spec.id == "master"
            || spec.id.is_empty()
            || !spec
                .id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_')
        {
            return Err(IpcError::validation(format!(
                "cursor id '{}' must be alphanumeric/underscore, not 'master'",
                spec.id
            )));
        }
        if !seen.insert(spec.id.clone()) {
            return Err(IpcError::validation(format!(
                "duplicate cursor id '{}'",
                spec.id
            )));
        }
    }
    let sh = Shared::from_state(&state);
    let tl_arc = state.score_timeline.clone();
    let mut spawns: Vec<String> = Vec::new();
    {
        let mut tl = lock_or_recover(&tl_arc);
        let playing = tl.master().started_at.is_some();
        // Retraits — kill namespacé avec fade sous le même lock.
        let removed: Vec<String> = tl
            .cursors
            .iter()
            .filter(|c| c.id != "master" && !cursors.iter().any(|s| s.id == c.id))
            .map(|c| c.id.clone())
            .collect();
        for id in &removed {
            kill_cursor_moves(&sh, &mut tl, id, false);
        }
        tl.cursors
            .retain(|c| c.id == "master" || cursors.iter().any(|s| s.id == c.id));
        // Ajouts + retaux des conservés.
        for spec in &cursors {
            if let Some(c) = tl.cursors.iter_mut().find(|c| c.id == spec.id) {
                // Conservé — ré-ancrage atomique du taux si changé
                // (même mécanique que score_cursor_set_rate).
                if (c.clock_rate - spec.rate).abs() > 1e-9 {
                    if c.started_at.is_some() {
                        let pos = cursor_pos_ms(c);
                        c.seek_ms = pos;
                        c.started_at = Some(std::time::Instant::now());
                    }
                    c.clock_rate = spec.rate;
                }
            } else {
                tl.cursors.push(ScoreCursor {
                    id: spec.id.clone(),
                    seek_ms: 0,
                    started_at: if playing {
                        Some(std::time::Instant::now())
                    } else {
                        None
                    },
                    clock_rate: spec.rate,
                    loop_region: None,
                    generation: 0,
                    cycle: 0,
                });
                if playing {
                    spawns.push(spec.id.clone());
                }
            }
        }
    }
    // Spawns live des nouveaux — hors du lock, données relues fraîches.
    if !spawns.is_empty() {
        let (gen, clips, gfx, mods, objs, sfx, osc, ends, active) = {
            let tl = lock_or_recover(&tl_arc);
            (
                tl.generation,
                tl.clips.clone(),
                tl.global_fx_curves.clone(),
                tl.modulation_curves.clone(),
                tl.object_curves.clone(),
                tl.spatial_fx_curves.clone(),
                tl.osc_curves.clone(),
                tl.curve_end_modes.clone(),
                tl.active.clone(),
            )
        };
        for id in spawns {
            spawn_one_cursor(
                &sh, &tl_arc, gen, id, 0, &clips, &gfx, &mods, &objs, &sfx, &osc, &ends, &active,
            );
        }
    }
    let st = timeline_state(&lock_or_recover(&tl_arc));
    emit_ui(&state.event_sink, "score-timeline", st);
    Ok(())
}

/// Spec wire d'un curseur à la restauration — id exact + taux (les
/// positions sont du transport, jamais restaurées).
#[derive(Debug, Clone, serde::Deserialize)]
pub struct ScoreCursorSpec {
    pub id: String,
    pub rate: f64,
}
