//! Commandes CLI : sampling, perf stats, templates

use crate::cli_state;
use crate::graph_presets;

use super::helpers::parse_args;

pub fn cmd_sample(args: &[&str]) -> Result<String, String> {
    let opts = parse_args(args);
    let move_id = opts
        .get("move")
        .ok_or("Usage: sample --move <id> [--obj 0] [--samples 50] [--duration 4]")?;

    let object_index: usize = opts.get("obj").and_then(|s| s.parse().ok()).unwrap_or(0);
    let n_samples: usize = opts
        .get("samples")
        .and_then(|s| s.parse().ok())
        .unwrap_or(50);
    let duration: f64 = opts
        .get("duration")
        .and_then(|s| s.parse().ok())
        .unwrap_or(4.0);

    let state = cli_state::state();
    let movements = state
        .shared
        .movements
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let movement = movements
        .get(move_id)
        .or_else(|| {
            // Recherche case-insensitive
            let lower = move_id.to_lowercase();
            movements
                .iter()
                .find(|(k, _)| k.to_lowercase() == lower)
                .map(|(_, v)| v)
        })
        .ok_or_else(|| {
            format!("Move '{move_id}' not found. Use 'list-moves' to see active moves.")
        })?;

    let raw_samples =
        movement
            .runtime
            .sample_trajectory(object_index, n_samples.max(2), duration.max(0.1));
    drop(movements);

    // Appliquer le post-process global
    let mr = state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let samples = mr.apply_post_process_to_samples(raw_samples, object_index);

    // Format: t, x, y, z (CSV)
    let mut out =
        format!("# move={move_id} obj={object_index} samples={n_samples} duration={duration}s\n");
    out.push_str("# t, x, y, z\n");
    for (t, x, y, z) in &samples {
        out.push_str(&format!("{t:.3}, {x:.6}, {y:.6}, {z:.6}\n"));
    }

    // Stats rapides
    if !samples.is_empty() {
        let xs: Vec<f64> = samples.iter().map(|s| s.1).collect();
        let ys: Vec<f64> = samples.iter().map(|s| s.2).collect();
        let zs: Vec<f64> = samples.iter().map(|s| s.3).collect();
        let x_range = xs.iter().cloned().fold(f64::NEG_INFINITY, f64::max)
            - xs.iter().cloned().fold(f64::INFINITY, f64::min);
        let y_range = ys.iter().cloned().fold(f64::NEG_INFINITY, f64::max)
            - ys.iter().cloned().fold(f64::INFINITY, f64::min);
        let z_range = zs.iter().cloned().fold(f64::NEG_INFINITY, f64::max)
            - zs.iter().cloned().fold(f64::INFINITY, f64::min);
        out.push_str(&format!(
            "# range: x=[{x_range:.3}], y=[{y_range:.3}], z=[{z_range:.3}]\n"
        ));
    }

    Ok(out)
}

pub fn cmd_perf(_args: &[&str]) -> Result<String, String> {
    let state = cli_state::state();
    let merge_rt = state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let stats = merge_rt.get_perf_stats();

    let movements = state
        .shared
        .movements
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let lock_pct = if stats.merge_frame_us > 0.0 {
        stats.merge_lock_us / stats.merge_frame_us * 100.0
    } else {
        0.0
    };
    let out = format!(
        "MergeRuntime:\n  fps: {:.1}\n  osc_rate: {:.1}\n  latency_ms: {:.2}\n  cpu_percent: {:.1}\n  osc_suspended: {}\n  merge_frame_us: {:.0}\n  merge_lock_us: {:.1} ({:.1}% of frame)\n  active_moves: {}\n  osc_ids: {}\n",
        stats.fps,
        stats.osc_rate,
        stats.latency_ms,
        stats.cpu_percent,
        stats.osc_suspended,
        stats.merge_frame_us,
        stats.merge_lock_us,
        lock_pct,
        movements.len(),
        merge_rt.osc_ids().len()
    );
    Ok(out)
}

pub fn cmd_templates(_args: &[&str]) -> Result<String, String> {
    let templates = graph_presets::list_templates();
    let mut out = format!("{:<15} {}\n", "Template", "Description");
    out.push_str(&"─".repeat(50));
    out.push('\n');
    for (id, desc) in &templates {
        out.push_str(&format!("{id:<15} {desc}\n"));
    }
    Ok(out)
}

/// Positions live émises — dernière position connue par objet (canonique
/// pré-pp, manuelles incluses). Usage: positions [--obj N]
/// Sert à la validation end-to-end des comportements en flux (follow,
/// throws, zones) — ce que `sample` (trajectoire offline) ne voit pas.
pub fn cmd_positions(args: &[&str]) -> Result<String, String> {
    let opts = parse_args(args);
    let state = cli_state::state();
    let mr = state
        .shared
        .merge_runtime
        .lock()
        .unwrap_or_else(|e| e.into_inner());

    if let Some(o) = opts.get("obj") {
        let obj: usize = o.parse().map_err(|_| format!("obj '{o}' invalide"))?;
        return match mr.last_position(obj) {
            Some(p) => Ok(format!("obj {obj}: {:.4} {:.4} {:.4}", p[0], p[1], p[2])),
            None => Err(format!("obj {obj} — aucune position connue")),
        };
    }

    let handle = mr.last_positions_handle();
    let map = handle.read().unwrap_or_else(|e| e.into_inner());
    if map.is_empty() {
        return Ok("# aucune position émise".to_string());
    }
    let mut keys: Vec<usize> = map.keys().copied().collect();
    keys.sort_unstable();
    let mut out = String::new();
    for k in keys {
        let p = map[&k];
        out.push_str(&format!("obj {k}: {:.4} {:.4} {:.4}\n", p[0], p[1], p[2]));
    }
    Ok(out.trim_end().to_string())
}

/// Attend N secondes — scripting de validations temporelles (follow,
/// fades, zones) : le temps réel est l'ingrédient que `;` ne séquence pas.
/// Usage: wait 1.5
pub fn cmd_wait(args: &[&str]) -> Result<String, String> {
    let secs: f64 = args
        .first()
        .and_then(|s| s.parse().ok())
        .ok_or("Usage: wait <seconds>")?;
    std::thread::sleep(std::time::Duration::from_secs_f64(secs.max(0.0)));
    Ok(format!("waited {secs}s"))
}
