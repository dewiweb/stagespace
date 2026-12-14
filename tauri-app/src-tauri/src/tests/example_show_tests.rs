// Diagnostic : compile chaque slot graph de examples/full-feature-show.hfg
// et vérifie que l'engine produit du mouvement (position varie avec t).
// Le fichier est un artefact généré — voir frontend/scripts/generate-example-show.ts.
//
// Les nodes PoseRamp exigent un contexte de résolution de poses (chemin de
// spawn). Le harnais reproduit ce contexte depuis la section `poses` du
// fichier — la compile valide donc AUSSI l'interdépendance PoseRamp↔pose,
// pas seulement la mécanique des engines.
#[allow(clippy::uninlined_format_args)]
mod example_show_tests {
    use crate::graph::parser::build_graph_from_value;
    use stagespace_engines::compiler::{Compiler, LiveInputs};
    use stagespace_engines::{AudioState, Pose, PoseResolver, PositionFn};
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};

    fn load_show() -> serde_json::Value {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../examples/full-feature-show.hfg"
        );
        let text = std::fs::read_to_string(path)
            .expect("example .hfg missing — run npm run generate:example");
        serde_json::from_str(&text).expect("invalid .hfg JSON")
    }

    /// Table de poses du show — même forme sérialisée que le snapshot backend
    /// (positions track_id-keyed), désérialisable directement en `Pose`.
    fn show_poses(show: &serde_json::Value) -> HashMap<String, Pose> {
        let list: Vec<Pose> = serde_json::from_value(show["poses"].clone())
            .expect("poses section parses into Pose structs");
        list.into_iter().map(|p| (p.name.clone(), p)).collect()
    }

    /// Compile un graphe de slot avec le contexte pose du show — superset
    /// du simple audio : les graphes sans PoseRamp ne voient aucune
    /// différence, ceux qui en portent résolvent contre la vraie table.
    fn compile_slot(
        graph: &stagespace_engines::Graph,
        audio: Arc<Mutex<AudioState>>,
        track_ids: &[u32],
        poses: &HashMap<String, Pose>,
    ) -> Result<PositionFn, String> {
        let resolver = PoseResolver {
            track_ids: track_ids.to_vec(),
            live_positions: track_ids.iter().map(|_| Some([0.0, 0.0, 0.0])).collect(),
            poses: poses.clone(),
            warnings: std::sync::Mutex::new(Vec::new()),
        };
        let live = LiveInputs {
            audio: Some(audio),
            pose_resolver: Some(Arc::new(resolver)),
            ..Default::default()
        };
        Compiler::compile_with_live_inputs(graph, live)
            .map_err(|e| format!("Compilation failed: {e:?}"))
            .map(std::sync::Arc::from)
    }

    /// Échantillonne f(t) pour chaque objet et retourne le déplacement max
    /// observé entre deux instants.
    fn max_displacement(f: &stagespace_engines::PositionFn, n_objects: usize) -> f64 {
        let times = [0.1, 0.5, 1.0, 2.0, 4.0, 7.0, 12.0];
        let mut max_d = 0.0f64;
        for obj in 0..n_objects {
            let p0 = f(times[0], obj);
            for &t in &times[1..] {
                max_d = max_d.max((f(t, obj) - p0).norm());
            }
        }
        max_d
    }

    #[test]
    fn all_slot_engines_produce_movement() {
        let show = load_show();
        let poses = show_poses(&show);
        assert!(!poses.is_empty(), "show carries a poses section");
        let audio = Arc::new(Mutex::new(AudioState::new()));
        let mut report = Vec::new();
        for slot in show["slots"].as_array().expect("slots") {
            let name = slot["name"].as_str().unwrap();
            let graph = build_graph_from_value(
                &slot["graphJson"],
                &audio.lock().unwrap_or_else(|e| e.into_inner()),
            )
            .unwrap_or_else(|e| panic!("{name}: graph build failed: {e}"));
            let track_ids: Vec<u32> = slot["trackIds"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_u64().unwrap() as u32)
                .collect();
            let f = compile_slot(&graph, audio.clone(), &track_ids, &poses)
                .unwrap_or_else(|e| panic!("{name}: compile failed: {e}"));
            let n = track_ids.len();
            let d = max_displacement(&f, n);
            report.push(format!("{name}: max displacement {d:.3}"));
            assert!(
                d > 1e-3,
                "{name}: engine produces no movement (max displacement {d})"
            );
        }
        eprintln!("\n{}", report.join("\n"));
    }
}
