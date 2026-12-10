// Tests du recall de cue et de la projection is_playing — le chemin le
// plus dangereux du live (kill/respawn de workers, flags, zombies).
#[allow(clippy::field_reassign_with_default, clippy::uninlined_format_args)]
mod recall_tests {
    use crate::commands::cue_commands::recall_cue_inner;
    use crate::commands::merge_commands::collect_movement_infos;
    use crate::commands::state::Shared;
    use crate::Movement;
    use stagespace_engines::{
        AudioState, Cue, CueMode, MergeRuntime, OscProfile, OscReceiver, OscSender, Runtime,
        SpatialChannel,
    };
    use std::collections::{HashMap, HashSet};
    use std::sync::atomic::{AtomicBool, AtomicU64};
    use std::sync::{Arc, Mutex};

    /// Shared headless — tous les composants réels, event_sink = None.
    fn make_shared() -> Shared {
        let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
        let merge =
            MergeRuntime::new("127.0.0.1".to_string(), 0, sender, 60.0).expect("MergeRuntime bind");
        Shared {
            audio_state: Arc::new(Mutex::new(AudioState::new())),
            event_sink: Arc::new(Mutex::new(None)),
            movements: Arc::new(Mutex::new(HashMap::new())),
            poses: Arc::new(Mutex::new(HashMap::new())),
            pending_move_ids: Arc::new(Mutex::new(HashSet::new())),
            move_generation: Arc::new(AtomicU64::new(0)),
            merge_runtime: Arc::new(Mutex::new(merge)),
            recall_in_progress: Arc::new(AtomicBool::new(false)),
            deactivate_gen: Arc::new(AtomicU64::new(0)),
            score_timeline: Arc::new(Mutex::new(Default::default())),
            osc_out_target: Arc::new(Mutex::new(("127.0.0.1".to_string(), 8000))),
            osc_receiver: Arc::new(Mutex::new(OscReceiver::new(0))),
            plugin_registry: None,
            plugins_dir: None,
        }
    }

    fn make_cue() -> Cue {
        Cue {
            id: "cue-1".to_string(),
            schema_version: None,
            name: "Test".to_string(),
            description: String::new(),
            graph: Some(stagespace_engines::GraphJson::default()),
            timestamp: 0.0,
            macros: None,
            track_indices: vec![],
            fade_duration: 0.0,
            cue_number: None,
            global_graph: None,
            signal_graph: None,
            active_move_ids: vec![],
            per_track_depths: vec![],
            manual_positions: HashMap::new(),
            spatial_macros: None,
            object_channels: None,
            channel_modulations: None,
            osc_mappings: None,
            zones: None,
            moves: vec![],
            ..Default::default()
        }
    }

    fn make_movement(id: &str) -> Movement {
        Movement {
            id: id.to_string(),
            name: id.to_string(),
            runtime: Runtime::new(),
            osc_ids: vec![1],
            is_preview: false,
            track_indices: vec![0],
            graph_json: stagespace_engines::GraphJson::default(),
            signal_graph: None,
            duration: 4.0,
            loop_mode: "loop".to_string(),
            direction: "forward".to_string(),
            origin: None,
            generation: 1,
            end_mode: stagespace_engines::EndMode::default(),
            anchor_mode: stagespace_engines::AnchorMode::default(),
            anchor_target: None,
            anchor_pose: None,
        }
    }

    fn circular_graph() -> serde_json::Value {
        serde_json::json!({
            "nodes": [
                {"id": "o", "type": "custom", "position": {"x":0,"y":0},
                 "data": {"label":"Objects","type":"Objects","params":{"n_objects":1}}},
                {"id": "d", "type": "custom", "position": {"x":0,"y":0},
                 "data": {"label":"Duration","type":"Duration","params":{"duration":4.0}}},
                {"id": "e", "type": "custom", "position": {"x":0,"y":0},
                 "data": {"label":"Circular","type":"Circular","params":{"radius":1.0,"n_objects":1}}},
                {"id": "out", "type": "custom", "position": {"x":0,"y":0},
                 "data": {"label":"Output","type":"Output","params":{}}}
            ],
            "edges": [
                {"id":"e1","source":"o","target":"e","targetHandle":"objects"},
                {"id":"e2","source":"d","target":"e","targetHandle":"duration"},
                {"id":"e3","source":"e","target":"out","targetHandle":"in"}
            ]
        })
    }

    #[test]
    fn test_recall_compiles_and_swaps_global_post_process() {
        let sh = make_shared();
        let mut cue = make_cue();
        cue.global_graph = Some(serde_json::from_value(serde_json::json!({
            "nodes": [
                {"id":"input", "type":"custom", "position":{"x":0,"y":0},
                 "data":{"label":"Merge", "type":"Merge", "params":{}}},
                {"id":"scale", "type":"custom", "position":{"x":0,"y":0},
                 "data":{"label":"RadiusScale", "type":"RadiusScale", "params":{"radius_scale":2.0}}},
                {"id":"output", "type":"custom", "position":{"x":0,"y":0},
                 "data":{"label":"Output", "type":"Output", "params":{}}}
            ],
            "edges": [
                {"id":"e1", "source":"input", "target":"scale", "sourceHandle":"out", "targetHandle":"in"},
                {"id":"e2", "source":"scale", "target":"output", "sourceHandle":"out", "targetHandle":"in"}
            ]
        })).unwrap());
        recall_cue_inner(cue, sh.clone()).unwrap();
        let samples = vec![(0.0, 1.0, 0.0, 2.0)];
        assert_eq!(
            sh.merge_runtime
                .lock()
                .unwrap()
                .apply_post_process_to_samples(samples.clone(), 0),
            vec![(0.0, 2.0, 0.0, 4.0)]
        );
        let mut invalid = make_cue();
        invalid.global_graph = Some(stagespace_engines::GraphJson::default());
        assert!(recall_cue_inner(invalid, sh.clone()).is_err());
        assert_eq!(
            sh.merge_runtime
                .lock()
                .unwrap()
                .apply_post_process_to_samples(samples, 0),
            vec![(0.0, 2.0, 0.0, 4.0)]
        );
    }

    #[test]
    fn test_recall_rejects_concurrent_and_releases_flag() {
        let sh = make_shared();
        // Flag pré-posé → rejet, et le flag appartient à l'autre recall
        // (il n'est PAS relâché par le rejet).
        sh.recall_in_progress
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let err = recall_cue_inner(make_cue(), sh.clone()).unwrap_err();
        assert_eq!(err.code, "busy");
        assert!(err.message.contains("already in progress"), "err: {err}");
        assert!(sh
            .recall_in_progress
            .load(std::sync::atomic::Ordering::SeqCst));

        // Recall normal → flag relâché par le guard à la fin.
        sh.recall_in_progress
            .store(false, std::sync::atomic::Ordering::SeqCst);
        recall_cue_inner(make_cue(), sh.clone()).expect("empty recall ok");
        assert!(!sh
            .recall_in_progress
            .load(std::sync::atomic::Ordering::SeqCst));
    }

    #[test]
    fn test_recall_deactivates_moves_not_in_cue() {
        let sh = make_shared();
        {
            let mut mv = sh.movements.lock().unwrap();
            mv.insert("ghost".to_string(), make_movement("ghost"));
        }
        let mut cue = make_cue();
        cue.active_move_ids = vec![]; // ghost n'est pas dans le cue
        recall_cue_inner(cue, sh.clone()).expect("recall");
        assert!(
            sh.movements.lock().unwrap().is_empty(),
            "un move absent du cue doit être désactivé au recall"
        );
    }

    #[test]
    fn test_recall_respawns_move_snapshot() {
        let sh = make_shared();
        // Le move snapshoté doit avoir ses osc_ids dans la liste globale —
        // sinon le merge ne route rien (validation track_indices).
        {
            let mr = sh.merge_runtime.lock().unwrap();
            mr.set_osc_ids(vec![7]);
        }
        let mut cue = make_cue();
        cue.active_move_ids = vec!["mv-a".to_string()];
        cue.moves = vec![stagespace_engines::MoveSnapshot {
            id: "mv-a".to_string(),
            name: "A".to_string(),
            graph_json: serde_json::from_value(circular_graph()).unwrap(),
            signal_graph: None,
            osc_ids: vec![7],
            track_indices: vec![0],
            is_preview: false,
            origin: None,
            duration: 4.0,
            loop_mode: "loop".to_string(),
            direction: "forward".to_string(),
            animation_state: None,
            fade_in: 0.0,
            fade_out: 0.0,
            end_mode: None,
            anchor_mode: None,
            anchor_target: None,
            anchor_pose: None,
            macros: None,
            slot_id: None,
        }];
        recall_cue_inner(cue, sh.clone()).expect("recall with respawn");

        let mv = sh.movements.lock().unwrap();
        assert!(
            mv.contains_key("mv-a"),
            "le move snapshoté doit être respawné"
        );
        let alive = mv["mv-a"].runtime.is_running();
        drop(mv);
        assert!(alive, "le worker respawné doit tourner");
        assert!(
            sh.merge_runtime.lock().unwrap().has_move("mv-a"),
            "le move doit être enregistré dans le merge"
        );
        // Cleanup : stop le worker pour ne pas laisser un thread tourner.
        let m = sh.movements.lock().unwrap().remove("mv-a");
        if let Some(m) = m {
            m.runtime.stop();
        }
    }

    /// Quand le cue porte des snapshots (Phase 5), `moves` est la vérité :
    /// un move running listé dans `moves` mais absent d'`active_move_ids`
    /// (race poll frontend) doit CONTINUER — pas kill-then-respawn.
    #[test]
    fn test_recall_keeps_running_move_listed_in_moves_not_in_active_ids() {
        use crate::commands::merge_commands::{
            parse_direction, parse_loop_mode, spawn_move_for_recall, MoveSpec,
        };
        let sh = make_shared();
        {
            let mr = sh.merge_runtime.lock().unwrap();
            mr.set_osc_ids(vec![7]);
        }
        // Spawn initial via le même chemin que le recall
        let spec = MoveSpec {
            id: "mv-live".to_string(),
            name: "Live".to_string(),
            graph_json: serde_json::from_value(circular_graph()).unwrap(),
            osc_ids: vec![7],
            track_indices: vec![0],
            is_preview: false,
            origin: None,
            duration: 4.0,
            loop_mode: parse_loop_mode("loop"),
            direction: parse_direction("forward"),
            fade: None,
            speed: None,
            spatial_macros: None,
            animation_state: None,
            signal_graph: None,
            end_mode: stagespace_engines::EndMode::default(),
            anchor_mode: stagespace_engines::AnchorMode::default(),
            anchor_target: None,
            anchor_pose: None,
            clear_manual_positions: false,
        };
        spawn_move_for_recall(spec, &sh).expect("initial spawn");
        let gen_before = sh.movements.lock().unwrap()["mv-live"].generation;

        // Cue : le move est dans `moves` mais PAS dans active_move_ids.
        let mut cue = make_cue();
        cue.active_move_ids = vec![];
        cue.moves = vec![stagespace_engines::MoveSnapshot {
            id: "mv-live".to_string(),
            name: "Live".to_string(),
            graph_json: serde_json::from_value(circular_graph()).unwrap(),
            signal_graph: None,
            osc_ids: vec![7],
            track_indices: vec![0],
            is_preview: false,
            origin: None,
            duration: 4.0,
            loop_mode: "loop".to_string(),
            direction: "forward".to_string(),
            animation_state: None,
            fade_in: 0.0,
            fade_out: 0.0,
            end_mode: None,
            anchor_mode: None,
            anchor_target: None,
            anchor_pose: None,
            macros: None,
            slot_id: None,
        }];
        recall_cue_inner(cue, sh.clone()).expect("recall");

        let mv = sh.movements.lock().unwrap();
        let m = mv.get("mv-live").expect("move still present");
        assert_eq!(
            m.generation, gen_before,
            "le move doit continuer (même worker), pas être respawné"
        );
        assert!(m.runtime.is_running());
        drop(mv);
        let m = sh.movements.lock().unwrap().remove("mv-live");
        if let Some(m) = m {
            m.runtime.stop();
        }
    }

    fn signal_graph_json() -> serde_json::Value {
        serde_json::json!({
            "nodes": [
                {"id": "c", "type": "custom", "position": {"x":0,"y":0},
                 "data": {"label":"SignalConst","type":"SignalConst","params":{"value":7.0}}},
                {"id": "o", "type": "custom", "position": {"x":0,"y":0},
                 "data": {"label":"SignalOut","type":"SignalOut","params":{"target":"yaw","amount":2.0}}}
            ],
            "edges": [
                {"id":"e1","source":"c","target":"o","targetHandle":"signal"}
            ]
        })
    }

    #[test]
    fn test_recall_restores_signal_graph_and_resets_when_absent() {
        let sh = make_shared();
        // Cue porteur d'un graph signal → installé dans le merge.
        let mut cue = make_cue();
        cue.signal_graph = Some(serde_json::from_value(signal_graph_json()).unwrap());
        recall_cue_inner(cue, sh.clone()).expect("recall with signal graph");
        let deltas = sh
            .merge_runtime
            .lock()
            .unwrap()
            .eval_signal_deltas(0.0, 1.0 / 60.0);
        assert!(
            (deltas.get("yaw").copied().unwrap_or(0.0) - 14.0).abs() < 1e-9,
            "7.0 * 2.0 = 14 attendu sur yaw, got {deltas:?}"
        );

        // Cue SANS graph signal → reset : la modulation du cue précédent
        // ne doit pas survivre (deltas stales = macros qui bougent seules).
        recall_cue_inner(make_cue(), sh.clone()).expect("recall without signal graph");
        let deltas = sh
            .merge_runtime
            .lock()
            .unwrap()
            .eval_signal_deltas(0.0, 1.0 / 60.0);
        assert!(
            deltas.is_empty(),
            "un cue sans signal graph doit reset la modulation: {deltas:?}"
        );
    }

    #[test]
    fn test_is_playing_requires_worker_and_merge() {
        let sh = make_shared();
        {
            let mut mv = sh.movements.lock().unwrap();
            mv.insert("zombie".to_string(), make_movement("zombie"));
        }
        let infos = {
            let mv = sh.movements.lock().unwrap();
            let mr = sh.merge_runtime.lock().unwrap();
            collect_movement_infos(&mv, &mr)
        };
        // Worker jamais démarré (is_running=false) ET pas dans le merge →
        // is_playing false — un stale-killé ne doit jamais s'afficher "playing".
        assert_eq!(infos.len(), 1);
        assert!(!infos[0].is_playing);
    }

    #[test]
    fn test_tracking_recall_merges_channels_and_keeps_out_of_scope() {
        let sh = make_shared();
        {
            let mr = sh.merge_runtime.lock().unwrap();
            mr.set_object_channel(0, SpatialChannel::Gain, 0.5);
            mr.set_object_channel(1, SpatialChannel::Spread, 0.3);
        }
        let mut cue = make_cue();
        cue.mode = CueMode::Tracking;
        cue.track_indices = vec![1];
        let mut chs = stagespace_engines::SpatialChannels::default();
        chs.gain = Some(0.8);
        cue.object_channels = Some(HashMap::from([(1usize, chs)]));
        recall_cue_inner(cue, sh.clone()).expect("tracking recall");
        let mr = sh.merge_runtime.lock().unwrap();
        let all = mr.object_channels();
        assert_eq!(
            all.get(&0).and_then(|c| c.gain),
            Some(0.5),
            "un canal hors scope garde sa valeur"
        );
        let c1 = all.get(&1).copied().unwrap_or_default();
        assert_eq!(c1.gain, Some(0.8), "le canal du scope est écrit");
        assert_eq!(
            c1.spread,
            Some(0.3),
            "merge par canal — l'existant du même objet est conservé"
        );
    }

    #[test]
    fn test_tracking_recall_merges_depths_by_index() {
        let sh = make_shared();
        {
            let mr = sh.merge_runtime.lock().unwrap();
            mr.set_track_depths(vec![1.0, 1.0, 1.0]);
        }
        let mut cue = make_cue();
        cue.mode = CueMode::Tracking;
        cue.track_indices = vec![1];
        // Vec positionnel aligné sur la liste globale des tracks — seul
        // l'index 1 (scope) doit être appliqué.
        cue.per_track_depths = vec![0.5, 0.2, 0.9];
        recall_cue_inner(cue, sh.clone()).expect("tracking recall");
        let mr = sh.merge_runtime.lock().unwrap();
        assert_eq!(mr.track_depths(), vec![1.0, 0.2, 1.0]);
    }

    #[test]
    fn test_parked_object_survives_full_and_tracking_recall() {
        let sh = make_shared();
        {
            let mr = sh.merge_runtime.lock().unwrap();
            // L'opérateur a repris object 1 à la main → on le parke.
            mr.set_object_channel(1, SpatialChannel::Gain, 0.9);
            mr.park_object(1);
        }
        let mut chs = stagespace_engines::SpatialChannels::default();
        chs.gain = Some(-3.0);
        // Full : clear+set d'un cue qui voudrait écrire object 1 → le
        // canal parké est préservé à travers le clear.
        let mut cue = make_cue();
        cue.object_channels = Some(HashMap::from([(1usize, chs)]));
        recall_cue_inner(cue, sh.clone()).expect("full recall");
        {
            let mr = sh.merge_runtime.lock().unwrap();
            assert_eq!(
                mr.object_channels().get(&1).and_then(|c| c.gain),
                Some(0.9),
                "un objet parké n'est jamais écrit par une cue Full"
            );
        }
        // Tracking : idem — l'objet parké est sauté du merge.
        let mut cue = make_cue();
        cue.mode = CueMode::Tracking;
        cue.object_channels = Some(HashMap::from([(1usize, chs)]));
        recall_cue_inner(cue, sh.clone()).expect("tracking recall");
        {
            let mr = sh.merge_runtime.lock().unwrap();
            assert_eq!(
                mr.object_channels().get(&1).and_then(|c| c.gain),
                Some(0.9),
                "un objet parké est sauté du merge Tracking"
            );
            mr.unpark_object(1);
            mr.clear_parked();
        }
    }

    #[test]
    fn test_tracking_recall_does_not_stop_unlisted_moves() {
        let sh = make_shared();
        {
            let mut mv = sh.movements.lock().unwrap();
            mv.insert("ghost".to_string(), make_movement("ghost"));
        }
        let mut cue = make_cue();
        cue.mode = CueMode::Tracking;
        recall_cue_inner(cue, sh.clone()).expect("tracking recall");
        assert!(
            sh.movements.lock().unwrap().contains_key("ghost"),
            "un cue Tracking ne touche pas aux moves non listés"
        );
    }

    #[test]
    fn test_spawn_aborts_during_recall_and_leaves_no_ghost() {
        // Fenêtre pending/recall : le sweep Full saute les ids pending —
        // le spawn doit s'auto-avorter (abort_on_recall) plutôt que de
        // ré-introduire un move après le sweep. Sinon : worker vivant,
        // absent de toute volonté de recall → orphelin.
        use crate::commands::merge_commands::{spawn_move, MoveSpec};
        let sh = make_shared();
        sh.recall_in_progress
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let spec = MoveSpec {
            id: "mv-pending".to_string(),
            name: "Pending".to_string(),
            graph_json: serde_json::from_value(circular_graph()).unwrap(),
            osc_ids: vec![1],
            track_indices: vec![0],
            is_preview: false,
            origin: None,
            duration: 4.0,
            loop_mode: stagespace_engines::LoopMode::Loop,
            direction: stagespace_engines::PlayDirection::Forward,
            fade: None,
            speed: None,
            spatial_macros: None,
            animation_state: None,
            signal_graph: None,
            end_mode: stagespace_engines::EndMode::default(),
            anchor_mode: stagespace_engines::AnchorMode::default(),
            anchor_target: None,
            anchor_pose: None,
            clear_manual_positions: false,
        };
        let err = spawn_move(spec, &sh).expect_err("spawn doit avorter pendant un recall");
        assert!(
            !sh.movements.lock().unwrap().contains_key("mv-pending"),
            "aucun ghost ne doit être inséré : {err}"
        );
        assert!(
            !sh.merge_runtime.lock().unwrap().has_move("mv-pending"),
            "le merge ne doit pas connaître le move avorté"
        );
    }

    #[test]
    fn test_panic_invalidates_score_timeline_but_stop_all_preserves_it() {
        use crate::commands::merge_commands::move_management::deactivate_all_arc;
        let sh = make_shared();
        // Transport score en cours : le PANIC (honor_end_mode=false) doit
        // invalider sa génération — sinon le scheduler score continue
        // d'ordonnancer et respawne des moves après l'arrêt d'urgence.
        // Un stopAll ordinaire le préserve : le score reste souverain de
        // sa composition (ses propres clips StopAll ne se tuent pas).
        {
            let mut tl = sh.score_timeline.lock().unwrap();
            tl.master_mut().started_at = Some(std::time::Instant::now());
        }
        let gen0 = sh.score_timeline.lock().unwrap().generation;
        deactivate_all_arc(0.5, true, &sh).unwrap();
        {
            let tl = sh.score_timeline.lock().unwrap();
            assert_eq!(
                tl.generation, gen0,
                "stopAll ne doit pas invalider le score"
            );
            assert!(
                tl.master().started_at.is_some(),
                "stopAll laisse le transport score"
            );
        }
        deactivate_all_arc(0.5, false, &sh).unwrap();
        let tl = sh.score_timeline.lock().unwrap();
        assert_eq!(
            tl.generation,
            gen0 + 1,
            "le panic invalide la lecture score"
        );
        assert!(
            tl.master().started_at.is_none(),
            "le panic ferme le transport score"
        );
    }

    #[test]
    fn test_held_zones_survive_recall_scene_zones_replaced() {
        // Coexistence des deux cas : les zones de scène suivent les cues,
        // les entités *tenues* (programmer — busking) survivent au recall.
        let sh = make_shared();
        let make_zone = |held: bool| stagespace_engines::Zone {
            id: stagespace_engines::zones::gen_zone_id(),
            name: "test".to_string(),
            shape: stagespace_engines::zones::ZoneShape::Sphere {
                center: [0.0, 0.0, 0.0],
                radius: 2.0,
            },
            falloff: 0.5,
            channels: stagespace_engines::SpatialChannels::default(),
            objects: None,
            enabled: true,
            effect: None,
            held,
        };
        {
            let mr = sh.merge_runtime.lock().unwrap();
            mr.add_zone(make_zone(false)).expect("scene zone");
            mr.add_zone(make_zone(true)).expect("held zone");
        }
        // Modulations : même concept unifié « programmer vs contenu de
        // scène » — une règle tenue survit, les autres sont remplacées.
        let make_mod = |held: bool| {
            let mut m = stagespace_engines::ChannelModulation::new(
                stagespace_engines::KinematicSource::Speed,
                SpatialChannel::Spread,
                1.0,
            );
            m.held = held;
            m
        };
        {
            let mr = sh.merge_runtime.lock().unwrap();
            mr.add_modulation(make_mod(false)).expect("scene mod");
            mr.add_modulation(make_mod(true)).expect("held mod");
        }
        let mut cue = make_cue();
        cue.zones = Some(vec![make_zone(false)]);
        cue.channel_modulations = Some(vec![make_mod(false)]);
        recall_cue_inner(cue, sh.clone()).expect("recall");
        let mr = sh.merge_runtime.lock().unwrap();
        let mods = mr.modulations();
        assert_eq!(mods.len(), 2, "modulation capturée + survivante");
        assert!(mods.iter().any(|m| m.held), "la modulation tenue survit");
        assert_eq!(mods.iter().filter(|m| !m.held).count(), 1);
        let zones = mr.zones();
        assert_eq!(
            zones.len(),
            2,
            "captured + survivante — got {}",
            zones.len()
        );
        assert!(
            zones.iter().any(|z| z.held),
            "l'entité tenue survit au recall"
        );
        assert_eq!(
            zones.iter().filter(|z| !z.held).count(),
            1,
            "les zones de scène sont remplacées par le snapshot (pas d'empilement)"
        );
    }

    #[test]
    fn test_held_zone_dominates_reinjection_no_stacking() {
        // Dominance console : la cue snapshot contient une zone portant le
        // MÊME id qu'une zone tenue — la version tenue gagne, la version
        // snapshot n'est PAS empilée par-dessus (add_zone ne déduplique
        // pas, le skip à la réinjection est la seule protection).
        let sh = make_shared();
        let shared_id = stagespace_engines::zones::gen_zone_id();
        let make_zone_with_id = |id: &str, name: &str, held: bool| stagespace_engines::Zone {
            id: id.to_string(),
            name: name.to_string(),
            shape: stagespace_engines::zones::ZoneShape::Sphere {
                center: [0.0, 0.0, 0.0],
                radius: 2.0,
            },
            falloff: 0.5,
            channels: stagespace_engines::SpatialChannels::default(),
            objects: None,
            enabled: true,
            effect: None,
            held,
        };
        {
            let mr = sh.merge_runtime.lock().unwrap();
            // Zone tenue — l'opérateur l'a modifiée à la main (nom "live-edit").
            mr.add_zone(make_zone_with_id(&shared_id, "live-edit", true))
                .expect("held zone");
        }
        let mut cue = make_cue();
        // La cue transporte la version de la partition (nom "score-version").
        cue.zones = Some(vec![make_zone_with_id(&shared_id, "score-version", false)]);
        recall_cue_inner(cue, sh.clone()).expect("recall");
        let mr = sh.merge_runtime.lock().unwrap();
        let zones = mr.zones();
        assert_eq!(
            zones.len(),
            1,
            "pas d'empilement — la version snapshot est skippée, got {}",
            zones.len()
        );
        assert_eq!(zones[0].name, "live-edit", "la version tenue domine");
        assert!(zones[0].held, "l'état tenu est préservé au recall");
    }

    #[test]
    fn test_held_modulation_dominates_reinjection_no_stacking() {
        // Même dominance côté modulations — par id de règle.
        let sh = make_shared();
        let make_mod_with_scale = |id: &str, scale: f64, held: bool| {
            let mut m = stagespace_engines::ChannelModulation::new(
                stagespace_engines::KinematicSource::Speed,
                SpatialChannel::Spread,
                scale,
            );
            m.id = id.to_string();
            m.held = held;
            m
        };
        {
            let mr = sh.merge_runtime.lock().unwrap();
            // Modulation tenue — gain retouché à la main (2.5).
            mr.add_modulation(make_mod_with_scale("mod-1", 2.5, true))
                .expect("held mod");
        }
        let mut cue = make_cue();
        cue.channel_modulations = Some(vec![make_mod_with_scale("mod-1", 1.0, false)]);
        recall_cue_inner(cue, sh.clone()).expect("recall");
        let mr = sh.merge_runtime.lock().unwrap();
        let mods = mr.modulations();
        assert_eq!(
            mods.len(),
            1,
            "pas d'empilement — la version snapshot est skippée, got {}",
            mods.len()
        );
        assert!(
            (mods[0].scale - 2.5).abs() < 1e-6,
            "la version tenue domine (scale {})",
            mods[0].scale
        );
        assert!(mods[0].held, "l'état tenu est préservé au recall");
    }

    #[test]
    fn test_release_all_held_clears_flags_without_destroying() {
        // La primitive que store_cue invoque en fin de capture : release =
        // sortie du programmer sans destruction. L'entité devient vulnérable
        // au prochain recall (elle sera remplacée par le snapshot), elle n'est
        // pas supprimée — c'est le « Clear » de la console.
        let sh = make_shared();
        let make_zone = |held: bool| stagespace_engines::Zone {
            id: stagespace_engines::zones::gen_zone_id(),
            name: "test".to_string(),
            shape: stagespace_engines::zones::ZoneShape::Sphere {
                center: [0.0, 0.0, 0.0],
                radius: 2.0,
            },
            falloff: 0.5,
            channels: stagespace_engines::SpatialChannels::default(),
            objects: None,
            enabled: true,
            effect: None,
            held,
        };
        let make_mod = |held: bool| {
            let mut m = stagespace_engines::ChannelModulation::new(
                stagespace_engines::KinematicSource::Speed,
                SpatialChannel::Spread,
                1.0,
            );
            m.held = held;
            m
        };
        {
            let mr = sh.merge_runtime.lock().unwrap();
            mr.add_zone(make_zone(true)).expect("held zone");
            mr.add_modulation(make_mod(true)).expect("held mod");
            assert_eq!(mr.held_zone_ids().len(), 1, "une zone tenue avant release");
            assert_eq!(
                mr.held_modulation_ids().len(),
                1,
                "une modulation tenue avant release"
            );
        }
        sh.merge_runtime.lock().unwrap().release_all_held();
        let mr = sh.merge_runtime.lock().unwrap();
        assert!(mr.held_zone_ids().is_empty(), "plus rien de tenu");
        assert!(mr.held_modulation_ids().is_empty(), "plus rien de tenu");
        assert_eq!(
            mr.zones().len(),
            1,
            "l'entité survit — release ≠ suppression"
        );
        assert_eq!(
            mr.modulations().len(),
            1,
            "l'entité survit — release ≠ suppression"
        );
        assert!(mr.zones().iter().all(|z| !z.held), "flags effacés");
    }

    fn make_zone_named(id: &str, name: &str, held: bool) -> stagespace_engines::Zone {
        stagespace_engines::Zone {
            id: id.to_string(),
            name: name.to_string(),
            shape: stagespace_engines::zones::ZoneShape::Sphere {
                center: [0.0, 0.0, 0.0],
                radius: 2.0,
            },
            falloff: 0.5,
            channels: stagespace_engines::SpatialChannels::default(),
            objects: None,
            enabled: true,
            effect: None,
            held,
        }
    }

    #[test]
    fn test_partial_recall_upserts_selection_never_clears() {
        // Sémantique D2 fondatrice : un recall partiel ne touche QUE la
        // sélection — upsert pur, jamais de clear. Une zone live hors
        // sélection survit, une zone du cue hors sélection n'est pas
        // appliquée, une zone sélectionnée est upsertée.
        use crate::commands::cue_commands::{recall_cue_partial_inner, PartialRecallSelection};
        let sh = make_shared();
        {
            let mr = sh.merge_runtime.lock().unwrap();
            // Zone live existante — absente du cue : doit survivre (Tracking
            // complet l'aurait détruite par clear_zones, le partiel non).
            mr.add_zone(make_zone_named("z-live", "live-only", false))
                .expect("live zone");
        }
        let mut cue = make_cue();
        cue.zones = Some(vec![
            make_zone_named("z-a", "cue-a", false),
            make_zone_named("z-b", "cue-b", false),
        ]);
        let sel = PartialRecallSelection {
            zone_ids: vec!["z-a".to_string()], // z-b dans le cue mais NON sélectionnée
            ..Default::default()
        };
        recall_cue_partial_inner(cue, sel, sh.clone()).expect("partial recall");
        let mr = sh.merge_runtime.lock().unwrap();
        let zones = mr.zones();
        let names: Vec<&str> = zones.iter().map(|z| z.name.as_str()).collect();
        assert!(
            names.contains(&"live-only"),
            "la zone live hors sélection survit — upsert pur, got {names:?}"
        );
        assert!(
            names.contains(&"cue-a"),
            "la zone sélectionnée est appliquée"
        );
        assert!(
            !names.contains(&"cue-b"),
            "la zone non sélectionnée n'est PAS appliquée"
        );
        assert_eq!(zones.len(), 2, "exactement live + sélectionnée");
    }

    #[test]
    fn test_partial_recall_updates_existing_zone_in_place_no_stacking() {
        // Une zone sélectionnée dont l'id existe déjà live est UPDATÉE en
        // place — pas empilée (add_zone ne déduplique pas, l'upsert par id
        // est le seul chemin correct).
        use crate::commands::cue_commands::{recall_cue_partial_inner, PartialRecallSelection};
        let sh = make_shared();
        {
            let mr = sh.merge_runtime.lock().unwrap();
            mr.add_zone(make_zone_named("z-a", "live-version", false))
                .expect("zone");
        }
        let mut cue = make_cue();
        cue.zones = Some(vec![make_zone_named("z-a", "cue-version", false)]);
        let sel = PartialRecallSelection {
            zone_ids: vec!["z-a".to_string()],
            ..Default::default()
        };
        recall_cue_partial_inner(cue, sel, sh.clone()).expect("partial recall");
        let mr = sh.merge_runtime.lock().unwrap();
        let zones = mr.zones();
        assert_eq!(zones.len(), 1, "pas d'empilement — update in place");
        assert_eq!(
            zones[0].name, "cue-version",
            "la version cue a remplacé la live"
        );
    }

    #[test]
    fn test_partial_recall_dominance_held_zone_not_overwritten() {
        // Cohérence console : même sélectionnée explicitement, une zone
        // TENUE n'est pas écrasée — pas d'exception invisible à la
        // dominance, l'opérateur qui veut la version cue relâche d'abord.
        use crate::commands::cue_commands::{recall_cue_partial_inner, PartialRecallSelection};
        let sh = make_shared();
        {
            let mr = sh.merge_runtime.lock().unwrap();
            mr.add_zone(make_zone_named("z-a", "held-version", true))
                .expect("held zone");
        }
        let mut cue = make_cue();
        cue.zones = Some(vec![make_zone_named("z-a", "cue-version", false)]);
        let sel = PartialRecallSelection {
            zone_ids: vec!["z-a".to_string()],
            ..Default::default()
        };
        recall_cue_partial_inner(cue, sel, sh.clone()).expect("partial recall");
        let mr = sh.merge_runtime.lock().unwrap();
        let zones = mr.zones();
        assert_eq!(zones.len(), 1);
        assert_eq!(
            zones[0].name, "held-version",
            "la dominance prime même sur une sélection explicite"
        );
        assert!(zones[0].held);
    }

    #[test]
    fn test_partial_recall_positions_only_selected_objects() {
        // Positions : upsert par objet — seuls les objets sélectionnés sont
        // écrits, les positions live des autres ne bougent pas, les positions
        // du cue hors sélection ne sont pas appliquées.
        use crate::commands::cue_commands::{recall_cue_partial_inner, PartialRecallSelection};
        let sh = make_shared();
        {
            let mr = sh.merge_runtime.lock().unwrap();
            mr.set_manual_position(5, [9.0, 9.0, 9.0]); // live, hors cue
        }
        let mut cue = make_cue();
        cue.manual_positions.insert(0, [1.0, 0.0, 0.0]);
        cue.manual_positions.insert(1, [2.0, 0.0, 0.0]);
        let sel = PartialRecallSelection {
            position_objects: vec![0], // obj 1 dans le cue mais non sélectionné
            ..Default::default()
        };
        recall_cue_partial_inner(cue, sel, sh.clone()).expect("partial recall");
        let mr = sh.merge_runtime.lock().unwrap();
        assert_eq!(
            mr.manual_position(0),
            Some([1.0, 0.0, 0.0]),
            "objet sélectionné appliqué"
        );
        assert_eq!(
            mr.manual_position(1),
            None,
            "objet du cue hors sélection non appliqué"
        );
        assert_eq!(
            mr.manual_position(5),
            Some([9.0, 9.0, 9.0]),
            "position live hors cue intacte — jamais de clear"
        );
    }

    #[test]
    fn test_partial_recall_empty_selection_is_noop() {
        // Sélection vide = rien ne se passe du tout — pas d'effet de bord.
        use crate::commands::cue_commands::{recall_cue_partial_inner, PartialRecallSelection};
        let sh = make_shared();
        {
            let mr = sh.merge_runtime.lock().unwrap();
            mr.add_zone(make_zone_named("z-live", "live", false))
                .expect("zone");
        }
        let mut cue = make_cue();
        cue.zones = Some(vec![make_zone_named("z-a", "cue-a", false)]);
        recall_cue_partial_inner(cue, PartialRecallSelection::default(), sh.clone())
            .expect("partial recall");
        let mr = sh.merge_runtime.lock().unwrap();
        assert_eq!(mr.zones().len(), 1, "rien appliqué");
    }

    #[test]
    fn test_extract_to_live_zones_held_positions_placed() {
        // CO2 — extraction vers live : placement chirurgical, pas exécution.
        // Les zones extraites naissent TENUES (toucher = tenir — l'opérateur
        // qui place est propriétaire), même si le snapshot les stocke libres.
        // Les positions sont placées, la zone live hors sélection survit.
        use crate::commands::cue_commands::{extract_cue_to_live_inner, PartialRecallSelection};
        let sh = make_shared();
        {
            let mr = sh.merge_runtime.lock().unwrap();
            mr.add_zone(make_zone_named("z-live", "live-only", false))
                .expect("live zone");
        }
        let mut cue = make_cue();
        cue.zones = Some(vec![
            make_zone_named("z-a", "cue-a", false), // stockée libre dans la cue
            make_zone_named("z-b", "cue-b", false),
        ]);
        cue.manual_positions.insert(0, [3.0, 1.0, 0.0]);
        let sel = PartialRecallSelection {
            zone_ids: vec!["z-a".to_string()],
            position_objects: vec![0],
            ..Default::default()
        };
        extract_cue_to_live_inner(cue, sel, sh.clone()).expect("extract");
        let mr = sh.merge_runtime.lock().unwrap();
        let zones = mr.zones();
        let za = zones.iter().find(|z| z.id == "z-a").expect("z-a placée");
        assert!(
            za.held,
            "la zone extraite naît TENUE — extraction = acte opérateur"
        );
        assert!(
            zones.iter().any(|z| z.id == "z-live"),
            "la zone live hors sélection survit"
        );
        assert!(
            !zones.iter().any(|z| z.id == "z-b"),
            "la zone non sélectionnée n'est pas extraite"
        );
        assert_eq!(
            mr.manual_position(0),
            Some([3.0, 1.0, 0.0]),
            "position extraite placée"
        );
    }

    #[test]
    fn test_extract_to_live_overwrites_held_same_id_is_the_touch() {
        // Pas de dominance à l'extraction : écraser une entité tenue du
        // même id est l'intention même — l'extraction EST le toucher.
        use crate::commands::cue_commands::{extract_cue_to_live_inner, PartialRecallSelection};
        let sh = make_shared();
        {
            let mr = sh.merge_runtime.lock().unwrap();
            mr.add_zone(make_zone_named("z-a", "held-live-version", true))
                .expect("held zone");
        }
        let mut cue = make_cue();
        cue.zones = Some(vec![make_zone_named("z-a", "cue-version", false)]);
        let sel = PartialRecallSelection {
            zone_ids: vec!["z-a".to_string()],
            ..Default::default()
        };
        extract_cue_to_live_inner(cue, sel, sh.clone()).expect("extract");
        let mr = sh.merge_runtime.lock().unwrap();
        let zones = mr.zones();
        assert_eq!(zones.len(), 1, "update in place — pas d'empilement");
        assert_eq!(
            zones[0].name, "cue-version",
            "l'extraction écrase la tenue — toucher délibéré"
        );
        assert!(zones[0].held, "et reste tenue — propriété opérateur");
    }

    #[test]
    fn test_extract_to_live_never_spawns_moves() {
        // Un move sélectionné n'est PAS spawné — extraction ≠ exécution.
        // La destination d'un move extrait est la library (frontend).
        use crate::commands::cue_commands::{extract_cue_to_live_inner, PartialRecallSelection};
        let sh = make_shared();
        let cue = make_cue();
        let sel = PartialRecallSelection {
            move_ids: vec!["whatever".to_string()],
            ..Default::default()
        };
        extract_cue_to_live_inner(cue, sel, sh.clone()).expect("extract");
        let mr = sh.merge_runtime.lock().unwrap();
        assert!(
            !mr.has_move("whatever"),
            "aucun move spawné par l'extraction"
        );
    }

    // ─── CO5 — capture ×3 : scope capture-time, Store held_only, release ───

    fn make_store_request() -> crate::commands::cue_commands::StoreCueRequest {
        // StoreCueRequest n'expose pas de constructeur — la désérialisation
        // serde est le chemin honnête (même forme que le frontend).
        serde_json::from_value(serde_json::json!({
            "name": "cap",
            "description": "",
            "graph": { "nodes": [], "edges": [] },
            "macros": null,
            "spatial_macros": null,
            "track_indices": [],
            "fade_duration": 1.0,
            "cue_number": null,
            "global_graph": null,
            "signal_graph": null,
            "active_move_ids": [],
            "per_track_depths": [],
            "manual_positions": { "0": [1.0, 2.0, 3.0] },
            "mode": "Full",
            "scope": {
                "moves": true, "channels": true, "positions": true, "zones": true,
                "global_graph": true, "signal_graph": true, "macros": true, "osc_mappings": true
            },
            "pre_wait": 0.0,
            "follow": null,
            "timecode": null
        }))
        .expect("request valide")
    }

    fn add_test_zone(sh: &crate::commands::state::Shared, held: bool) {
        let z = stagespace_engines::Zone {
            id: stagespace_engines::zones::gen_zone_id(),
            name: if held { "held-z" } else { "free-z" }.to_string(),
            shape: stagespace_engines::zones::ZoneShape::Sphere {
                center: [0.0, 0.0, 0.0],
                radius: 2.0,
            },
            falloff: 0.5,
            channels: stagespace_engines::SpatialChannels::default(),
            objects: None,
            enabled: true,
            effect: None,
            held,
        };
        sh.merge_runtime.lock().unwrap().add_zone(z).expect("zone");
    }

    #[test]
    fn test_capture_scoped_filters_categories_in_full_mode() {
        // CO5 — avant le chantier le scope ne filtrait qu'en Tracking ;
        // la capture par scope du tableau D4 l'applique quel que soit le
        // mode : positions=false → positions vides, zones présentes.
        let sh = make_shared();
        add_test_zone(&sh, false);
        let mut req = make_store_request();
        req.capture_scoped = Some(true);
        req.scope.positions = false;
        let cue = crate::commands::cue_commands::store_cue_inner(req, sh).expect("capture");
        assert!(
            cue.manual_positions.is_empty() && cue.per_track_depths.is_empty(),
            "positions hors scope — non capturées"
        );
        assert!(
            cue.zones.as_ref().map(|z| z.len()).unwrap_or(0) == 1,
            "zones dans le scope — capturées"
        );
    }

    #[test]
    fn test_capture_full_mode_without_scoped_flag_captures_everything() {
        // Compat : sans capture_scoped, une cue Full capture tout même si
        // des flags scope sont faux (le scope n'a de sens qu'en Tracking /
        // capture explicite) — comportement historique préservé.
        let sh = make_shared();
        let mut req = make_store_request();
        req.scope.positions = false;
        let cue = crate::commands::cue_commands::store_cue_inner(req, sh).expect("capture");
        assert_eq!(
            cue.manual_positions.len(),
            1,
            "sans capture_scoped le filtrage ne s'applique pas en Full"
        );
    }

    #[test]
    fn test_store_held_only_captures_programmer_only() {
        // CO5 lecture B — Store = le programmer : zones tenues uniquement,
        // positions manuelles (touchées par nature). Depuis la décision owner
        // (chantier CONSOLE) les channels ONT une sémantique tenue — celui
        // du test est écrit par le runtime direct (machine), donc non tenu
        // et exclu. Les flags sont strips.
        let sh = make_shared();
        add_test_zone(&sh, true);
        add_test_zone(&sh, false);
        {
            // Un channel statique existe au runtime — il ne doit PAS entrer.
            let mr = sh.merge_runtime.lock().unwrap();
            mr.set_object_channel(0, SpatialChannel::Gain, 0.5);
        }
        let mut req = make_store_request();
        req.held_only = Some(true);
        let cue = crate::commands::cue_commands::store_cue_inner(req, sh.clone()).expect("capture");
        let zones = cue.zones.as_ref().expect("zones capturées");
        assert_eq!(zones.len(), 1, "seule la zone tenue entre dans le Store");
        assert_eq!(zones[0].name, "held-z");
        assert!(
            !zones[0].held,
            "la partition ne porte jamais l'état tenu (strip)"
        );
        assert!(
            cue.object_channels.is_none(),
            "channel écrit SANS tenue (machine) — pas dans le programmer, exclu du Store"
        );
        assert_eq!(
            cue.manual_positions.len(),
            1,
            "positions manuelles — touchées par nature, incluses"
        );
    }

    #[test]
    fn test_store_held_only_includes_held_channels() {
        // Décision owner — les object channels rejoignent le programmer :
        // une paire (objet, canal) TENUE entre dans le Store, filtrée par
        // paire — les canaux non tenus du MÊME objet restent dehors.
        let sh = make_shared();
        {
            let mr = sh.merge_runtime.lock().unwrap();
            // gain tenu + spread libre sur le même objet — le filtrage est
            // par paire, pas par objet.
            mr.set_object_channel(0, SpatialChannel::Gain, 0.5);
            mr.set_object_channel(0, SpatialChannel::Spread, 0.8);
            mr.mark_channel_held(0, SpatialChannel::Gain);
        }
        let mut req = make_store_request();
        req.held_only = Some(true);
        let cue = crate::commands::cue_commands::store_cue_inner(req, sh.clone()).expect("capture");
        let channels = cue
            .object_channels
            .as_ref()
            .expect("channels tenus capturés");
        let entry = channels.get(&0).expect("objet 0 capturé");
        assert_eq!(entry.gain, Some(0.5), "gain tenu — capturé");
        assert_eq!(entry.spread, None, "spread libre — filtré par paire");
    }

    #[test]
    fn test_recall_does_not_overwrite_held_channel() {
        // Dominance console — même sémantique que zones/modulations : une
        // paire tenue n'est jamais écrasée par la version cue.
        let sh = make_shared();
        {
            let mr = sh.merge_runtime.lock().unwrap();
            mr.set_object_channel(0, SpatialChannel::Gain, 0.9);
            mr.mark_channel_held(0, SpatialChannel::Gain);
        }
        let mut cue = make_cue();
        let mut channels = std::collections::HashMap::new();
        let mut entry = stagespace_engines::SpatialChannels::default();
        entry.set(SpatialChannel::Gain, 0.1);
        channels.insert(0usize, entry);
        cue.object_channels = Some(channels);
        recall_cue_inner(cue, sh.clone()).expect("recall");
        let mr = sh.merge_runtime.lock().unwrap();
        let live = mr.object_channels();
        assert_eq!(
            live.get(&0).and_then(|c| c.gain),
            Some(0.9),
            "la paire tenue domine la playback — 0.9 conservé, pas 0.1 du cue"
        );
    }

    #[test]
    fn test_release_channel_exits_programmer() {
        // Release explicite — seul chemin de sortie : la paire redevient
        // vulnérable (et le recall suivant l'écrase).
        let sh = make_shared();
        {
            let mr = sh.merge_runtime.lock().unwrap();
            mr.set_object_channel(0, SpatialChannel::Gain, 0.9);
            mr.mark_channel_held(0, SpatialChannel::Gain);
            assert!(mr.is_channel_held(0, SpatialChannel::Gain));
            assert!(mr.release_channel(0, SpatialChannel::Gain));
            assert!(!mr.is_channel_held(0, SpatialChannel::Gain));
        }
        let mut cue = make_cue();
        let mut channels = std::collections::HashMap::new();
        let mut entry = stagespace_engines::SpatialChannels::default();
        entry.set(SpatialChannel::Gain, 0.1);
        channels.insert(0usize, entry);
        cue.object_channels = Some(channels);
        recall_cue_inner(cue, sh.clone()).expect("recall");
        let mr = sh.merge_runtime.lock().unwrap();
        let live = mr.object_channels();
        assert_eq!(
            live.get(&0).and_then(|c| c.gain),
            Some(0.1),
            "après release la partition reprend ses droits"
        );
    }

    #[test]
    fn test_capture_release_false_preserves_programmer() {
        // CO5 — la capture d'update ne doit PAS relâcher : l'opérateur
        // maintient une cue, il n'a rien rangé dans la partition.
        let sh = make_shared();
        add_test_zone(&sh, true);
        let mut req = make_store_request();
        req.release = Some(false);
        let _ = crate::commands::cue_commands::store_cue_inner(req, sh.clone()).expect("capture");
        assert_eq!(
            sh.merge_runtime.lock().unwrap().held_zone_ids().len(),
            1,
            "release=false — le programmer survit à la capture"
        );
    }

    #[test]
    fn test_capture_default_releases_programmer() {
        // Compat/flux Store — sans flag explicite la capture relâche :
        // entrer dans la partition sort les entités du programmer.
        let sh = make_shared();
        add_test_zone(&sh, true);
        let req = make_store_request();
        let _ = crate::commands::cue_commands::store_cue_inner(req, sh.clone()).expect("capture");
        assert!(
            sh.merge_runtime.lock().unwrap().held_zone_ids().is_empty(),
            "release par défaut — entrer dans la partition relâche"
        );
    }
}
