use crate::merge_runtime::helpers::merge_positions;
use crate::merge_runtime::move_state::{MergeStrategy, MoveState};
use crate::merge_runtime::MergeRuntime;
use crate::osc_sender::{OscProfile, OscSender};
use crate::position_buffer::PositionBuffer;
use std::sync::Arc;

/// Compile un graph signal minimal `SignalConst → SignalOut` — le delta
/// `value * amount` s'applique à la macro `target` à chaque frame.
fn const_signal_fn(target: &str, value: f64, amount: f64) -> crate::signal_compiler::SignalFn {
    let mut g = crate::graph::Graph::new();
    let c = crate::graph::Node::with_params(
        crate::graph::NodeType::SignalConst,
        serde_json::json!({"value": value}),
    );
    let out = crate::graph::Node::with_params(
        crate::graph::NodeType::SignalOut,
        serde_json::json!({"target": target, "amount": amount}),
    );
    g.add_node(c.clone());
    g.add_node(out.clone());
    g.add_edge(crate::graph::Edge {
        from: c.id,
        to: out.id,
        from_port: "out".to_string(),
        to_port: "signal".to_string(),
    });
    crate::signal_compiler::compile_signal_graph(&g).expect("signal graph compiles")
}

#[test]
fn sample_post_processor_is_detached_from_merge_and_swap() {
    let runtime = Arc::new(std::sync::Mutex::new(
        MergeRuntime::new("127.0.0.1".into(), 8000, OscSender::default(), 60.0).unwrap(),
    ));
    let weak = Arc::downgrade(&runtime);
    runtime
        .lock()
        .unwrap()
        .swap_post_process_fn(Box::new(move |_, positions| {
            let runtime = weak.upgrade().unwrap();
            let merge = runtime
                .try_lock()
                .expect("sampling must release merge_runtime");
            assert!(merge.post_process_fn.try_write().is_ok());
            positions.into_iter().map(|(i, p)| (i, p * 2.0)).collect()
        }));
    let post_process = runtime.lock().unwrap().sample_post_processor();
    runtime
        .lock()
        .unwrap()
        .swap_post_process_fn(Box::new(|_, positions| positions));
    assert_eq!(
        post_process(vec![(0.0, 1.0, 2.0, 3.0)], 7),
        vec![(0.0, 2.0, 4.0, 6.0)]
    );
    assert!(post_process(Vec::new(), 7).is_empty());
}

#[test]
fn test_merge_override() {
    let move_a = (
        "a".to_string(),
        1.0,
        1.0,
        0,
        vec![
            (0, nalgebra::Vector3::new(1.0, 0.0, 0.0)),
            (1, nalgebra::Vector3::new(2.0, 0.0, 0.0)),
        ],
    );
    let move_b = (
        "b".to_string(),
        0.5,
        1.0,
        0,
        vec![
            (0, nalgebra::Vector3::new(10.0, 0.0, 0.0)),
            (1, nalgebra::Vector3::new(20.0, 0.0, 0.0)),
        ],
    );
    let merged = merge_positions(&[move_a, move_b], MergeStrategy::Override);
    // Override : fade le plus élevé gagne → move_a (fade 1.0)
    assert!((merged[0].1.x - 1.0).abs() < 1e-10);
    assert!((merged[1].1.x - 2.0).abs() < 1e-10);
}

#[test]
fn test_merge_crossfade() {
    let move_a = (
        "a".to_string(),
        1.0,
        1.0,
        0,
        vec![(0, nalgebra::Vector3::new(0.0, 0.0, 0.0))],
    );
    let move_b = (
        "b".to_string(),
        1.0,
        1.0,
        0,
        vec![(0, nalgebra::Vector3::new(10.0, 0.0, 0.0))],
    );
    let merged = merge_positions(&[move_a, move_b], MergeStrategy::Crossfade);
    // Crossfade : moyenne pondérée → (0 + 10) / 2 = 5
    assert!((merged[0].1.x - 5.0).abs() < 1e-10);
}

#[test]
fn test_merge_single_move() {
    let move_a = (
        "a".to_string(),
        1.0,
        1.0,
        0,
        vec![(0, nalgebra::Vector3::new(1.0, 2.0, 3.0))],
    );
    let merged = merge_positions(&[move_a], MergeStrategy::Override);
    assert_eq!(merged.len(), 1);
    assert!((merged[0].1.x - 1.0).abs() < 1e-10);
}

#[test]
fn test_merge_empty() {
    let merged = merge_positions(&[], MergeStrategy::Override);
    // When no moves are active, merge_positions returns empty (no OSC output)
    assert_eq!(merged.len(), 0);
}

#[test]
fn test_merge_disjoint_tracks() {
    // Move A contrôle tracks [0, 1, 2] (positions locales 0,1,2)
    // Move B contrôle tracks [3, 4, 5] (positions locales 0,1,2 → remappées en 3,4,5)
    // Après remapping, le merge ne doit pas écraser les positions de A avec celles de B
    let move_a = (
        "a".to_string(),
        1.0,
        1.0,
        0,
        vec![
            (0, nalgebra::Vector3::new(1.0, 0.0, 0.0)),
            (1, nalgebra::Vector3::new(2.0, 0.0, 0.0)),
            (2, nalgebra::Vector3::new(3.0, 0.0, 0.0)),
        ],
    );
    // Move B avec indices déjà remappés (3,4,5)
    let move_b = (
        "b".to_string(),
        1.0,
        1.0,
        0,
        vec![
            (3, nalgebra::Vector3::new(10.0, 0.0, 0.0)),
            (4, nalgebra::Vector3::new(20.0, 0.0, 0.0)),
            (5, nalgebra::Vector3::new(30.0, 0.0, 0.0)),
        ],
    );
    let merged = merge_positions(&[move_a, move_b], MergeStrategy::Override);
    assert_eq!(merged.len(), 6);
    // Tracks 0-2 : move A
    assert!((merged[0].1.x - 1.0).abs() < 1e-10);
    assert!((merged[1].1.x - 2.0).abs() < 1e-10);
    assert!((merged[2].1.x - 3.0).abs() < 1e-10);
    // Tracks 3-5 : move B
    assert!((merged[3].1.x - 10.0).abs() < 1e-10);
    assert!((merged[4].1.x - 20.0).abs() < 1e-10);
    assert!((merged[5].1.x - 30.0).abs() < 1e-10);
}

#[test]
fn test_merge_priority() {
    // Move A : priority 1, position x=1
    // Move B : priority 5, position x=99
    // → B doit gagner malgré un fade plus faible
    let move_a = (
        "a".to_string(),
        1.0,
        1.0,
        1,
        vec![(0, nalgebra::Vector3::new(1.0, 0.0, 0.0))],
    );
    let move_b = (
        "b".to_string(),
        0.1,
        1.0,
        5,
        vec![(0, nalgebra::Vector3::new(99.0, 0.0, 0.0))],
    );
    let merged = merge_positions(&[move_a, move_b], MergeStrategy::Priority);
    // Priority : B (priority 5) gagne sur A (priority 1) même si fade de B est plus faible
    assert!((merged[0].1.x - 99.0).abs() < 1e-10);
}

#[test]
fn test_merge_priority_tiebreak_by_fade() {
    // Deux moves même priorité : le fade le plus élevé gagne
    let move_a = (
        "a".to_string(),
        1.0,
        1.0,
        5,
        vec![(0, nalgebra::Vector3::new(1.0, 0.0, 0.0))],
    );
    let move_b = (
        "b".to_string(),
        0.5,
        1.0,
        5,
        vec![(0, nalgebra::Vector3::new(99.0, 0.0, 0.0))],
    );
    let merged = merge_positions(&[move_a, move_b], MergeStrategy::Priority);
    // Même priorité → tiebreak par fade → A (fade 1.0) gagne
    assert!((merged[0].1.x - 1.0).abs() < 1e-10);
}

#[test]
fn test_move_state_fade_in() {
    let mut state = MoveState::new(vec![1], vec![0], false);
    state.start_fade_in(1.0);
    let fade = state.update_fade(0.5);
    assert!((fade - 0.5).abs() < 1e-10);
    let fade = state.update_fade(0.5);
    assert!((fade - 1.0).abs() < 1e-10);
}

#[test]
fn test_move_state_fade_out() {
    let mut state = MoveState::new(vec![1], vec![0], false);
    state.start_fade_out(1.0);
    let fade = state.update_fade(0.5);
    assert!((fade - 0.5).abs() < 1e-10);
    assert!(state.is_active);
    let fade = state.update_fade(0.5);
    assert!((fade - 0.0).abs() < 1e-10);
    assert!(!state.is_active);
}

#[test]
fn test_merge_runtime_creation() {
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0);
    assert!(rt.is_ok());
    let rt = rt.unwrap();
    assert!(!rt.is_running());
}

#[test]
fn test_register_unregister_move() {
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let buffer = Arc::new(PositionBuffer::new());
    rt.register_move(
        "move1".to_string(),
        buffer,
        vec![1, 2],
        vec![0, 1],
        false,
        crate::EndMode::default(),
    );
    assert_eq!(rt.active_moves.read().unwrap().len(), 1);
    rt.unregister_move("move1");
    assert_eq!(rt.active_moves.read().unwrap().len(), 0);
}

#[test]
fn test_post_process_world_space_pivots() {
    // Les positions en entrée du post-process sont WORLD-SPACE (transform
    // per-move déjà appliqué par le worker). L'origin globale est un PIVOT
    // pour les transforms — plus une translation ajoutée à la fin.
    use crate::merge_runtime::helpers::default_post_process_fn;
    use crate::runtime::PostProcessContext;
    use crate::MacroState;
    use std::collections::HashMap;

    let macros = MacroState::new();
    macros.set_scale(2.0);
    let audio_state = crate::audio::AudioState::default();
    let track_positions: HashMap<u32, [f64; 3]> = HashMap::new();
    let manual_positions: HashMap<usize, [f64; 3]> = HashMap::new();
    let track_depths: Vec<f64> = Vec::new();
    let origin = nalgebra::Vector3::new(10.0, 0.0, 0.0);

    let ctx = PostProcessContext {
        t: 0.0,
        macros: &macros,
        base_macros: &macros,
        audio_state: &audio_state,
        track_positions: &track_positions,
        manual_positions: &manual_positions,
        origin,
        track_depths: &track_depths,
    };

    let pp = default_post_process_fn();
    // World pos (12, 0, 0) — à distance 2 de l'origin → scale 2 → distance 4
    let out = pp(&ctx, vec![(0, nalgebra::Vector3::new(12.0, 0.0, 0.0))]);
    assert!(
        (out[0].1.x - 14.0).abs() < 1e-9,
        "scale autour de l'origin: x={} attendu 14",
        out[0].1.x
    );

    // Identité : une position monde passe inchangée (PAS de +origin)
    let macros_id = MacroState::new();
    let ctx_id = PostProcessContext {
        macros: &macros_id,
        ..ctx
    };
    let out = pp(&ctx_id, vec![(0, nalgebra::Vector3::new(3.0, 4.0, 5.0))]);
    assert!(
        (out[0].1 - nalgebra::Vector3::new(3.0, 4.0, 5.0)).norm() < 1e-9,
        "identité: {:?}",
        out[0].1
    );
}

#[test]
fn test_manual_positions_ignore_signal_deltas() {
    // Une position manuelle/gelée (park, attention, hold, tape) ne doit pas
    // dériver sous les deltas du signal graph — sinon aucun gel ne gèle.
    use crate::merge_runtime::helpers::default_post_process_fn;
    use crate::runtime::PostProcessContext;
    use crate::MacroState;
    use std::collections::HashMap;

    let base = MacroState::new();
    // eff = base + delta de rotation (comme produit par macro_with_deltas)
    let eff = MacroState::new();
    eff.set_rotation(45.0, 0.0, 0.0);

    let audio_state = crate::audio::AudioState::default();
    let track_positions: HashMap<u32, [f64; 3]> = HashMap::new();
    let mut manual_positions: HashMap<usize, [f64; 3]> = HashMap::new();
    manual_positions.insert(0, [1.0, 0.0, 0.0]); // obj 0 gelé
    let track_depths: Vec<f64> = Vec::new();
    let origin = nalgebra::Vector3::zeros();

    let ctx = PostProcessContext {
        t: 0.0,
        macros: &eff,
        base_macros: &base,
        audio_state: &audio_state,
        track_positions: &track_positions,
        manual_positions: &manual_positions,
        origin,
        track_depths: &track_depths,
    };
    let pp = default_post_process_fn();
    let out = pp(
        &ctx,
        vec![
            (0, nalgebra::Vector3::new(9.0, 9.0, 9.0)), // move pos ignorée
            (1, nalgebra::Vector3::new(1.0, 0.0, 0.0)), // move pos → delta
        ],
    );
    // obj 0 (manuel) : position inchangée — pas de rotation delta
    assert!(
        (out[0].1 - nalgebra::Vector3::new(1.0, 0.0, 0.0)).norm() < 1e-9,
        "manuel gelé sous delta: {:?}",
        out[0].1
    );
    // obj 1 (move) : le delta s'applique — yaw 45°
    assert!(
        (out[1].1 - nalgebra::Vector3::new(1.0, 0.0, 0.0)).norm() > 0.1,
        "move doit subir le delta: {:?}",
        out[1].1
    );
}

/// Sink de test qui échoue sur chaque envoi — vérifie que les erreurs
/// remontent dans osc_error_rate (sinon un renderer down est invisible).
struct FailSink;
impl crate::position_sink::PositionSink for FailSink {
    fn send_state(
        &mut self,
        _object_id: u32,
        _position: nalgebra::Vector3<f64>,
        _channels: Option<&crate::osc_sender::SpatialChannels>,
    ) -> crate::position_sink::SendReport {
        crate::position_sink::SendReport {
            sent: 0,
            errors: 1,
            refused: 0,
        }
    }
    fn describe(&self) -> String {
        "fail://test".to_string()
    }
}

#[test]
fn test_failing_sink_surfaces_osc_error_rate() {
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    rt.set_sink(Box::new(FailSink));
    // La liste osc_ids GLOBALE doit contenir l'id — sinon le merge ne
    // résout pas le track_index et n'appelle jamais le sink.
    rt.set_osc_ids(vec![1]);

    let buffer = Arc::new(PositionBuffer::new());
    buffer.write(vec![(0, nalgebra::Vector3::new(1.0, 0.0, 0.0))]);
    let writer = {
        let b = buffer.clone();
        std::thread::spawn(move || {
            for _ in 0..120 {
                b.write(vec![(0, nalgebra::Vector3::new(1.0, 0.0, 0.0))]);
                std::thread::sleep(std::time::Duration::from_millis(8));
            }
        })
    };
    rt.register_move(
        "m1".to_string(),
        buffer,
        vec![1],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    rt.start().unwrap();
    // Perf stats ne se rafraîchissent que toutes les ~500 ms.
    std::thread::sleep(std::time::Duration::from_millis(900));
    rt.stop();
    writer.join().unwrap();

    let stats = rt.get_perf_stats();
    assert!(
        stats.osc_error_rate > 0.0,
        "les échecs du sink doivent remonter dans osc_error_rate"
    );
}

#[test]
fn test_thread_died_marks_liveness() {
    // Un panic dans le post-process doit tuer le thread de façon OBSERVABLE :
    // thread_died=true + running=false — sinon blackout OSC silencieux.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    rt.swap_post_process_fn(Box::new(|_ctx, _positions| {
        panic!("injected post-process panic");
    }));

    let buffer = Arc::new(PositionBuffer::new());
    buffer.write(vec![(0, nalgebra::Vector3::new(1.0, 0.0, 0.0))]);
    let writer = {
        let b = buffer.clone();
        std::thread::spawn(move || {
            for _ in 0..60 {
                b.write(vec![(0, nalgebra::Vector3::new(1.0, 0.0, 0.0))]);
                std::thread::sleep(std::time::Duration::from_millis(8));
            }
        })
    };
    rt.register_move(
        "m1".to_string(),
        buffer,
        vec![1],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    rt.start().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(300));
    writer.join().unwrap();

    assert!(
        rt.thread_died(),
        "le panic contenu doit marquer thread_died"
    );
    assert!(!rt.is_running(), "le thread mort ne doit plus dire running");
    rt.stop();
}

#[test]
fn test_fresh_move_survives_stale_grace() {
    // Un move fraîchement enregistré dont le premier write tarde ne doit PAS
    // être retiré à la limite normale (30 frames ≈ 0.5 s) — grace étendue.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let buffer = Arc::new(PositionBuffer::new()); // jamais écrit dans le test
    rt.register_move(
        "fresh".to_string(),
        buffer,
        vec![1],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    rt.start().unwrap();
    // ~70 frames à 60 FPS — dépasse largement l'ancienne limite de 30.
    std::thread::sleep(std::time::Duration::from_millis(1200));
    rt.stop();
    assert!(
        rt.has_move("fresh"),
        "un move frais (jamais écrit) doit survivre à la grace période"
    );
}

#[test]
fn test_stale_kill_publishes_id_and_buffer() {
    // Audit C5 : un move dont le worker est mort (buffer gelé après une
    // première écriture) doit être retiré ET publié dans la file
    // stale_kill — le superviseur backend en a besoin pour arrêter le
    // thread worker (sinon zombie CPU à 100 %).
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 300.0).unwrap();
    let buffer = Arc::new(PositionBuffer::new());
    // Une première écriture pour sortir de la grace "fresh" — puis gel.
    buffer.write(vec![(0, nalgebra::Vector3::new(1.0, 0.0, 0.0))]);
    rt.register_move(
        "zombie".to_string(),
        buffer.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    rt.start().unwrap();

    // 30 frames stale à 300 FPS ≈ 100 ms — on poll jusqu'à 3 s.
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
    let kills = loop {
        let k = rt.drain_stale_kills();
        if !k.is_empty() {
            break k;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "stale-kill jamais publié"
        );
        std::thread::sleep(std::time::Duration::from_millis(50));
    };
    rt.stop();

    assert_eq!(kills.len(), 1);
    assert_eq!(kills[0].0, "zombie");
    // L'Arc publié est le buffer du move — le superviseur fera ptr_eq
    // contre le runtime pour ne pas tuer un id réutilisé.
    assert!(Arc::ptr_eq(&kills[0].1, &buffer));
    assert!(
        !rt.has_move("zombie"),
        "le move stale doit être retiré du merge"
    );
    assert!(
        rt.drain_stale_kills().is_empty(),
        "la file doit être drainée"
    );
}

/// Sink de test qui capture la dernière position reçue par object_id.
#[derive(Clone)]
struct CaptureSink(Arc<std::sync::Mutex<std::collections::HashMap<u32, nalgebra::Vector3<f64>>>>);
impl crate::position_sink::PositionSink for CaptureSink {
    fn send_state(
        &mut self,
        object_id: u32,
        position: nalgebra::Vector3<f64>,
        _channels: Option<&crate::osc_sender::SpatialChannels>,
    ) -> crate::position_sink::SendReport {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(object_id, position);
        crate::position_sink::SendReport {
            sent: 1,
            errors: 0,
            refused: 0,
        }
    }
    fn describe(&self) -> String {
        "capture://test".to_string()
    }
}

/// Écrit en continu dans un buffer — imite un worker vivant (sinon le
/// stale-kill retire le move en 30 frames).
fn spawn_writer(
    buffer: &Arc<PositionBuffer>,
    idx: usize,
    pos: nalgebra::Vector3<f64>,
    frames: usize,
) -> std::thread::JoinHandle<()> {
    let b = buffer.clone();
    std::thread::spawn(move || {
        for _ in 0..frames {
            b.write(vec![(idx, pos)]);
            std::thread::sleep(std::time::Duration::from_millis(4));
        }
    })
}

#[test]
fn test_signal_fn_eval_and_hot_swap() {
    // swap_signal_fn installe le graph ; eval_signal_deltas l'expose hors
    // boucle (diagnostic) ; empty_signal_fn reset proprement.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();

    assert!(rt.eval_signal_deltas(0.0, 1.0 / 60.0).is_empty());

    rt.swap_signal_fn(const_signal_fn("yaw", 10.0, 2.0));
    let d = rt.eval_signal_deltas(0.0, 1.0 / 60.0);
    assert!((d.get("yaw").copied().unwrap_or(0.0) - 20.0).abs() < 1e-9);

    // Reset — un cue/update sans graph ne doit pas laisser la modulation.
    rt.swap_signal_fn(crate::signal_compiler::empty_signal_fn());
    assert!(rt.eval_signal_deltas(0.0, 1.0 / 60.0).is_empty());
}

#[test]
fn test_signal_osc_reads_score_modulation_source() {
    // Chaîne score MODULATION e2e : la lane écrit `name → [v]` dans la
    // map OSC via `osc_values_source()` (même handle que le receiver) ;
    // SignalOsc(name) la lit → SignalMap → SignalOut produit le delta.
    // Sans ce test, une régression du handle externe casserait la
    // modulation du score en silence (map vide → 0 partout).
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();

    // SignalOsc("/score/energy") → SignalMap(0..1 → -0.5..0.5) →
    // SignalOut("scale", amount 1) — la valeur score devient un delta
    // de macro global.
    let mut g = crate::graph::Graph::new();
    let osc = crate::graph::Node::with_params(
        crate::graph::NodeType::SignalOsc,
        serde_json::json!({"name": "/score/energy", "index": 0}),
    );
    let map = crate::graph::Node::with_params(
        crate::graph::NodeType::SignalMap,
        serde_json::json!({"in_min": 0.0, "in_max": 1.0, "out_min": -0.5, "out_max": 0.5}),
    );
    let out = crate::graph::Node::with_params(
        crate::graph::NodeType::SignalOut,
        serde_json::json!({"target": "scale", "amount": 1.0}),
    );
    g.add_node(osc.clone());
    g.add_node(map.clone());
    g.add_node(out.clone());
    g.add_edge(crate::graph::Edge {
        from: osc.id,
        to: map.id,
        from_port: "out".to_string(),
        to_port: "signal".to_string(),
    });
    g.add_edge(crate::graph::Edge {
        from: map.id,
        to: out.id,
        from_port: "out".to_string(),
        to_port: "signal".to_string(),
    });
    rt.swap_signal_fn(crate::signal_compiler::compile_signal_graph(&g).unwrap());

    // Écriture type `eval_curves` (score.rs) : nom → [v] dans la map.
    let source = rt.osc_values_source();
    let map_handle = source.read().unwrap().clone();
    map_handle
        .lock()
        .unwrap()
        .insert("/score/energy".to_string(), vec![0.8]);

    // 0.8 → map : -0.5 + 0.8·(0.5-(-0.5))/(1-0) = 0.3 → delta scale.
    let d = rt.eval_signal_deltas(0.0, 1.0 / 60.0);
    assert!((d.get("scale").copied().unwrap_or(0.0) - 0.3).abs() < 1e-9);

    // Score à 0 → 0 → map : -0.5 (in_min → out_min) — la valeur
    // écrite est relue à chaque eval, pas de hold.
    map_handle
        .lock()
        .unwrap()
        .insert("/score/energy".to_string(), vec![0.0]);
    let d = rt.eval_signal_deltas(0.0, 1.0 / 60.0);
    assert!((d.get("scale").copied().unwrap_or(0.0) + 0.5).abs() < 1e-9);
}

#[test]
fn test_signal_deltas_reach_sink_e2e() {
    // End-to-end : un delta `scale +1` du graph signal doit doubler les
    // positions en sortie du merge (scale effective = base 1 + delta 1).
    // Le transform est lu via le clone effectif — la macro de base reste 1.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1]);
    rt.swap_signal_fn(const_signal_fn("scale", 1.0, 1.0));

    let b = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    let w = spawn_writer(&b, 0, nalgebra::Vector3::new(2.0, 0.0, 0.0), 150);
    rt.start().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(500));
    rt.stop();
    w.join().unwrap();

    let map = captured.lock().unwrap_or_else(|e| e.into_inner());
    let pos = map.get(&1).copied().expect("aucune position capturée");
    assert!(
        (pos.x - 4.0).abs() < 1e-6,
        "delta scale +1 → position doublée (2→4): {pos:?}"
    );
    assert!(
        (rt.macros().get_scale() - 1.0).abs() < 1e-9,
        "la macro de base ne doit JAMAIS être mutée par le signal graph"
    );
}

#[test]
fn test_moveref_selects_single_move_positions() {
    // Audit T2 : MoveRef.move_id doit filtrer la source du post-process.
    // Deux moves actifs, move_ref = "m2" → seul le track de m2 émet.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1, 2]);
    rt.set_move_ref(Some("m2".to_string()));

    let b1 = Arc::new(PositionBuffer::new());
    let b2 = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b1.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    rt.register_move(
        "m2".to_string(),
        b2.clone(),
        vec![2],
        vec![1],
        false,
        crate::EndMode::default(),
    );
    let w1 = spawn_writer(&b1, 0, nalgebra::Vector3::new(1.0, 0.0, 0.0), 150);
    let w2 = spawn_writer(&b2, 0, nalgebra::Vector3::new(9.0, 9.0, 9.0), 150);
    rt.start().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(500));
    rt.stop();
    w1.join().unwrap();
    w2.join().unwrap();

    let map = captured.lock().unwrap_or_else(|e| e.into_inner());
    assert!(
        !map.contains_key(&1),
        "le track de m1 ne doit pas émettre quand MoveRef=m2: {map:?}"
    );
    assert_eq!(
        map.get(&2).copied(),
        Some(nalgebra::Vector3::new(9.0, 9.0, 9.0)),
        "seul le track de m2 doit émettre sa position: {map:?}"
    );
}

#[test]
fn test_barycenter_recomputes_pivot() {
    // Audit T2 : le node Barycenter recalcule l'origin = isobarycentre
    // des track_positions chaque frame. Avec scale=2 macro : pos (4,0,0)
    // pivotée autour de (3,0,0) → (5,0,0) ; autour de l'origin fixe
    // (0,0,0) → (8,0,0) — le test distingue les deux.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1]);
    rt.set_track_positions({
        let mut m = std::collections::HashMap::new();
        m.insert(1u32, [2.0, 0.0, 0.0]);
        m.insert(2u32, [4.0, 0.0, 0.0]);
        m
    });
    rt.macros().set_scale(2.0);
    // Barycenter dans la chaîne compilée : les transforms qui le suivent
    // pivotent autour de l'isobarycentre des track_positions.
    let mut g = crate::graph::Graph::new();
    let (m, b, s, o) = (
        crate::graph::Node::new(crate::graph::NodeType::Merge),
        crate::graph::Node::new(crate::graph::NodeType::Barycenter),
        crate::graph::Node::new(crate::graph::NodeType::Scale),
        crate::graph::Node::new(crate::graph::NodeType::Output),
    );
    let (m_id, b_id, s_id, o_id) = (m.id, b.id, s.id, o.id);
    for n in [m, b, s, o] {
        g.add_node(n);
    }
    for (f, t) in [(m_id, b_id), (b_id, s_id), (s_id, o_id)] {
        g.add_edge(crate::graph::Edge {
            from: f,
            to: t,
            from_port: "out".to_string(),
            to_port: "in".to_string(),
        });
    }
    let pp = crate::post_process_compiler::compile_post_process(
        crate::post_process_compiler::PostProcessCompileParams {
            graph: g,
            macros: rt.macros(),
        },
    )
    .unwrap();
    rt.swap_post_process_fn(pp);

    let b = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    let w = spawn_writer(&b, 0, nalgebra::Vector3::new(4.0, 0.0, 0.0), 150);
    rt.start().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(500));
    rt.stop();
    w.join().unwrap();

    let map = captured.lock().unwrap_or_else(|e| e.into_inner());
    let pos = map.get(&1).copied().expect("aucune position capturée");
    // pivot = isobarycentre (3,0,0) : 3 + (4-3)*2 = 5
    assert!(
        (pos.x - 5.0).abs() < 1e-6,
        "barycenter doit pivoter autour de (3,0,0): {pos:?}"
    );
}

/// Bench de charge du merge : 8 moves × 8 objets (64 positions/frame,
/// couvrant 24 objets) + transition active + écritures OSC-IN, ~4 s à
/// 60 fps. Vérifie que le cadencement tient (pas de frames perdues) et
/// mesure le coût hot-path réel (`merge_frame_us` / `merge_lock_us`).
/// Long (~4 s) : `cargo test bench_merge_under_load -- --ignored`.
#[test]
#[ignore = "load bench (~4s wall clock) — run on demand"]
fn bench_merge_under_load() {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::{Duration, Instant};

    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7999, sender, 60.0).unwrap();
    rt.set_osc_ids((1..=24).collect());
    rt.set_osc_armed(true);

    // 8 moves × 8 tracks = 64 positions/frame sur 24 objets — charge
    // réaliste d'un show complet (WFS + couronne KNN).
    let mut buffers = Vec::new();
    for m in 0..8usize {
        let buf = Arc::new(PositionBuffer::new());
        let idx: Vec<usize> = (0..8).map(|i| (m * 8 + i) % 24).collect();
        let osc: Vec<u32> = idx.iter().map(|&i| (i + 1) as u32).collect();
        rt.register_move(
            format!("mv{m}"),
            buf.clone(),
            osc,
            idx,
            false,
            crate::EndMode::default(),
        );
        buffers.push(buf);
    }

    rt.start().expect("merge start");

    // 8 writers simulent les workers à ~60 fps.
    let stop = Arc::new(AtomicBool::new(false));
    let mut handles = Vec::new();
    for (m, buf) in buffers.iter().enumerate() {
        let buf = buf.clone();
        let stop = stop.clone();
        handles.push(std::thread::spawn(move || {
            let mut t = 0.0f64;
            while !stop.load(Ordering::Relaxed) {
                let pos: Vec<(usize, nalgebra::Vector3<f64>)> = (0..8)
                    .map(|i| {
                        (
                            (m * 8 + i) % 24,
                            nalgebra::Vector3::new(
                                (t + i as f64).sin() * 3.0,
                                (t * 0.7 + i as f64).cos() * 3.0,
                                (t * 1.3 + m as f64).sin() * 2.0,
                            ),
                        )
                    })
                    .collect();
                buf.write(pos);
                t += 1.0 / 60.0;
                std::thread::sleep(Duration::from_millis(16));
            }
        }));
    }

    // OSC-IN simulé : canaux + position manuelle à ~30 Hz (fader live).
    for _ in 0..60 {
        rt.set_object_channel(0, crate::osc_sender::SpatialChannel::Gain, 0.7);
        rt.set_manual_position(5, [1.0, 2.0, 0.0]);
        std::thread::sleep(Duration::from_millis(33));
    }

    // Transition 1.5 s à mi-parcours — mesure le coût Layer::Blend.
    rt.begin_transition(1.5);
    let t0 = Instant::now();
    std::thread::sleep(Duration::from_secs(2));

    stop.store(true, Ordering::Relaxed);
    for h in handles {
        let _ = h.join();
    }

    let stats = rt.get_perf_stats();
    let frames = rt.merge_frame_count();
    rt.stop();

    eprintln!(
        "[bench] frames={frames} elapsed={:.1}s merge_frame_us={:.0} lock_us={:.0}",
        t0.elapsed().as_secs_f64(),
        stats.merge_frame_us,
        stats.merge_lock_us
    );
    // Cadencement : ~4 s à 60 fps → ≥200 frames attendues (tolérance CI).
    assert!(
        frames >= 200,
        "merge essoufflé sous charge : {frames} frames"
    );
    // Budget : <4 ms de travail par frame à 60 fps (≈25% du quantum).
    assert!(
        stats.merge_frame_us < 4_000.0,
        "merge_frame_us={:.0}µs dépasse le budget 4ms/frame",
        stats.merge_frame_us
    );
    // Contention : le wait total ne doit pas dominer le travail.
    assert!(
        stats.merge_lock_us < stats.merge_frame_us,
        "lock_us={:.0} ≥ frame_us={:.0} — la contention domine",
        stats.merge_lock_us,
        stats.merge_frame_us
    );
}

// ═══════════════════════════════════════════════════════════════════
// P3 — verrouillage des sémantiques fixées par l'audit regard-neuf.
// Ces chemins passaient zéro test : un yaw inversé, un disarm qui émet,
// une régression d'index étaient invisibles.
// ═══════════════════════════════════════════════════════════════════

#[test]
fn test_osc_armed_false_is_total_silence() {
    // P3/audit : désarmé = zéro paquet, même avec un move actif. Un
    // disarm qui émettrait quand même passait invisible avant ce test.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1]);
    rt.set_osc_armed(false);

    let b = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    let w = spawn_writer(&b, 0, nalgebra::Vector3::new(5.0, 5.0, 5.0), 150);
    rt.start().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(400));
    rt.stop();
    w.join().unwrap();

    assert!(
        captured
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_empty(),
        "désarmé = silence total, aucun paquet ne doit partir"
    );
}

#[test]
fn test_venue_map_applied_to_send_path() {
    // P3 : venue_map (scale + offset + yaw) transforme les positions
    // canoniques vers la salle — pos (1,0,0) avec scale×2 + offset
    // (10,0,0) + yaw 0 → (12,0,0) au renderer.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1]);
    rt.set_venue_map(Some(([2.0, 2.0, 2.0], [10.0, 0.0, 0.0], 0.0)));

    let b = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    let w = spawn_writer(&b, 0, nalgebra::Vector3::new(1.0, 0.0, 0.0), 150);
    rt.start().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(400));
    rt.stop();
    w.join().unwrap();

    let map = captured.lock().unwrap_or_else(|e| e.into_inner());
    let pos = map.get(&1).copied().expect("aucune position capturée");
    assert!(
        (pos.x - 12.0).abs() < 1e-6 && pos.y.abs() < 1e-6 && pos.z.abs() < 1e-6,
        "venue map ×2 + offset(10) : attendu (12,0,0), reçu {pos:?}"
    );
}

#[test]
fn test_venue_map_yaw_rotates() {
    // Le yaw tourne le monde vers la salle — pos (1,0,0) avec yaw 90°
    // → (0,1,0) en salle (rotation Z positive, repère droit).
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1]);
    rt.set_venue_map(Some((
        [1.0, 1.0, 1.0],
        [0.0, 0.0, 0.0],
        std::f64::consts::FRAC_PI_2,
    )));

    let b = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    let w = spawn_writer(&b, 0, nalgebra::Vector3::new(1.0, 0.0, 0.0), 150);
    rt.start().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(400));
    rt.stop();
    w.join().unwrap();

    let map = captured.lock().unwrap_or_else(|e| e.into_inner());
    let pos = map.get(&1).copied().expect("aucune position capturée");
    assert!(
        pos.x.abs() < 1e-6 && (pos.y - 1.0).abs() < 1e-6,
        "yaw 90° : attendu ≈(0,1,0), reçu {pos:?}"
    );
}

#[test]
fn test_manual_position_emits_without_move() {
    // P1.1 : une position manuelle émet même SANS move couvrant l'objet —
    // la reprise opérateur sur un objet libre n'est plus un no-op.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1, 2]);
    rt.set_manual_position(1, [3.0, 4.0, 5.0]); // obj_index 1 → osc_id 2

    // Un move sur l'autre objet pour faire tourner la boucle.
    let b = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    let w = spawn_writer(&b, 0, nalgebra::Vector3::new(0.0, 0.0, 0.0), 150);
    rt.start().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(400));
    rt.stop();
    w.join().unwrap();

    let map = captured.lock().unwrap_or_else(|e| e.into_inner());
    assert_eq!(
        map.get(&2).copied(),
        Some(nalgebra::Vector3::new(3.0, 4.0, 5.0)),
        "la position manuelle de l'objet sans move doit être émise: {map:?}"
    );
}

#[test]
fn test_end_mode_hold_writes_manual_position() {
    // P1.4/Hold : à la fin d'un move EndMode::Hold, la dernière position
    // devient une position manuelle (l'objet reste où le move l'a laissé).
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1]);

    let b = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::Hold,
    );
    b.write(vec![(0usize, nalgebra::Vector3::new(7.0, 8.0, 9.0))]);
    // Plus d'écriture → stale-kill (30 frames) → EndMode::Hold fige la
    // dernière position en manuelle. C'est LE chemin réel (unregister_move
    // n'applique pas le end_mode — kill manuel ≠ fin naturelle).
    rt.start().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(1500));
    rt.stop();

    assert_eq!(
        rt.manual_position(0),
        Some([7.0, 8.0, 9.0]),
        "Hold : la dernière position du move doit devenir manuelle"
    );
}

#[test]
fn test_finish_move_operator_stop_applies_hold() {
    // « Stop = applique la fin déclarée » : un stop opérateur sur un move
    // EndMode::Hold fige la dernière position émise (pause) — avant, Hold
    // ne s'appliquait qu'à la fin naturelle (stale-kill) et le stop était
    // une coupure sèche vers les origines. Origines non-nulles : les
    // positions tenues doivent être celles du move, pas le trackpos.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    rt.set_osc_ids(vec![1, 2]);
    rt.set_track_positions(
        [(1u32, [10.0, 0.0, 0.0]), (2u32, [0.0, 10.0, 0.0])]
            .into_iter()
            .collect(),
    );
    let b = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b.clone(),
        vec![1, 2],
        vec![0, 1],
        false,
        crate::EndMode::Hold,
    );
    b.write(vec![
        (0usize, nalgebra::Vector3::new(5.0, 5.0, 5.0)),
        (1usize, nalgebra::Vector3::new(-5.0, -5.0, -5.0)),
    ]);

    rt.finish_move("m1");

    assert_eq!(rt.manual_position(0), Some([5.0, 5.0, 5.0]));
    assert_eq!(rt.manual_position(1), Some([-5.0, -5.0, -5.0]));
    let srcs = rt.object_control_sources();
    assert_eq!(srcs.get(&0).map(String::as_str), Some("hold"));
    assert_eq!(srcs.get(&1).map(String::as_str), Some("hold"));
}

#[test]
fn test_finish_move_operator_stop_revert_writes_nothing() {
    // Stop + EndMode::Revert : pas de hold — l'objet retourne à sa
    // source de fond (trackpos / rien émis).
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    rt.set_osc_ids(vec![1]);
    rt.set_track_positions([(1u32, [10.0, 0.0, 0.0])].into_iter().collect());
    let b = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::Revert,
    );
    b.write(vec![(0usize, nalgebra::Vector3::new(9.0, 9.0, 9.0))]);

    rt.finish_move("m1");

    assert_eq!(rt.manual_position(0), None);
    let srcs = rt.object_control_sources();
    assert_eq!(srcs.get(&0).map(String::as_str), Some("track"));
}

#[test]
fn test_register_move_consumes_held_but_not_operator_manual() {
    // Held = mémoire éphémère : un move qui reprend la track la consomme —
    // sinon la position tenue gagnerait le post-process (manual > move) et
    // clouerait l'objet pendant tout le move. Une manual posée par
    // l'opérateur (pas de marqueur held) n'est JAMAIS consommée.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    rt.set_osc_ids(vec![1, 2]);

    // Hold sur track 0 via finish_move (chemin stop opérateur)
    let b1 = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b1.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::Hold,
    );
    b1.write(vec![(0usize, nalgebra::Vector3::new(7.0, 8.0, 9.0))]);
    rt.finish_move("m1");
    assert_eq!(rt.manual_position(0), Some([7.0, 8.0, 9.0]));

    // Manual opérateur sur track 1 (reprise directe — pas un hold)
    rt.set_manual_position(1, [1.0, 2.0, 3.0]);

    // Un nouveau move reprend les deux tracks : held consommé, manual gardé.
    let b2 = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m2".to_string(),
        b2,
        vec![1, 2],
        vec![0, 1],
        false,
        crate::EndMode::Revert,
    );

    assert_eq!(
        rt.manual_position(0),
        None,
        "le hold doit être consommé par le move qui reprend la track"
    );
    assert_eq!(
        rt.manual_position(1),
        Some([1.0, 2.0, 3.0]),
        "la reprise opérateur ne doit jamais être consommée"
    );
    let srcs = rt.object_control_sources();
    assert_eq!(srcs.get(&0).map(String::as_str), Some("move"));
    assert_eq!(srcs.get(&1).map(String::as_str), Some("manual"));
}

#[test]
fn test_register_preview_move_does_not_consume_held() {
    // Un move preview est une dry-run : il ne touche pas à l'état live —
    // le hold reste pour le vrai move qui suivra.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    rt.set_osc_ids(vec![1]);
    let b1 = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b1.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::Hold,
    );
    b1.write(vec![(0usize, nalgebra::Vector3::new(4.0, 5.0, 6.0))]);
    rt.finish_move("m1");

    let bp = Arc::new(PositionBuffer::new());
    rt.register_move(
        "prev".to_string(),
        bp,
        vec![1],
        vec![0],
        true, // is_preview
        crate::EndMode::Revert,
    );

    assert_eq!(
        rt.manual_position(0),
        Some([4.0, 5.0, 6.0]),
        "un preview ne doit pas consommer le hold"
    );
}

#[test]
fn test_hold_chain_then_revert_full_scenario() {
    // Le scénario utilisateur complet avec origines non-nulles :
    //   rest(trackpos) → M1 play → stop+hold (pause à l'arrêt) →
    //   M2 play sur les mêmes objets (held consommé → les objets bougent)
    //   → stop+revert M2 → retour aux origines trackpos.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1]);
    rt.set_track_positions([(1u32, [10.0, 0.0, 0.0])].into_iter().collect());

    // M1 (End:hold) émet (5,5,5), stop opérateur → pause : l'objet reste là.
    let b1 = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b1.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::Hold,
    );
    b1.write(vec![(0usize, nalgebra::Vector3::new(5.0, 5.0, 5.0))]);
    rt.finish_move("m1");
    assert_eq!(rt.manual_position(0), Some([5.0, 5.0, 5.0]));

    // M2 (End:revert) reprend la track : le hold est consommé, l'objet bouge.
    let b2 = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m2".to_string(),
        b2.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::Revert,
    );
    rt.start().unwrap();
    // Écrire en continu pour rester sous le seuil de staleness (~30 frames).
    for _ in 0..10 {
        b2.write(vec![(0usize, nalgebra::Vector3::new(1.0, 2.0, 3.0))]);
        std::thread::sleep(std::time::Duration::from_millis(16));
    }
    rt.stop();
    // La position émise pendant M2 est celle du move (1,2,3) — pas le
    // hold (5,5,5) qui aurait cloué l'objet si la consommation manquait.
    assert_eq!(
        captured.lock().unwrap_or_else(|e| e.into_inner()).get(&1),
        Some(&nalgebra::Vector3::new(1.0, 2.0, 3.0)),
        "l'objet doit suivre M2, pas rester figé sur le hold de M1"
    );

    // Stop M2 en revert : retour à la source de fond — le trackpos, pas
    // le hold de M1 (consommé) ni la dernière position de M2.
    rt.finish_move("m2");
    assert_eq!(rt.manual_position(0), None);
    let srcs = rt.object_control_sources();
    assert_eq!(srcs.get(&0).map(String::as_str), Some("track"));
    // Et l'origine a réellement été émise vers le renderer — sans ça la
    // source garderait la dernière position de M2 à l'infini.
    assert_eq!(
        captured.lock().unwrap_or_else(|e| e.into_inner()).get(&1),
        Some(&nalgebra::Vector3::new(10.0, 0.0, 0.0)),
        "revert doit émettre le trackpos d'origine"
    );
}

#[test]
fn test_finish_move_revert_emits_origins_and_respects_overrides() {
    // Revert + origines dispersées : chaque objet repart vers SON trackpos.
    // Skippés : l'objet encore couvert par un autre move (flash), la
    // reprise opérateur (manual > tout), l'objet sans origine déclarée.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1, 2, 3, 4]);
    rt.set_track_positions(
        [
            (1u32, [10.0, 0.0, 0.0]),
            (2u32, [0.0, 10.0, 0.0]),
            (3u32, [-10.0, 0.0, 0.0]),
        ]
        .into_iter()
        .collect(),
    );
    // Reprise opérateur sur l'objet 1 — le revert ne la touche pas.
    rt.set_manual_position(1, [1.0, 2.0, 3.0]);
    // Un second move couvre l'objet 2 — pas de flash vers l'origine.
    let bx = Arc::new(PositionBuffer::new());
    rt.register_move(
        "mx".to_string(),
        bx,
        vec![3],
        vec![2],
        false,
        crate::EndMode::Revert,
    );

    let b1 = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b1.clone(),
        vec![1, 2, 3, 4],
        vec![0, 1, 2, 3],
        false,
        crate::EndMode::Revert,
    );
    b1.write(vec![
        (0usize, nalgebra::Vector3::new(5.0, 5.0, 5.0)),
        (1usize, nalgebra::Vector3::new(5.0, 5.0, 5.0)),
        (2usize, nalgebra::Vector3::new(5.0, 5.0, 5.0)),
        (3usize, nalgebra::Vector3::new(5.0, 5.0, 5.0)),
    ]);

    rt.finish_move("m1");

    let sent = captured.lock().unwrap_or_else(|e| e.into_inner());
    assert_eq!(
        sent.get(&1),
        Some(&nalgebra::Vector3::new(10.0, 0.0, 0.0)),
        "objet 0 → son origine"
    );
    assert!(
        sent.get(&2).is_none(),
        "objet 1 sous reprise opérateur → pas d'émission"
    );
    assert!(
        sent.get(&3).is_none(),
        "objet 2 couvert par mx → pas de flash origine"
    );
    assert!(
        sent.get(&4).is_none(),
        "objet 3 sans origine déclarée → pas d'émission"
    );
}

#[test]
fn test_fade_out_completion_revert_emits_origins() {
    // Régression : la fin du fade de poids merge (chemin réel du stop
    // opérateur UI — stopSlotWithFade → deactivate_move → start_fade_out)
    // retirait le move SANS appliquer end_mode : pas de hold, pas
    // d'émission des origines — le sleeper `finish_move` arrivait ensuite
    // sur un `active_moves` déjà vidé et ne faisait rien. Le renderer
    // gardait donc la dernière position du move indéfiniment.
    // Le worker écrit encore pendant le fade : c'est la boucle qui doit
    // appliquer la fin déclarée à la complétion du fade.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1]);
    rt.set_track_positions([(1u32, [8.0, 0.0, 0.0])].into_iter().collect());
    let b = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::Revert,
    );
    // Le writer tourne pendant tout le test — pas de stale-kill : c'est
    // bien la complétion du fade de poids qui retire le move.
    let w = spawn_writer(&b, 0, nalgebra::Vector3::new(2.0, 0.0, 0.0), 600);
    rt.start().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(200));
    rt.start_fade_out("m1", 0.1);
    std::thread::sleep(std::time::Duration::from_millis(600));
    rt.stop();
    w.join().unwrap();

    assert!(!rt.has_move("m1"), "le move doit être retiré après le fade");
    assert_eq!(
        captured.lock().unwrap_or_else(|e| e.into_inner()).get(&1),
        Some(&nalgebra::Vector3::new(8.0, 0.0, 0.0)),
        "revert via complétion du fade : l'origine doit être émise"
    );
    assert_eq!(rt.manual_position(0), None, "revert n'écrit pas de hold");
}

#[test]
fn test_fade_out_completion_hold_writes_manual() {
    // Même régression, côté Hold : la complétion du fade de poids doit
    // figer les dernières positions du buffer en manuelles « held »
    // (pause), sinon un stop-avec-fade sur un move End:hold était une
    // coupure sèche silencieuse.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    rt.set_sink(Box::new(CaptureSink(Arc::new(std::sync::Mutex::new(
        std::collections::HashMap::new(),
    )))));
    rt.set_osc_ids(vec![1]);
    rt.set_track_positions([(1u32, [8.0, 0.0, 0.0])].into_iter().collect());
    let b = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::Hold,
    );
    let w = spawn_writer(&b, 0, nalgebra::Vector3::new(3.0, 4.0, 5.0), 600);
    rt.start().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(200));
    rt.start_fade_out("m1", 0.1);
    std::thread::sleep(std::time::Duration::from_millis(600));
    rt.stop();
    w.join().unwrap();

    assert_eq!(
        rt.manual_position(0),
        Some([3.0, 4.0, 5.0]),
        "hold via complétion du fade : la dernière position devient manuelle"
    );
    let srcs = rt.object_control_sources();
    assert_eq!(srcs.get(&0).map(String::as_str), Some("hold"));
}

#[test]
fn test_trackpos_resolves_through_track_id_mapping() {
    // Sémantique unifiée : les origines sont indexées en track_id (espace
    // opérateur — .hol, /stagespace/trackpos), résolues en obj_index via
    // le mapping osc_ids COURANT. Mapping non-identité : tracks .hol
    // [5,9,12] → obj 0,1,2. L'origine de l'objet 0 est track_pos[5], pas
    // track_pos[0]. Un import avant set_osc_ids fonctionne aussi : la
    // résolution à la lecture utilise le mapping au moment de la lecture.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    // Origines posées en clés track_id AVANT le mapping — ordre libre.
    rt.set_track_positions(
        [
            (5u32, [10.0, 0.0, 0.0]),
            (9u32, [0.0, 10.0, 0.0]),
            (12u32, [-10.0, 0.0, 0.0]),
        ]
        .into_iter()
        .collect(),
    );
    assert_eq!(
        rt.last_position(0),
        None,
        "sans mapping, aucun objet n'existe"
    );
    rt.set_osc_ids(vec![5, 9, 12]);
    assert_eq!(rt.last_position(0), Some([10.0, 0.0, 0.0]));
    assert_eq!(rt.last_position(1), Some([0.0, 10.0, 0.0]));
    assert_eq!(rt.last_position(2), Some([-10.0, 0.0, 0.0]));
    assert_eq!(rt.last_position(3), None, "pas d'objet 3 dans le mapping");
}

#[test]
fn test_non_identity_obj_index_mapping() {
    // P3 : obj_index ≠ position dans la liste — un mapping .hol
    // [track 5, track 9, track 12] : obj_index 1 → osc_id 9, jamais 2.
    // Une régression `tid - 1` enverrait aux mauvaises tracks.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![5, 9, 12]); // mapping non-identity
    rt.set_manual_position(1, [1.0, 2.0, 3.0]);

    let b = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b.clone(),
        vec![5],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    let w = spawn_writer(&b, 0, nalgebra::Vector3::new(0.0, 0.0, 0.0), 150);
    rt.start().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(400));
    rt.stop();
    w.join().unwrap();

    let map = captured.lock().unwrap_or_else(|e| e.into_inner());
    assert_eq!(
        map.get(&9).copied(),
        Some(nalgebra::Vector3::new(1.0, 2.0, 3.0)),
        "obj_index 1 doit résoudre vers osc_id 9 — pas 2: {map:?}"
    );
    assert!(
        !map.contains_key(&2),
        "aucun envoi ne doit partir vers l'osc_id 2 (off-by-one): {map:?}"
    );
}

#[test]
fn test_park_holds_position_and_unpark_releases() {
    // Park = hold console : l'objet se fige à sa dernière position émise
    // (seedé en manual_positions), pas seulement un label de recall-scope.
    // Unpark libère le hold — mais jamais une reprise opérateur posée entre.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1]);

    let b = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    b.write(vec![(0usize, nalgebra::Vector3::new(5.0, 0.0, 0.0))]);
    rt.start().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(200));

    // Park → manual seedé sur la position émise, émission figée.
    rt.park_object(0);
    b.write(vec![(0usize, nalgebra::Vector3::new(9.0, 9.0, 9.0))]);
    std::thread::sleep(std::time::Duration::from_millis(200));
    let emitted_parked = captured
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&1)
        .copied();
    assert!(
        rt.manual_position(0).is_some(),
        "park doit seeder un manual"
    );
    assert_eq!(
        emitted_parked,
        rt.manual_position(0).map(Into::into),
        "le parké doit émettre sa position figée, pas la move pos"
    );

    // Une reprise opérateur pendant le park devient propriété opérateur.
    rt.set_manual_position(0, [8.0, 8.0, 8.0]);
    rt.unpark_object(0);
    assert_eq!(
        rt.manual_position(0),
        Some([8.0, 8.0, 8.0]),
        "unpark ne doit pas effacer une reprise opérateur"
    );

    // Park + unpark propre : le manual est retiré.
    rt.clear_all_manual_positions();
    rt.park_object(0);
    assert!(rt.manual_position(0).is_some());
    rt.unpark_object(0);
    assert!(
        rt.manual_position(0).is_none(),
        "unpark doit libérer le hold seedé par park"
    );

    rt.stop();
}

#[test]
fn test_set_track_depth_pads_with_default() {
    // set_track_depth etend le vecteur a 1.0 (la valeur par defaut
    // quand l'index est absent — helpers.rs unwrap_or(1.0)).
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    rt.set_track_depth(2, 0.4);
    assert_eq!(rt.track_depths(), vec![1.0, 1.0, 0.4]);
    rt.set_track_depth(0, 0.9);
    assert_eq!(rt.track_depths(), vec![0.9, 1.0, 0.4]);
    rt.stop();
}

// ═══ Mystère readback FX : le canal statique doit apparaître dans les
// canaux effectifs — état normal, pendant et après une transition.
/// Polling-with-timeout — les tests de timing du merge ne doivent pas
/// dépendre de sleeps fixes : sous charge parallèle (suite complète) le
/// thread merge peut être starved quelques centaines de ms. On attend que
/// la condition soit vraie plutôt qu'un instant exact.
fn wait_until(mut cond: impl FnMut() -> bool, timeout_ms: u64) -> bool {
    let start = std::time::Instant::now();
    while start.elapsed().as_millis() < timeout_ms as u128 {
        if cond() {
            return true;
        }
        std::thread::sleep(std::time::Duration::from_millis(15));
    }
    cond()
}

// Reproduit le scénario observé en bridge : pas de move actif, position
// manuelle seule, canal statique posé — le gain doit survivre.
#[test]
fn test_static_channel_in_effective_channels_normal_and_transition() {
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1, 2]);
    rt.swap_signal_fn(crate::signal_compiler::empty_signal_fn());
    rt.start().unwrap();

    // Scénario du mystère : statique seul + position manuelle, aucun move.
    rt.set_object_channel(1, crate::osc_sender::SpatialChannel::Gain, -3.0);
    rt.set_manual_position(1, [10.0, 10.0, 5.0]);
    assert!(
        wait_until(
            || rt.effective_channels().get(&1).and_then(|c| c.gain) == Some(-3.0),
            2000
        ),
        "état normal : le gain statique doit être dans les canaux effectifs — got {:?}",
        rt.effective_channels().get(&1)
    );

    // Pendant une transition : le statique du layer Live doit rester visible.
    rt.begin_transition(0.5);
    assert!(
        wait_until(
            || rt.effective_channels().get(&1).and_then(|c| c.gain) == Some(-3.0),
            2000
        ),
        "pendant transition : le gain statique doit survivre — got {:?}",
        rt.effective_channels().get(&1)
    );

    // Après la fin de la transition : retour à Live, statique intact.
    std::thread::sleep(std::time::Duration::from_millis(600));
    assert!(
        wait_until(
            || rt.effective_channels().get(&1).and_then(|c| c.gain) == Some(-3.0),
            2000
        ),
        "après transition : le gain statique doit être intact — got {:?}",
        rt.effective_channels().get(&1)
    );

    rt.stop();
}

// ═══ Lot readback FX : rows fantômes + readback désarmé.
// Un objet qui cesse d'émettre doit voir sa row disparaître — une row
// figée indistinguable du live induisait l'opérateur en erreur.
#[test]
fn test_effective_channels_stale_rows_expire() {
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1, 2]);
    rt.swap_signal_fn(crate::signal_compiler::empty_signal_fn());
    rt.start().unwrap();

    rt.set_object_channel(1, crate::osc_sender::SpatialChannel::Gain, -3.0);
    rt.set_manual_position(1, [10.0, 10.0, 5.0]);
    assert!(
        wait_until(|| rt.effective_channels().contains_key(&1), 2000),
        "l'objet émis doit avoir une row"
    );

    // L'objet cesse d'émettre — sa row doit expirer, pas rester figée.
    rt.clear_manual_position(1);
    assert!(
        wait_until(|| !rt.effective_channels().contains_key(&1), 2000),
        "row fantôme : l'objet qui n'émet plus ne doit plus apparaître — got {:?}",
        rt.effective_channels()
    );
    rt.stop();
}

// Le readback est de la visualisation, pas de la confidence d'émission :
// il doit être calculé même désarmé (dry-run = contexte rehearsal où
// l'opérateur sculpte ses FX).
#[test]
fn test_effective_channels_computed_when_disarmed() {
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1, 2]);
    rt.swap_signal_fn(crate::signal_compiler::empty_signal_fn());
    rt.start().unwrap();

    rt.set_osc_armed(false);
    rt.set_object_channel(0, crate::osc_sender::SpatialChannel::Gain, -6.0);
    rt.set_manual_position(0, [1.0, 2.0, 3.0]);

    // Silence total côté sink — mais readback vivant.
    assert!(
        wait_until(
            || rt.effective_channels().get(&0).and_then(|c| c.gain) == Some(-6.0),
            2000
        ),
        "le readback doit vivre même désarmé — got {:?}",
        rt.effective_channels().get(&0)
    );
    assert!(
        captured.lock().unwrap().is_empty(),
        "désarmé = aucun paquet ne part"
    );
    rt.stop();
}

#[test]
fn test_release_fade_poursuit_cible_mouvante() {
    // Fade-poursuite (arrêté owner — reboot viewer) : au release d'un
    // override sur objet animé, l'objet rejoint le mouvement SANS snap —
    // interpolation vers la position live réévaluée chaque frame.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    let captured = Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
    rt.set_sink(Box::new(CaptureSink(captured.clone())));
    rt.set_osc_ids(vec![1]); // obj_index 0 → osc_id 1

    // Writer à cible MOUVANTE : x = 1 m/s — la poursuite doit rejoindre
    // une cible qui continue d'avancer pendant le fade.
    let b = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    let stop_writer = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let sw = stop_writer.clone();
    let b2 = b.clone();
    let writer = std::thread::spawn(move || {
        let t0 = std::time::Instant::now();
        while !sw.load(std::sync::atomic::Ordering::Relaxed) {
            let x = t0.elapsed().as_secs_f64() * 1.0;
            b2.write(vec![(0usize, nalgebra::Vector3::new(x, 0.0, 0.0))]);
            std::thread::sleep(std::time::Duration::from_millis(4));
        }
    });

    rt.start().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(400));
    // L'objet suit le move : emitted.x ≈ 0.4 à cet instant.
    let pre = captured
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&1)
        .copied();
    assert!(pre.is_some(), "le move doit émettre avant tout override");

    // Override manuel loin de la trajectoire.
    rt.set_manual_position(0, [3.0, 2.0, 0.0]);
    std::thread::sleep(std::time::Duration::from_millis(120));
    let overridden = captured
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&1)
        .copied()
        .unwrap();
    assert!(
        (overridden.x - 3.0).abs() < 0.05 && (overridden.y - 2.0).abs() < 0.05,
        "l'override domine l'automation : {overridden:?}"
    );

    // RELEASE — le snap instantané ferait ~3 m en une frame.
    rt.clear_manual_position(0);
    let t_clear = std::time::Instant::now();

    // Continuité : échantillonnage pendant le fade, delta borné entre
    // échantillons (60 ms) — un snap franchirait plusieurs mètres d'un coup.
    let mut prev = overridden;
    let mut max_jump = 0.0f64;
    let mut at_100ms = None;
    while t_clear.elapsed().as_secs_f64() < 1.05 {
        std::thread::sleep(std::time::Duration::from_millis(60));
        let cur = captured
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&1)
            .copied()
            .unwrap();
        let jump = (cur - prev).norm();
        max_jump = max_jump.max(jump);
        let elapsed = t_clear.elapsed().as_secs_f64();
        if at_100ms.is_none() && elapsed >= 0.1 {
            at_100ms = Some(cur);
        }
        prev = cur;
    }
    assert!(
        max_jump < 0.6,
        "discontinuité pendant le fade — jump max {max_jump:.2} m (un snap ferait ~3 m)"
    );
    // À +100 ms l'objet est encore proche de la position relâchée
    // (smoothstep : ease(0.1) ≈ 0.03 — le départ est doux).
    let early = at_100ms.unwrap();
    let dist_start = (early - nalgebra::Vector3::new(3.0, 2.0, 0.0)).norm();
    assert!(
        dist_start < 0.6,
        "l'objet a quitté la position relâchée trop vite ({dist_start:.2} m à +100ms) — snap ?"
    );

    // Convergence : après la fin du fade, l'émission épouse la cible live
    // (poursuite — la cible a continué d'avancer pendant le fade).
    std::thread::sleep(std::time::Duration::from_millis(350));
    let end = captured
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(&1)
        .copied()
        .unwrap();
    // Le writer tourne depuis ~2 s au total → x_live ≈ t. L'émission doit
    // être dans la fenêtre de poursuite : ni collée à [3,2,0] ni en retard
    // d'une frame entière de fade.
    assert!(
        end.x > 1.2 && (end.y).abs() < 0.15,
        "pas de convergence vers la cible mouvante : {end:?}"
    );

    stop_writer.store(true, std::sync::atomic::Ordering::Relaxed);
    rt.stop();
    writer.join().unwrap();
}

#[test]
fn test_release_sans_move_ne_fade_pas() {
    // Release sur objet NON animé : pas de cible mouvante — le fade n'a
    // pas lieu d'être, la sémantique existante est préservée.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    rt.set_manual_position(2, [1.0, 1.0, 1.0]);
    rt.clear_manual_position(2);
    assert!(
        rt.release_fades
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .is_empty(),
        "aucun fade ne doit seeder sans move couvrant l'objet"
    );
}

#[test]
fn test_regrab_pendant_fade_annule_le_fade() {
    // Re-saisie pendant le fade : la reprise opérateur reprend la main
    // instantanément — le fade ne doit pas écraser la position posée.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    rt.set_osc_ids(vec![1]);
    let b = Arc::new(PositionBuffer::new());
    rt.register_move(
        "m1".to_string(),
        b.clone(),
        vec![1],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    b.write(vec![(0usize, nalgebra::Vector3::new(0.0, 0.0, 0.0))]);
    rt.set_manual_position(0, [2.0, 0.0, 0.0]);
    rt.clear_manual_position(0);
    assert_eq!(
        rt.release_fades
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .len(),
        1,
        "le fade doit seeder au release d'un objet animé"
    );
    rt.set_manual_position(0, [4.0, 0.0, 0.0]);
    assert!(
        rt.release_fades
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .is_empty(),
        "la re-saisie doit annuler le fade"
    );
    rt.stop();
}

/// Vortex inertiel au merge réel (F3) — un move traverse la zone à vitesse
/// constante. Vérifie end-to-end :
/// 1. la capture est visible dans les positions canoniques (WYSIWYG — la
///    déviation écrit le canon, pas seulement la sortie OSC)
/// 2. la libération à κ=1 : la base sort de la zone, l'objet la rejoint
///    (critère 4 du dossier)
/// 3. la continuité : pas de saut brutal pendant le transit
#[test]
fn test_inertial_vortex_captures_and_liberates_at_merge() {
    use crate::zones::{Zone, ZoneEffect, ZoneShape};

    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let mut rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    rt.set_osc_ids(vec![1]);
    rt.add_zone(Zone {
        id: "vz".to_string(),
        name: "vortex test".to_string(),
        shape: ZoneShape::Sphere {
            center: [0.0, 0.0, 0.0],
            radius: 1.5,
        },
        falloff: 0.5,
        channels: Default::default(),
        objects: None,
        enabled: true,
        effect: Some(ZoneEffect::VortexInertial {
            strength: 1.0,
            radius: 1.0,
            swirl: 0.0,
            coupling: 1.0,
        }),
        held: false,
    })
    .expect("zone ajoutée");

    // Writer : la baseline part de x=−2 et avance à 3 u/s jusqu'à x=+4
    // (transit ≈ 2 s), puis maintient la position finale — sinon le
    // stale-kill retire le move et l'objet revert à l'origine.
    let buffer = Arc::new(PositionBuffer::new());
    buffer.write(vec![(0, nalgebra::Vector3::new(-2.0, 0.0, 0.0))]);
    let writer = {
        let b = buffer.clone();
        std::thread::spawn(move || {
            let mut x = -2.0f64;
            // 250 frames × 8 ms × 3 u/s × 0.008 s = +6 u → x final = +4
            for _ in 0..250 {
                x = (x + 3.0 * 0.008).min(4.0);
                b.write(vec![(0, nalgebra::Vector3::new(x, 0.0, 0.0))]);
                std::thread::sleep(std::time::Duration::from_millis(8));
            }
            // Maintien de la position finale pendant la libération
            for _ in 0..200 {
                b.write(vec![(0, nalgebra::Vector3::new(4.0, 0.0, 0.0))]);
                std::thread::sleep(std::time::Duration::from_millis(8));
            }
        })
    };
    rt.register_move(
        "m1".to_string(),
        buffer,
        vec![1],
        vec![0],
        false,
        crate::EndMode::default(),
    );
    rt.start().unwrap();

    // Échantillonnage des positions canoniques toutes les 50 ms
    let handle = rt.last_positions_handle();
    let mut max_abs_y = 0.0f64;
    let mut max_jump = 0.0f64;
    let mut prev: Option<[f64; 3]> = None;
    // Transit (~2 s) + maintien (~1.6 s) : on échantillonne 3.4 s
    for _ in 0..68 {
        std::thread::sleep(std::time::Duration::from_millis(50));
        if let Some(p) = handle
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .get(&0)
            .copied()
        {
            max_abs_y = max_abs_y.max(p[1].abs());
            if let Some(pp) = prev {
                // Saut max entre deux échantillons 50 ms — la continuité
                // interdit les téléportations hors mouvement normal
                let jump = ((p[0] - pp[0]).powi(2) + (p[1] - pp[1]).powi(2)).sqrt();
                max_jump = max_jump.max(jump);
            }
            prev = Some(p);
        }
    }
    // Libération complète : attendre encore ~1.5 s puis lire la position finale
    std::thread::sleep(std::time::Duration::from_millis(1500));
    let final_pos = handle
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .get(&0)
        .copied();

    rt.stop();
    writer.join().unwrap();

    assert!(
        max_abs_y > 0.1,
        "capture visible : le vortex dévie latéralement la trajectoire, max|y|={max_abs_y}"
    );
    assert!(
        max_jump < 0.5,
        "continuité : pas de saut brutal pendant le transit, max_jump={max_jump}"
    );
    let fp = final_pos.expect("position canonique finale présente");
    assert!(
        (fp[0] - 4.0).abs() < 0.4 && fp[1].abs() < 0.2,
        "libération : l'objet rejoint la base à x=4, y≈0 — final={fp:?}"
    );
}

/// B1.4 — le control_since lazy : la source qui change ré-arme le
/// timestamp, les objets disparus sont purgés, la stable conserve.
#[test]
fn control_since_tracks_source_transitions() {
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    rt.set_osc_ids(vec![1]);
    // État initial : obj 0 = manual.
    rt.set_manual_position(0, [1.0, 0.0, 0.0]);
    let srcs = rt.object_control_sources();
    assert_eq!(srcs.get(&0).map(String::as_str), Some("manual"));
    let since1 = rt.control_since_ms();
    assert_eq!(since1.get(&0).map(|(s, _)| s.as_str()), Some("manual"));

    // Park prime sur manual — la transition ré-arme le timestamp.
    rt.park_object(0);
    let srcs = rt.object_control_sources();
    assert_eq!(srcs.get(&0).map(String::as_str), Some("park"));
    let since2 = rt.control_since_ms();
    assert_eq!(since2.get(&0).map(|(s, _)| s.as_str()), Some("park"));
    // Le since park est reparti à zéro (frais) — strictement plus petit
    // qu'une lecture ultérieure ne le serait.
    std::thread::sleep(std::time::Duration::from_millis(15));
    rt.object_control_sources(); // re-poll — la source stable NE ré-arme pas
    let since3 = rt.control_since_ms();
    let ms3 = since3.get(&0).map(|(_, ms)| *ms).unwrap_or(0);
    assert!(ms3 >= 10, "le since d'une source stable vieillit: {ms3}");

    // Unpark → retour manual = nouvelle transition, nouveau timestamp.
    rt.unpark_object(0);
    rt.object_control_sources();
    let since4 = rt.control_since_ms();
    assert_eq!(since4.get(&0).map(|(s, _)| s.as_str()), Some("manual"));
    let ms4 = since4.get(&0).map(|(_, ms)| *ms).unwrap_or(u64::MAX);
    assert!(ms4 < ms3 + 5, "la transition a ré-armé: {ms4} vs {ms3}");
}

// ─── A-DIST — distance reality : la maths perceptuelle ───

#[test]
fn reality_exaggeration_pushes_far_objects_only() {
    use crate::merge_runtime::emit::apply_distance_reality;
    // Lointain (r=4) — exagéré vers l'extérieur (échelle perçue Zahorik).
    let mut eff = crate::SpatialChannels::default();
    let out = apply_distance_reality(
        nalgebra::Vector3::new(4.0, 0.0, 0.0),
        4.0,
        &mut eff,
        (0.4, 0.0, 0.0),
    );
    assert!(
        out.norm() > 4.0,
        "un objet lointain doit être poussé : {}",
        out.norm()
    );
    // Proche (r=0.5) — plancher r=1 : jamais aspiré vers le centre.
    let mut eff2 = crate::SpatialChannels::default();
    let out2 = apply_distance_reality(
        nalgebra::Vector3::new(0.5, 0.0, 0.0),
        0.5,
        &mut eff2,
        (0.4, 0.0, 0.0),
    );
    assert!(
        (out2.norm() - 0.5).abs() < 1e-9,
        "un objet proche ne doit pas bouger : {}",
        out2.norm()
    );
}

#[test]
fn reality_gain_decays_monotonically_with_distance() {
    use crate::merge_runtime::emit::apply_distance_reality;
    let gain_at = |r: f64| {
        let mut eff = crate::SpatialChannels::default();
        apply_distance_reality(nalgebra::Vector3::zeros(), r, &mut eff, (0.0, 0.15, 0.0));
        eff.gain.unwrap()
    };
    let (g1, g2, g3) = (gain_at(1.0), gain_at(2.0), gain_at(4.0));
    assert!(
        g1 > g2 && g2 > g3,
        "gain monotone décroissant : {g1}/{g2}/{g3}"
    );
    // Modèle 1/(1+a·r) exact : r=2, a=0.15 → 1/1.3.
    assert!(
        (g2 - 1.0 / 1.3).abs() < 1e-9,
        "modèle en champ libre : {g2}"
    );
}

#[test]
fn reality_air_loss_decays_presence_not_absent_channel() {
    use crate::merge_runtime::emit::apply_distance_reality;
    // Presence existante — décroît avec la distance.
    let mut eff = crate::SpatialChannels {
        presence: Some(0.8),
        ..Default::default()
    };
    apply_distance_reality(nalgebra::Vector3::zeros(), 3.0, &mut eff, (0.0, 0.0, 0.02));
    let p = eff.presence.unwrap();
    assert!(
        p < 0.8 && (p - 0.8 * (-0.06f64).exp()).abs() < 1e-9,
        "air-EQ : {p}"
    );
    // Pas de presence amont — le layer ne doit pas en INVENTER une.
    let mut eff2 = crate::SpatialChannels::default();
    apply_distance_reality(nalgebra::Vector3::zeros(), 3.0, &mut eff2, (0.0, 0.0, 0.02));
    assert!(eff2.presence.is_none(), "pas de presence inventée");
}

#[test]
fn reality_distance_channel_carries_canonical_radius() {
    use crate::merge_runtime::emit::apply_distance_reality;
    let mut eff = crate::SpatialChannels::default();
    apply_distance_reality(nalgebra::Vector3::zeros(), 5.5, &mut eff, (0.1, 0.1, 0.1));
    assert_eq!(
        eff.distance,
        Some(5.5),
        "le canal distance porte r brut (DRR renderer)"
    );
}

// ── Delta-send positions + heartbeat (Série L2) ──
//
// Un objet statique ne doit pas coûter 60 paquets/s au spatializer pour
// ne rien dire : le paquet ne part que si la position bouge (±1 mm), si
// un canal change, ou au heartbeat (~1 s — redécouverte consumer).

struct CountingSink(Arc<std::sync::Mutex<u64>>);
impl crate::position_sink::PositionSink for CountingSink {
    fn send_state(
        &mut self,
        _object_id: u32,
        _position: nalgebra::Vector3<f64>,
        _channels: Option<&crate::osc_sender::SpatialChannels>,
    ) -> crate::position_sink::SendReport {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) += 1;
        crate::position_sink::SendReport {
            sent: 1,
            errors: 0,
            refused: 0,
        }
    }
    fn describe(&self) -> String {
        "count://test".to_string()
    }
}

fn count_rt(count: Arc<std::sync::Mutex<u64>>) -> MergeRuntime {
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let rt = MergeRuntime::new("127.0.0.1".to_string(), 7000, sender, 60.0).unwrap();
    rt.set_sink(Box::new(CountingSink(count)));
    rt.set_osc_ids(vec![1]);
    rt
}

#[test]
fn static_object_is_not_reemitted_every_frame() {
    let count = Arc::new(std::sync::Mutex::new(0u64));
    let mut rt = count_rt(count.clone());
    rt.set_manual_position(0, [1.0, 0.0, 0.0]);
    rt.start().unwrap();
    // 3 secondes de merge à 60 fps — sans delta-send : ~180 envois.
    // Avec : 1 initial + ~3 heartbeats (HEARTBEAT_FRAMES=60 à 60fps → 1/s).
    std::thread::sleep(std::time::Duration::from_millis(3000));
    rt.stop();
    let n = *count.lock().unwrap_or_else(|e| e.into_inner());
    assert!(
        n <= 10,
        "un objet statique doit être quasiment silencieux (heartbeat seul) — {n} envois en 3s au lieu de ~180"
    );
    assert!(n >= 1, "la première position doit partir — {n}");
}

#[test]
fn moving_object_emits_at_full_rate() {
    let count = Arc::new(std::sync::Mutex::new(0u64));
    let mut rt = count_rt(count.clone());
    rt.set_manual_position(0, [0.0, 0.0, 0.0]);
    rt.start().unwrap();
    // mouvement continu — la position change à chaque itération bien
    // au-delà d'ε : pleine cadence attendue, le delta-send ne doit RIEN
    // filtrer du signal utile.
    let n0 = *count.lock().unwrap_or_else(|e| e.into_inner());
    for i in 0..30 {
        rt.set_manual_position(0, [i as f64 * 0.05, 0.0, 0.0]);
        std::thread::sleep(std::time::Duration::from_millis(33));
    }
    rt.stop();
    let n = *count.lock().unwrap_or_else(|e| e.into_inner()) - n0;
    // ~1s de mouvement à 60fps — sans filtrage ~60 envois. Marge basse large.
    assert!(
        n >= 25,
        "un objet en mouvement ne doit pas être filtré — seulement {n} envois pour ~1s de mouvement"
    );
}

#[test]
fn slow_drift_eventually_crosses_epsilon() {
    // La comparaison est contre la dernière position ENVOYÉE : une dérive
    // sous-ε par frame accumule et franchit ε — le consumer ne décroche
    // jamais de plus d'1 mm de la vérité.
    let count = Arc::new(std::sync::Mutex::new(0u64));
    let mut rt = count_rt(count.clone());
    rt.set_manual_position(0, [0.0, 0.0, 0.0]);
    rt.start().unwrap();
    std::thread::sleep(std::time::Duration::from_millis(200));
    // dérive 0.4 mm par pas — sous ε=1mm par pas, mais cumulative
    let n0 = *count.lock().unwrap_or_else(|e| e.into_inner());
    for i in 1..8 {
        rt.set_manual_position(0, [i as f64 * 0.0004, 0.0, 0.0]);
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    rt.stop();
    let n = *count.lock().unwrap_or_else(|e| e.into_inner()) - n0;
    assert!(
        n >= 1,
        "la dérive cumulative doit finir par franchir ε — {n} envoi après 2.8mm de dérive"
    );
}
