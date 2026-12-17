//! Tests unitaires du séquenceur — sampling de courbes, events,
//! eval_curves multi-scopes.
use super::curves::{eval_curves, sample_curve, write_macro_param, AbsCurves, CurveTarget};
use super::scheduler::{build_events, Ev};
use super::types::*;
use crate::commands::merge_commands::move_management::ActivateMoveRequest;
use crate::commands::state::lock_or_recover;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

fn slot_clip(
    id: &str,
    start_ms: u64,
    duration_ms: Option<u64>,
    repeat_every_ms: Option<u64>,
) -> ScoreClip {
    ScoreClip {
        id: id.to_string(),
        lanes: vec![ScoreLane {
            id: "obj-1".to_string(),
            stacked: false,
        }],
        start_ms,
        duration_ms,
        repeat_every_ms,
        fade_in_ms: None,
        fade_out_ms: None,
        curves: HashMap::new(),
        payload: ScoreClipPayload::Slot {
            request: Box::new(ActivateMoveRequest {
                movement_id: format!("sc-{id}"),
                name: "test".to_string(),
                graph_json: stagespace_engines::GraphJson::default(),
                osc_ids: vec![1],
                track_indices: vec![0],
                is_preview: false,
                origin: None,
                duration: 10.0,
                loop_mode: "loop".to_string(),
                direction: "forward".to_string(),
                animation: None,
                end_mode: stagespace_engines::EndMode::default(),
                anchor_mode: stagespace_engines::AnchorMode::default(),
                anchor_target: None,
                anchor_pose: None,
            }),
            macros: None,
        },
    }
}

fn events_map(evs: &[(u64, Ev)]) -> Vec<(u64, String)> {
    evs.iter()
        .map(|(t, ev)| {
            let desc = match ev {
                Ev::Fire(i, k, off) => format!("fire:{i}:k{k}:+{off}"),
                Ev::EndMove(id, _) => format!("end:{id}"),
            };
            (*t, desc)
        })
        .collect()
}

#[test]
fn repeat_expands_into_bounded_copies() {
    // Fenêtre 10s, période 2s → 5 copies à 0,2,4,6,8 — chacune
    // vit une période (EndMove au prochain pas / fin de fenêtre).
    let clips = vec![slot_clip("c1", 0, Some(10_000), Some(2_000))];
    let evs = events_map(&build_events(&clips, 0));
    assert_eq!(
        evs,
        vec![
            (0, "fire:0:k0:+0".to_string()),
            (2000, "end:sc-c1-0".to_string()),
            (2000, "fire:0:k1:+0".to_string()),
            (4000, "end:sc-c1-1".to_string()),
            (4000, "fire:0:k2:+0".to_string()),
            (6000, "end:sc-c1-2".to_string()),
            (6000, "fire:0:k3:+0".to_string()),
            (8000, "end:sc-c1-3".to_string()),
            (8000, "fire:0:k4:+0".to_string()),
            (10000, "end:sc-c1-4".to_string()),
        ]
    );
}

#[test]
fn repeat_seek_spans_iteration_with_offset() {
    // Seek à 5s : l'itération k2 (4→6s) est à cheval → fire offset
    // 1s à l'instant du seek ; les copies < seek sont mortes.
    let clips = vec![slot_clip("c1", 0, Some(10_000), Some(2_000))];
    let evs = events_map(&build_events(&clips, 5_000));
    assert_eq!(
        evs,
        vec![
            (5000, "fire:0:k2:+1000".to_string()),
            (6000, "end:sc-c1-2".to_string()),
            (6000, "fire:0:k3:+0".to_string()),
            (8000, "end:sc-c1-3".to_string()),
            (8000, "fire:0:k4:+0".to_string()),
            (10000, "end:sc-c1-4".to_string()),
        ]
    );
}

#[test]
fn repeat_without_window_fires_once() {
    // repeat_every sans duration_ms → pas de fenêtre borne → une
    // seule fois (jamais de génération non bornée).
    let clips = vec![slot_clip("c1", 0, None, Some(2_000))];
    let evs = events_map(&build_events(&clips, 0));
    assert_eq!(evs, vec![(0, "fire:0:k0:+0".to_string())]);
}

#[test]
fn non_repeat_clip_unchanged() {
    // Régression : un clip simple garde Fire + EndMove sur l'id de base.
    let clips = vec![slot_clip("c1", 1_000, Some(3_000), None)];
    let evs = events_map(&build_events(&clips, 0));
    assert_eq!(
        evs,
        vec![
            (1000, "fire:0:k0:+0".to_string()),
            (4000, "end:sc-c1".to_string()),
        ]
    );
}

#[test]
fn clip_fade_out_overrides_animation_fade() {
    // fade_out_ms du clip prime sur le fade de l'animation du
    // slot : l'EndMove emporte l'override (utilisé au cut).
    let mut clips = vec![slot_clip("c1", 0, Some(2_000), None)];
    if let ScoreClipPayload::Slot { request, .. } = &mut clips[0].payload {
        request.animation = Some(stagespace_engines::Animation {
            fade_out: 0.5,
            ..Default::default()
        });
    }
    clips[0].fade_out_ms = Some(3_000);
    let evs = build_events(&clips, 0);
    let fade = evs.iter().find_map(|(_, ev)| match ev {
        Ev::EndMove(_, f) => Some(*f),
        _ => None,
    });
    assert_eq!(fade, Some(3.0)); // 3 000 ms → 3 s, pas le 0.5 du slot
}

#[test]
fn clip_fade_inherited_when_unset() {
    // Sans override : l'EndMove retombe sur le fade de l'animation.
    let mut clips = vec![slot_clip("c1", 0, Some(2_000), None)];
    if let ScoreClipPayload::Slot { request, .. } = &mut clips[0].payload {
        request.animation = Some(stagespace_engines::Animation {
            fade_out: 1.25,
            ..Default::default()
        });
    }
    let evs = build_events(&clips, 0);
    let fade = evs.iter().find_map(|(_, ev)| match ev {
        Ev::EndMove(_, f) => Some(*f),
        _ => None,
    });
    assert_eq!(fade, Some(1.25));
}

#[test]
fn new_fields_default_on_old_wire_payloads() {
    // Compat arrière : un ScoreClip sérialisé avant fades/stacked
    // (les trois champs absents) se désérialise avec les défauts.
    let json = r#"{"id":"c1","start_ms":0,
        "payload":{"kind":"StopAll"}}"#;
    let c: ScoreClip = serde_json::from_str(json).unwrap();
    assert_eq!(c.fade_in_ms, None);
    assert_eq!(c.fade_out_ms, None);
    assert!(c.lanes.is_empty());
    assert!(c.curves.is_empty());
}

#[test]
fn curve_samples_linear_between_keyframes() {
    let kfs = vec![
        ScoreKeyframe {
            t: 0,
            v: 1.0,
            interp: ScoreInterp::Linear,
            tin: None,
            tout: None,
        },
        ScoreKeyframe {
            t: 4_000,
            v: 2.0,
            interp: ScoreInterp::Linear,
            tin: None,
            tout: None,
        },
        ScoreKeyframe {
            t: 8_000,
            v: 0.0,
            interp: ScoreInterp::Linear,
            tin: None,
            tout: None,
        },
    ];
    // Bords : clamp avant le premier / après le dernier point.
    assert_eq!(sample_curve(&kfs, 0), Some(1.0));
    assert_eq!(sample_curve(&kfs, 8_000), Some(0.0));
    assert_eq!(sample_curve(&kfs, 20_000), Some(0.0));
    // Milieu de rampe montante puis descendante.
    assert_eq!(sample_curve(&kfs, 2_000), Some(1.5));
    assert_eq!(sample_curve(&kfs, 6_000), Some(1.0));
    // Exactement sur un keyframe.
    assert_eq!(sample_curve(&kfs, 4_000), Some(2.0));
    // Cas limites.
    assert_eq!(sample_curve(&[], 100), None);
    assert_eq!(
        sample_curve(
            &[ScoreKeyframe {
                t: 500,
                v: 3.0,
                interp: ScoreInterp::Linear,
                tin: None,
                tout: None,
            }],
            0
        ),
        Some(3.0)
    );
}

#[test]
fn curve_samples_step_and_smooth_interps() {
    // step : la valeur du keyframe tient jusqu'au suivant (front
    // montant au keyframe lui-même, pas avant).
    let step = vec![
        ScoreKeyframe {
            t: 0,
            v: 1.0,
            interp: ScoreInterp::Step,
            tin: None,
            tout: None,
        },
        ScoreKeyframe {
            t: 4_000,
            v: 3.0,
            interp: ScoreInterp::Step,
            tin: None,
            tout: None,
        },
    ];
    assert_eq!(sample_curve(&step, 1_999), Some(1.0));
    assert_eq!(sample_curve(&step, 4_000), Some(3.0));
    // smooth : smoothstep f²(3−2f) — milieu = moyenne, quart =
    // 0.156·Δ (ease in), pas de dépassement.
    let smooth = vec![
        ScoreKeyframe {
            t: 0,
            v: 0.0,
            interp: ScoreInterp::Smooth,
            tin: None,
            tout: None,
        },
        ScoreKeyframe {
            t: 4_000,
            v: 4.0,
            interp: ScoreInterp::Smooth,
            tin: None,
            tout: None,
        },
    ];
    assert_eq!(sample_curve(&smooth, 2_000), Some(2.0));
    let q = sample_curve(&smooth, 1_000).unwrap();
    assert!((q - 4.0 * (0.25 * 0.25 * (3.0 - 0.5))).abs() < 1e-9);
    // Linear reste le défaut serde — payload sans `interp` lit linear.
    let legacy: ScoreKeyframe = serde_json::from_str(r#"{"t":100,"v":2.5}"#).unwrap();
    assert_eq!(legacy.interp, ScoreInterp::Linear);
}

#[test]
fn write_macro_param_updates_axes_independently() {
    let m = stagespace_engines::MacroState::new();
    // Aliases offset_* == shift_* (convention overrides/signal).
    write_macro_param(&m, "shift_x", 2.0);
    write_macro_param(&m, "offset_y", -1.0);
    let s = m.get_shift();
    assert_eq!(s.x, 2.0);
    assert_eq!(s.y, -1.0);
    assert_eq!(s.z, 0.0);
    // Rotation : un axe modifié n'écrase pas les deux autres.
    m.set_rotation(10.0, 20.0, 30.0);
    write_macro_param(&m, "pitch", 99.0);
    let (y, p, r) = m.get_rotation();
    assert_eq!((y, p, r), (10.0, 99.0, 30.0));
    // Scalaires.
    write_macro_param(&m, "speed", 2.5);
    write_macro_param(&m, "radius_scale", 1.4);
    write_macro_param(&m, "height_offset", -3.0);
    assert_eq!(m.get_speed(), 2.5);
    assert_eq!(m.get_radius_scale(), 1.4);
    assert_eq!(m.get_height_offset(), -3.0);
    // Param inconnu → no-op (pas de panic).
    write_macro_param(&m, "bogus", 1.0);
}

#[test]
fn eval_curves_writes_per_move_and_global_scopes() {
    // Clip-scoped → le MacroState du move ; master → celui du
    // merge. Les deux scopes restent disjoints (contrat
    // MacroScope : un param piloté par UN scope).
    let move_macros = stagespace_engines::MacroState::new();
    let merge_macros = stagespace_engines::MacroState::new();
    let mut curves = HashMap::new();
    curves.insert(
        "speed".to_string(),
        vec![
            ScoreKeyframe {
                t: 0,
                v: 1.0,
                interp: ScoreInterp::Linear,
                tin: None,
                tout: None,
            },
            ScoreKeyframe {
                t: 2_000,
                v: 3.0,
                interp: ScoreInterp::Linear,
                tin: None,
                tout: None,
            },
        ],
    );
    // Blend params — côté merge (`merge:` prefix), pas le worker.
    curves.insert(
        "merge:weight".to_string(),
        vec![
            ScoreKeyframe {
                t: 0,
                v: 1.0,
                interp: ScoreInterp::Linear,
                tin: None,
                tout: None,
            },
            ScoreKeyframe {
                t: 2_000,
                v: 1.8,
                interp: ScoreInterp::Linear,
                tin: None,
                tout: None,
            },
        ],
    );
    curves.insert(
        "merge:priority".to_string(),
        vec![
            ScoreKeyframe {
                t: 0,
                v: 0.0,
                interp: ScoreInterp::Linear,
                tin: None,
                tout: None,
            },
            ScoreKeyframe {
                t: 2_000,
                v: 8.0,
                interp: ScoreInterp::Linear,
                tin: None,
                tout: None,
            },
        ],
    );
    let mut targets = HashMap::new();
    targets.insert(
        "sc-c1".to_string(),
        CurveTarget {
            macros: Arc::new(move_macros),
            param_deltas: Arc::new(Mutex::new(HashMap::new())),
            param_targets: HashMap::new(),
            t0_ms: 1_000, // clip à 1s → t local = cursor - 1s
            curves,
        },
    );
    let mut master = HashMap::new();
    master.insert(
        "shift_y".to_string(),
        vec![
            ScoreKeyframe {
                t: 0,
                v: 0.0,
                interp: ScoreInterp::Linear,
                tin: None,
                tout: None,
            },
            ScoreKeyframe {
                t: 4_000,
                v: 4.0,
                interp: ScoreInterp::Linear,
                tin: None,
                tout: None,
            },
        ],
    );
    let mv = targets["sc-c1"].macros.clone();
    let osc_source: stagespace_engines::signal_compiler::SignalOscSource = std::sync::Arc::new(
        std::sync::RwLock::new(std::sync::Arc::new(std::sync::Mutex::new(HashMap::new()))),
    );
    let modulation = HashMap::from([(
        "/score/energy".to_string(),
        vec![
            ScoreKeyframe {
                t: 0,
                v: 0.0,
                interp: ScoreInterp::Linear,
                tin: None,
                tout: None,
            },
            ScoreKeyframe {
                t: 4_000,
                v: 1.0,
                interp: ScoreInterp::Linear,
                tin: None,
                tout: None,
            },
        ],
    )]);
    let merge_rt = Arc::new(Mutex::new(
        stagespace_engines::MergeRuntime::new(
            "127.0.0.1".into(),
            8000,
            stagespace_engines::OscSender::default(),
            60.0,
        )
        .expect("merge runtime"),
    ));
    // Le move doit exister dans active_moves pour que les setters
    // merge:weight/priority aient une cible.
    merge_rt
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .register_move(
            "sc-c1".to_string(),
            Arc::new(stagespace_engines::PositionBuffer::new()),
            vec![0],
            vec![0],
            false,
            stagespace_engines::EndMode::default(),
        );
    // Courbes des lanes objet : `depth` → set_track_depth,
    // canal nommé → set_object_channel — vrais params runtime.
    let object_curves = HashMap::from([(
        0usize,
        HashMap::from([
            (
                "depth".to_string(),
                vec![
                    ScoreKeyframe {
                        t: 0,
                        v: 1.0,
                        interp: ScoreInterp::Linear,
                        tin: None,
                        tout: None,
                    },
                    ScoreKeyframe {
                        t: 4_000,
                        v: 0.0,
                        interp: ScoreInterp::Linear,
                        tin: None,
                        tout: None,
                    },
                ],
            ),
            (
                "spread".to_string(),
                vec![ScoreKeyframe {
                    t: 0,
                    v: 60.0,
                    interp: ScoreInterp::Step,
                    tin: None,
                    tout: None,
                }],
            ),
            (
                "pos.x".to_string(),
                vec![ScoreKeyframe {
                    t: 0,
                    v: 7.0,
                    interp: ScoreInterp::Step,
                    tin: None,
                    tout: None,
                }],
            ),
            (
                "pos.z".to_string(),
                vec![
                    ScoreKeyframe {
                        t: 0,
                        v: 0.0,
                        interp: ScoreInterp::Linear,
                        tin: None,
                        tout: None,
                    },
                    ScoreKeyframe {
                        t: 4_000,
                        v: 4.0,
                        interp: ScoreInterp::Linear,
                        tin: None,
                        tout: None,
                    },
                ],
            ),
        ]),
    )]);
    // Takeover partiel : `pos.y` sans courbe garde la valeur de la
    // manual_position déjà posée (ici 9.0).
    merge_rt
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .set_manual_position(0, [0.0, 9.0, 0.0]);
    // Courbes SPATIALFX : `ksmooth` → lissage cinématique ;
    // `zone:<i>:<field>`/`mod:<key>:<field>` → patch en place des
    // tables manuelles (la courbe réécrit la définition, jamais
    // l'influence évaluée par le merge).
    {
        let rt = merge_rt.lock().unwrap_or_else(|e| e.into_inner());
        rt.add_zone(stagespace_engines::Zone {
            id: stagespace_engines::zones::gen_zone_id(),
            name: "test".to_string(),
            shape: stagespace_engines::ZoneShape::Sphere {
                center: [0.0, 0.0, 0.0],
                radius: 2.0,
            },
            falloff: 1.0,
            channels: stagespace_engines::SpatialChannels::default(),
            objects: None,
            enabled: true,
            effect: Some(stagespace_engines::zones::ZoneEffect::Repel { strength: 1.0 }),
            held: false,
        })
        .expect("zone");
        rt.add_modulation(stagespace_engines::ChannelModulation::new(
            stagespace_engines::KinematicSource::Speed,
            stagespace_engines::osc_sender::SpatialChannel::Spread,
            1.5,
        ))
        .expect("modulation");
    }
    let spatial_fx_curves = HashMap::from([
        (
            "ksmooth".to_string(),
            vec![ScoreKeyframe {
                t: 0,
                v: 0.9,
                interp: ScoreInterp::Step,
                tin: None,
                tout: None,
            }],
        ),
        (
            "zone:0:falloff".to_string(),
            vec![ScoreKeyframe {
                t: 0,
                v: 3.0,
                interp: ScoreInterp::Step,
                tin: None,
                tout: None,
            }],
        ),
        (
            "zone:0:enabled".to_string(),
            vec![ScoreKeyframe {
                t: 0,
                v: 0.0,
                interp: ScoreInterp::Step,
                tin: None,
                tout: None,
            }],
        ),
        (
            "zone:0:strength".to_string(),
            vec![ScoreKeyframe {
                t: 0,
                v: 5.0,
                interp: ScoreInterp::Step,
                tin: None,
                tout: None,
            }],
        ),
        (
            "mod:speed>spread:scale".to_string(),
            vec![ScoreKeyframe {
                t: 0,
                v: 4.0,
                interp: ScoreInterp::Step,
                tin: None,
                tout: None,
            }],
        ),
    ]);
    eval_curves(
        2_000,
        &targets,
        &merge_rt,
        &merge_macros,
        &AbsCurves {
            global_fx: &master,
            modulation: &modulation,
            object: &object_curves,
            spatial_fx: &spatial_fx_curves,
            osc: &HashMap::new(),
            end_modes: &HashMap::new(),
        },
        &osc_source,
    );
    // t local = 1s → speed = 1 + (2-1)·(3-1)/2 = 2.
    assert_eq!(mv.get_speed(), 2.0);
    // cursor 2s → shift_y = 2.0 sur le scope global.
    assert_eq!(merge_macros.get_shift().y, 2.0);
    // cursor 2s → modulation "/score/energy" = 0.5 dans la map OSC.
    let map = osc_source.read().unwrap().clone();
    assert_eq!(lock_or_recover(&map)["/score/energy"], vec![0.5]);
    // Le scope master ne touche pas le move, et réciproquement.
    assert_eq!(merge_macros.get_speed(), 1.0);
    assert_eq!(mv.get_shift().y, 0.0);
    // merge:weight → 1.0 + 0.8·(1s/2s) = 1.4 ; merge:priority → 4.
    let rt = merge_rt.lock().unwrap_or_else(|e| e.into_inner());
    assert_eq!(rt.get_move_weight("sc-c1"), Some(1.4));
    assert_eq!(rt.get_move_priority("sc-c1"), Some(4));
    // Lanes objet : depth obj0 → 1 − 1·(2s/4s) = 0.5 ; spread = 60.
    assert_eq!(rt.track_depths()[0], 0.5);
    assert_eq!(
        rt.object_channels()[&0].spread,
        Some(60.0),
        "la courbe channel doit écrire object_channels"
    );
    // Trajectoire : pos.x = 7 (step), pos.z = 0→4 sur 4s → 2.0 à
    // cursor 2s ; pos.y garde la manual_position préexistante (9.0).
    assert_eq!(rt.manual_position(0), Some([7.0, 9.0, 2.0]));
    // Lane SPATIALFX : ksmooth patché ; zone[0] falloff/strength
    // patchés et enabled coupé ; la règle speed>spread scalée ×4.
    assert!((rt.kinematic_smoothing() - 0.9).abs() < 1e-9);
    assert!((rt.zones()[0].falloff - 3.0).abs() < 1e-9);
    assert!(!rt.zones()[0].enabled);
    assert_eq!(
        rt.zones()[0].effect,
        Some(stagespace_engines::zones::ZoneEffect::Repel { strength: 5.0 })
    );
    assert!((rt.modulations()[0].scale - 4.0).abs() < 1e-9);
}

#[test]
fn curve_samples_bezier() {
    // Segment bezier : a(0,0) tout=[+4000,+0] (tangente horizontale en
    // sortie — ease-out), b(8000, 1) tin=[-4000, 0] (ease-in) → courbe
    // en S : mi-parcours temporel ≈ 0.5 mais le départ est plus lent
    // qu'une rampe linéaire au premier quart.
    let kfs = vec![
        ScoreKeyframe {
            t: 0,
            v: 0.0,
            interp: ScoreInterp::Bezier,
            tin: None,
            tout: Some([4000.0, 0.0]),
        },
        ScoreKeyframe {
            t: 8_000,
            v: 1.0,
            interp: ScoreInterp::Bezier,
            tin: Some([-4000.0, 0.0]),
            tout: None,
        },
    ];
    let mid = sample_curve(&kfs, 4_000).unwrap();
    assert!(
        (mid - 0.5).abs() < 0.02,
        "S symétrique : milieu ≈ 0.5, got {mid}"
    );
    let q1 = sample_curve(&kfs, 2_000).unwrap();
    assert!(
        q1 < 0.2,
        "ease-out au départ : premier quart bien sous la rampe linéaire (0.25), got {q1}"
    );
    // Extrémités exactes.
    assert_eq!(sample_curve(&kfs, 0), Some(0.0));
    assert_eq!(sample_curve(&kfs, 8_000), Some(1.0));
}

#[test]
fn curve_bezier_fallback_without_handles() {
    // interp bezier déclaré mais poignées absentes → linéaire, jamais
    // de trou ni de panic (shows corrompus / écrits à la main).
    let kfs = vec![
        ScoreKeyframe {
            t: 0,
            v: 0.0,
            interp: ScoreInterp::Bezier,
            tin: None,
            tout: None,
        },
        ScoreKeyframe {
            t: 8_000,
            v: 1.0,
            interp: ScoreInterp::Bezier,
            tin: None,
            tout: None,
        },
    ];
    let mid = sample_curve(&kfs, 4_000).unwrap();
    assert!((mid - 0.5).abs() < 1e-9, "fallback linéaire, got {mid}");
}

#[test]
fn curve_bezier_extreme_handles_never_panic() {
    // Poignées hostiles (dt hors span, dv énorme) — clampées à la span,
    // évaluation bornée, jamais de panic sur données importées.
    let kfs = vec![
        ScoreKeyframe {
            t: 0,
            v: 0.0,
            interp: ScoreInterp::Bezier,
            tin: None,
            tout: Some([999_999.0, 500.0]),
        },
        ScoreKeyframe {
            t: 8_000,
            v: 1.0,
            interp: ScoreInterp::Bezier,
            tin: Some([-999_999.0, -500.0]),
            tout: None,
        },
    ];
    for t in [0, 1_000, 4_000, 7_999, 8_000] {
        let v = sample_curve(&kfs, t);
        assert!(v.is_some());
    }
}

/// S-END — end-mode des courbes de lanes : release relâche le paramètre
/// passé le dernier keyframe, hold réécrit la valeur finale à vie.
#[test]
fn curve_end_release_silences_after_last_keyframe() {
    use super::curves::sample_curve_ended;
    use super::types::{CurveEnd, ScoreKeyframe};
    let kf = |t: u64, v: f64| ScoreKeyframe {
        t,
        v,
        interp: Default::default(),
        tin: None,
        tout: None,
    };
    let kfs = vec![kf(0, 0.0), kf(1000, 2.0)];
    // Avant/pendant la courbe — identique dans les deux modes.
    assert_eq!(sample_curve_ended(&kfs, 500, CurveEnd::Release), Some(1.0));
    assert_eq!(sample_curve_ended(&kfs, 1000, CurveEnd::Release), Some(2.0));
    // Après le dernier keyframe : hold conserve, release se tait.
    assert_eq!(sample_curve_ended(&kfs, 1001, CurveEnd::Hold), Some(2.0));
    assert_eq!(sample_curve_ended(&kfs, 99999, CurveEnd::Hold), Some(2.0));
    assert_eq!(sample_curve_ended(&kfs, 1001, CurveEnd::Release), None);
    assert_eq!(sample_curve_ended(&kfs, 99999, CurveEnd::Release), None);
    // Exactement au dernier point — pas encore relâché (> strict).
    assert_eq!(sample_curve_ended(&kfs, 1000, CurveEnd::Release), Some(2.0));
}

// ─── S4 — rebase deux étages : varispeed du chase TC ───

#[test]
fn cursor_now_ms_respects_clock_rate() {
    // La dérivation canonique : seek + elapsed × rate. À rate 2 le
    // curseur avance deux fois plus vite que l'horloge murale.
    let mut tl = ScoreTimeline::default();
    {
        let m = tl.master_mut();
        m.seek_ms = 1000;
        m.started_at = Some(std::time::Instant::now());
    }
    let base = super::types::cursor_now_ms(&tl);
    assert!(
        (1000..=1010).contains(&base),
        "base immédiate ≈ seek : {base}"
    );
    std::thread::sleep(std::time::Duration::from_millis(100));
    tl.master_mut().clock_rate = 2.0;
    // 100 ms murales × 2 = ~200 ms de partition au-delà du seek.
    let pos = super::types::cursor_now_ms(&tl);
    assert!(
        (1150..=1300).contains(&pos),
        "rate 2 → double avance, pos={pos}"
    );
}

#[test]
fn freeze_cursor_holds_exact_position() {
    // Verrou de la sémantique pause : le stop gèle le curseur à sa
    // position exacte, PAS au dernier locate. Sans le rebase de seek_ms
    // avant la coupure d'horloge, cursor_pos_ms retombait au point de
    // play — la pause reculait et la reprise repartait en arrière.
    let mut tl = ScoreTimeline {
        duration_ms: 60_000,
        ..Default::default()
    };
    {
        let m = tl.master_mut();
        m.seek_ms = 1000;
        m.started_at = Some(std::time::Instant::now());
    }
    std::thread::sleep(std::time::Duration::from_millis(80));
    let rolling_pos = super::types::cursor_now_ms(&tl);
    assert!(rolling_pos > 1050, "le curseur roule : {rolling_pos}");
    let cycle_before = tl.master().cycle;
    let dur = tl.duration_ms;
    super::types::freeze_cursor(tl.master_mut(), dur);
    let frozen = super::types::cursor_now_ms(&tl);
    assert!(
        frozen.abs_diff(rolling_pos) <= 2,
        "la pause tient la position exacte : {rolling_pos} → {frozen}"
    );
    // Gelé, le curseur ne dérive plus — le temps mural passe, rien ne bouge.
    std::thread::sleep(std::time::Duration::from_millis(50));
    assert_eq!(
        super::types::cursor_now_ms(&tl),
        frozen,
        "position figée après le stop"
    );
    assert!(
        tl.master().cycle > cycle_before,
        "le cycle avance au gel (replay rapide sans conflit d'ids)"
    );
}

#[test]
fn freeze_cursor_clamps_to_duration() {
    // Un curseur qui a dépassé la fin de partition (rolling long) gèle
    // borné à duration — la position au-delà de la fin n'a pas de sens
    // pour la reprise.
    let mut tl = ScoreTimeline {
        duration_ms: 5_000,
        ..Default::default()
    };
    {
        let m = tl.master_mut();
        m.seek_ms = 4900;
        m.started_at = Some(std::time::Instant::now());
    }
    std::thread::sleep(std::time::Duration::from_millis(250));
    let dur = tl.duration_ms;
    super::types::freeze_cursor(tl.master_mut(), dur);
    assert_eq!(super::types::cursor_now_ms(&tl), 5000, "borné à duration");
}

#[test]
fn rate_reanchor_preserves_cursor_exactly() {
    // L'invariant du rebase soft : le ré-ancrage (seek_ms = position
    // courante, started_at = now) ne déplace JAMAIS le curseur — pas
    // de saut, pas d'événement loupé ni re-tiré. C'est toute la
    // différence avec le scrub violent.
    let mut tl = ScoreTimeline::default();
    {
        let m = tl.master_mut();
        m.seek_ms = 500;
        m.started_at = Some(std::time::Instant::now());
    }
    std::thread::sleep(std::time::Duration::from_millis(60));
    let before = super::types::cursor_now_ms(&tl);
    // Ré-ancrage — les mêmes opérations que score_timeline_set_rate.
    {
        let m = tl.master_mut();
        m.seek_ms = before;
        m.started_at = Some(std::time::Instant::now());
        m.clock_rate = 1.15;
    }
    let after = super::types::cursor_now_ms(&tl);
    assert!(
        after.abs_diff(before) <= 2,
        "continuité exacte au ré-ancrage : {before} → {after}"
    );
}

#[test]
fn scheduler_slews_without_stream_interruption() {
    use crate::commands::state::Shared;
    use stagespace_engines::{AudioState, MergeRuntime, OscProfile, OscReceiver, OscSender};
    use std::sync::atomic::{AtomicBool, AtomicU64};
    use std::time::Duration;

    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let merge = MergeRuntime::new("127.0.0.1".to_string(), 0, sender, 60.0).expect("merge bind");
    let sh = Shared {
        audio_state: Arc::new(Mutex::new(AudioState::new())),
        event_sink: Arc::new(Mutex::new(None)),
        movements: Arc::new(Mutex::new(HashMap::new())),
        poses: Arc::new(Mutex::new(HashMap::new())),
        pending_move_ids: Arc::new(Mutex::new(std::collections::HashSet::new())),
        move_generation: Arc::new(AtomicU64::new(0)),
        merge_runtime: Arc::new(Mutex::new(merge)),
        recall_in_progress: Arc::new(AtomicBool::new(false)),
        deactivate_gen: Arc::new(AtomicU64::new(0)),
        score_timeline: Arc::new(Mutex::new(ScoreTimeline::default())),
        osc_out_target: Arc::new(Mutex::new(("127.0.0.1".to_string(), 8000))),
        osc_receiver: Arc::new(Mutex::new(OscReceiver::new(0))),
        plugin_registry: None,
        plugins_dir: None,
    };

    let listener = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    listener
        .set_read_timeout(Some(Duration::from_millis(150)))
        .unwrap();
    let desk = listener.local_addr().unwrap();
    {
        let rx = lock_or_recover(&sh.osc_receiver);
        rx.set_media_sync(Some(desk), "/media".to_string());
        let sock = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        *rx.reply_socket_handle()
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = Some(Arc::new(sock));
    }

    // Partition courbes-seules longue — le slew doit être mesurable
    // sur plusieurs centaines de ms sans coupure.
    {
        let mut tl = lock_or_recover(&sh.score_timeline);
        tl.duration_ms = 5000;
        tl.modulation_curves.insert(
            "/test".to_string(),
            vec![
                ScoreKeyframe {
                    t: 0,
                    v: 0.0,
                    interp: ScoreInterp::Linear,
                    tin: None,
                    tout: None,
                },
                ScoreKeyframe {
                    t: 5000,
                    v: 1.0,
                    interp: ScoreInterp::Linear,
                    tin: None,
                    tout: None,
                },
            ],
        );
    }
    super::scheduler::spawn_score_thread(&sh, &sh.score_timeline.clone()).expect("spawn");

    // Phase 1 — rate 1.0 pendant ~350 ms : collecte (horloge murale, tc).
    let collect = |dur_ms: u64, out: &mut Vec<(u64, f32)>| {
        let t0 = std::time::Instant::now();
        let deadline = t0 + Duration::from_millis(dur_ms);
        while std::time::Instant::now() < deadline {
            let mut buf = [0u8; 512];
            match listener.recv_from(&mut buf) {
                Ok((n, _)) => {
                    let packet = rosc::decoder::decode_udp(&buf[..n]).unwrap().1;
                    if let rosc::OscPacket::Message(msg) = packet {
                        if let Some(rosc::OscType::Float(f)) = msg.args.first() {
                            out.push((t0.elapsed().as_millis() as u64, *f));
                        }
                    }
                }
                Err(_) => break,
            }
        }
    };
    let mut phase1: Vec<(u64, f32)> = Vec::new();
    collect(350, &mut phase1);
    assert!(
        phase1.len() >= 3,
        "stream vivant avant slew : {}",
        phase1.len()
    );
    let last_before_slew = *phase1.last().unwrap();

    // Slew ×2 — ré-ancrage exactement comme la commande le fait.
    {
        let mut tl = lock_or_recover(&sh.score_timeline);
        let pos = super::types::cursor_now_ms(&tl);
        let m = tl.master_mut();
        m.seek_ms = pos;
        m.started_at = Some(std::time::Instant::now());
        m.clock_rate = 2.0;
    }

    // Phase 2 — le stream doit continuer SANS trou (le thread n'a pas
    // été respawné) et avancer ~2× plus vite en temps partition.
    let mut phase2: Vec<(u64, f32)> = Vec::new();
    collect(400, &mut phase2);
    lock_or_recover(&sh.score_timeline).generation += 1;

    assert!(
        phase2.len() >= 3,
        "stream continu pendant le slew : {}",
        phase2.len()
    );
    // Continuité : le premier tc de phase 2 est proche du dernier de
    // phase 1 (≤150 ms de trou — un tick) — JAMAIS de reset à 0 ni de
    // saut violent.
    let first2 = phase2.first().unwrap().1;
    assert!(
        first2 >= last_before_slew.1 && first2 - last_before_slew.1 < 0.3,
        "continuité du curseur au slew : {} → {}",
        last_before_slew.1,
        first2
    );
    // Pente ×2 : en phase 2, le temps partition parcouru par seconde
    // murale ≈ 2× — tolérance large (scheduling), mais nettement > 1.3.
    let dt_wall = (phase2.last().unwrap().0 - phase2.first().unwrap().0) as f32 / 1000.0;
    let dt_score = phase2.last().unwrap().1 - phase2.first().unwrap().1;
    if dt_wall > 0.15 {
        let slope = dt_score / dt_wall;
        assert!(
            slope > 1.3,
            "varispeed mesuré sur le stream réel : pente {slope} (attendu ~2.0)"
        );
    }
}

// ─── S4/PT2 — poly-temporel : le canon à curseurs multiples ───

#[test]
fn two_cursors_fire_the_same_partition_independently() {
    use crate::commands::state::Shared;
    use stagespace_engines::{AudioState, MergeRuntime, OscProfile, OscReceiver, OscSender};
    use std::sync::atomic::{AtomicBool, AtomicU64};

    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let merge = MergeRuntime::new("127.0.0.1".to_string(), 0, sender, 60.0).expect("merge bind");
    let sh = Shared {
        audio_state: Arc::new(Mutex::new(AudioState::new())),
        event_sink: Arc::new(Mutex::new(None)),
        movements: Arc::new(Mutex::new(HashMap::new())),
        poses: Arc::new(Mutex::new(HashMap::new())),
        pending_move_ids: Arc::new(Mutex::new(std::collections::HashSet::new())),
        move_generation: Arc::new(AtomicU64::new(0)),
        merge_runtime: Arc::new(Mutex::new(merge)),
        recall_in_progress: Arc::new(AtomicBool::new(false)),
        deactivate_gen: Arc::new(AtomicU64::new(0)),
        score_timeline: Arc::new(Mutex::new(ScoreTimeline::default())),
        osc_out_target: Arc::new(Mutex::new(("127.0.0.1".to_string(), 8000))),
        osc_receiver: Arc::new(Mutex::new(OscReceiver::new(0))),
        plugin_registry: None,
        plugins_dir: None,
    };

    // Le merge doit connaître les osc_ids — le spawn valide les
    // track_indices contre la liste globale (harnais nu sinon).
    lock_or_recover(&sh.merge_runtime).set_osc_ids(vec![1]);

    // Partition : un clip slot à 150 ms, lane EXCLUSIVE (stacked=false)
    // — le test de doctrine est inclus : si l'exclusivité était globale,
    // le second curseur à tirer couperait le move du premier. Graphe
    // circulaire minimal — la compilation exige un node Output.
    let graph = serde_json::json!({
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
    });
    let mut clip = slot_clip("c1", 150, Some(1500), None);
    if let ScoreClipPayload::Slot { request, .. } = &mut clip.payload {
        request.graph_json = serde_json::from_value(graph).expect("graph json");
    }
    {
        let mut tl = lock_or_recover(&sh.score_timeline);
        tl.duration_ms = 2000;
        tl.clips = vec![clip];
        // Deuxième curseur à 2× — canon par augmentation : le même
        // matériel lu deux fois plus vite. Feu à ~75 ms au mur.
        tl.cursors.push(super::types::ScoreCursor {
            id: "c2".to_string(),
            seek_ms: 0,
            started_at: None,
            clock_rate: 2.0,
            loop_region: None,
            generation: 0,
            cycle: 0,
        });
    }

    super::scheduler::spawn_score_thread(&sh, &sh.score_timeline.clone()).expect("spawn");

    // Attente — les deux curseurs doivent avoir tiré (~150 et ~75 ms).
    std::thread::sleep(std::time::Duration::from_millis(500));

    let movements = lock_or_recover(&sh.movements);
    let master_alive = movements.contains_key("sc-c1");
    let c2_alive = movements.contains_key("sc~c2-c1");
    // Nettoyage — coupe le scheduler avant les assertions.
    drop(movements);
    lock_or_recover(&sh.score_timeline).generation += 1;

    assert!(master_alive, "le maître a tiré son move (sc-c1)");
    assert!(
        c2_alive,
        "le curseur 2× a tiré SA copie namespacée (sc~c2-c1) — le canon existe"
    );
    // Doctrine — les DEUX vivent simultanément : l'exclusivité de lane
    // s'applique par curseur, le curseur rapide ne massacre pas la
    // couche lente. (Vérifié par la co-présence ci-dessus à 500 ms —
    // bien après le second tir.)
}

#[test]
fn namespace_rewrite_only_for_non_master() {
    // La réécriture d'ids au spawn — le maître garde les ids historiques
    // (compat hot-swap/persistence), les autres sont namespacés.
    let clips = vec![slot_clip("c1", 0, None, None)];
    let master_clips = super::scheduler::namespace_clips(&clips, "master");
    let c2_clips = super::scheduler::namespace_clips(&clips, "c2");
    let id_of = |c: &ScoreClip| match &c.payload {
        ScoreClipPayload::Slot { request, .. } => request.movement_id.clone(),
        _ => panic!("slot attendu"),
    };
    assert_eq!(id_of(&master_clips[0]), "sc-c1", "maître inchangé");
    assert_eq!(id_of(&c2_clips[0]), "sc~c2-c1", "c2 namespacé");
    // Le filtre maître n'avale pas les autres curseurs — le tilde protège.
    assert!(!"sc~c2-c1".starts_with("sc-") || !"sc~c2-c1".starts_with("sc-c"));
    assert!(super::scheduler::is_score_move("sc-c1"));
    assert!(super::scheduler::is_score_move("sc~c2-c1"));
    assert!(!super::scheduler::is_score_move("operator-move"));
}

// ─── B1.5 — media sync out : timecode OSC du transport ───

#[test]
fn scheduler_emits_media_timecode_while_playing() {
    use crate::commands::state::Shared;
    use stagespace_engines::{AudioState, MergeRuntime, OscProfile, OscReceiver, OscSender};
    use std::sync::atomic::{AtomicBool, AtomicU64};
    use std::time::Duration;

    // Shared headless — même pattern que recall_tests::make_shared.
    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let merge = MergeRuntime::new("127.0.0.1".to_string(), 0, sender, 60.0).expect("merge bind");
    let sh = Shared {
        audio_state: Arc::new(Mutex::new(AudioState::new())),
        event_sink: Arc::new(Mutex::new(None)),
        movements: Arc::new(Mutex::new(HashMap::new())),
        poses: Arc::new(Mutex::new(HashMap::new())),
        pending_move_ids: Arc::new(Mutex::new(std::collections::HashSet::new())),
        move_generation: Arc::new(AtomicU64::new(0)),
        merge_runtime: Arc::new(Mutex::new(merge)),
        recall_in_progress: Arc::new(AtomicBool::new(false)),
        deactivate_gen: Arc::new(AtomicU64::new(0)),
        score_timeline: Arc::new(Mutex::new(ScoreTimeline::default())),
        osc_out_target: Arc::new(Mutex::new(("127.0.0.1".to_string(), 8000))),
        osc_receiver: Arc::new(Mutex::new(OscReceiver::new(0))),
        plugin_registry: None,
        plugins_dir: None,
    };

    // Le desk — listener UDP réel.
    let listener = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    listener
        .set_read_timeout(Some(Duration::from_millis(200)))
        .unwrap();
    let desk = listener.local_addr().unwrap();

    // Media sync configuré + socket de réponse injecté (le receiver
    // n'est pas démarré — le thread le pose normalement au bind).
    {
        let rx = lock_or_recover(&sh.osc_receiver);
        rx.set_media_sync(Some(desk), "/media".to_string());
        let sock = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        *rx.reply_socket_handle()
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = Some(Arc::new(sock));
    }

    // Partition courbes-seules : 500 ms de modulation — pas de clips,
    // pas de moves à spawner, le scheduler tick quand même.
    {
        let mut tl = lock_or_recover(&sh.score_timeline);
        tl.duration_ms = 500;
        tl.modulation_curves.insert(
            "/test".to_string(),
            vec![
                ScoreKeyframe {
                    t: 0,
                    v: 0.0,
                    interp: ScoreInterp::Linear,
                    tin: None,
                    tout: None,
                },
                ScoreKeyframe {
                    t: 500,
                    v: 1.0,
                    interp: ScoreInterp::Linear,
                    tin: None,
                    tout: None,
                },
            ],
        );
    }

    super::scheduler::spawn_score_thread(&sh, &sh.score_timeline.clone()).expect("spawn");

    // Collecte ~450 ms — le stream doit être continu et croissant.
    let mut times: Vec<f32> = Vec::new();
    let mut smpte_seen = false;
    let deadline = std::time::Instant::now() + Duration::from_millis(450);
    while std::time::Instant::now() < deadline {
        let mut buf = [0u8; 512];
        match listener.recv_from(&mut buf) {
            Ok((n, _)) => {
                let packet = rosc::decoder::decode_udp(&buf[..n]).unwrap().1;
                if let rosc::OscPacket::Message(msg) = packet {
                    assert_eq!(msg.addr, "/media/tc", "adresse du stream");
                    if let (Some(rosc::OscType::Float(f)), Some(rosc::OscType::String(smp))) =
                        (msg.args.first(), msg.args.get(1))
                    {
                        times.push(*f);
                        if !smp.is_empty() {
                            smpte_seen = true;
                        }
                    } else {
                        panic!("args [float, string] attendus : {:?}", msg.args);
                    }
                }
            }
            Err(_) => break,
        }
    }

    // Coupe le scheduler (la génération tue le thread ≤50 ms).
    lock_or_recover(&sh.score_timeline).generation += 1;

    assert!(
        times.len() >= 4,
        "stream continu attendu (~20 Hz sur 450 ms), reçu {} paquets",
        times.len()
    );
    assert!(
        times.windows(2).all(|w| w[1] >= w[0]),
        "timecode monotone croissant : {times:?}"
    );
    assert!(
        times.last().unwrap() - times.first().unwrap() > 0.15,
        "le temps doit avancer pendant la collecte : {times:?}"
    );
    assert!(smpte_seen, "la forme SMPTE string doit être présente");

    // Arrêté → silence : après la mort du thread plus aucun paquet.
    std::thread::sleep(Duration::from_millis(700));
    let mut buf = [0u8; 512];
    // Vide ce qui restait en vol, puis vérifie le silence.
    while listener.recv_from(&mut buf).is_ok() {}
    assert!(
        listener.recv_from(&mut buf).is_err(),
        "le stream doit se taire quand le transport s'arrête"
    );
}

// ─── PT3 — gestion des curseurs (add/remove/rate/seek) ───

fn cursor_harness() -> crate::commands::state::Shared {
    use crate::commands::state::Shared;
    use stagespace_engines::{AudioState, MergeRuntime, OscProfile, OscReceiver, OscSender};
    use std::sync::atomic::{AtomicBool, AtomicU64};

    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let merge = MergeRuntime::new("127.0.0.1".to_string(), 0, sender, 60.0).expect("merge bind");
    let sh = Shared {
        audio_state: Arc::new(Mutex::new(AudioState::new())),
        event_sink: Arc::new(Mutex::new(None)),
        movements: Arc::new(Mutex::new(HashMap::new())),
        poses: Arc::new(Mutex::new(HashMap::new())),
        pending_move_ids: Arc::new(Mutex::new(std::collections::HashSet::new())),
        move_generation: Arc::new(AtomicU64::new(0)),
        merge_runtime: Arc::new(Mutex::new(merge)),
        recall_in_progress: Arc::new(AtomicBool::new(false)),
        deactivate_gen: Arc::new(AtomicU64::new(0)),
        score_timeline: Arc::new(Mutex::new(ScoreTimeline::default())),
        osc_out_target: Arc::new(Mutex::new(("127.0.0.1".to_string(), 8000))),
        osc_receiver: Arc::new(Mutex::new(OscReceiver::new(0))),
        plugin_registry: None,
        plugins_dir: None,
    };
    lock_or_recover(&sh.merge_runtime).set_osc_ids(vec![1]);
    sh
}

fn circular_clip(id: &str, start_ms: u64) -> super::types::ScoreClip {
    let graph = serde_json::json!({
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
    });
    let mut clip = slot_clip(id, start_ms, Some(1500), None);
    if let ScoreClipPayload::Slot { request, .. } = &mut clip.payload {
        request.graph_json = serde_json::from_value(graph).expect("graph json");
    }
    clip
}

fn push_cursor(tl: &mut ScoreTimeline, id: &str, rate: f64) {
    tl.cursors.push(super::types::ScoreCursor {
        id: id.to_string(),
        seek_ms: 0,
        started_at: None,
        clock_rate: rate,
        loop_region: None,
        generation: 0,
        cycle: 0,
    });
}

#[test]
fn kill_cursor_moves_scoped_to_its_namespace() {
    use super::scheduler::{kill_cursor_moves, spawn_score_thread};
    let sh = cursor_harness();
    {
        let mut tl = lock_or_recover(&sh.score_timeline);
        tl.duration_ms = 2000;
        tl.clips = vec![circular_clip("c1", 100)];
        push_cursor(&mut tl, "c2", 1.0);
    }
    spawn_score_thread(&sh, &sh.score_timeline.clone()).expect("spawn");
    std::thread::sleep(std::time::Duration::from_millis(400));
    // Les deux moves vivent — le kill de c2 ne doit emporter que les siens.
    {
        let mut tl = lock_or_recover(&sh.score_timeline);
        kill_cursor_moves(&sh, &mut tl, "c2", true);
    }
    let movements = lock_or_recover(&sh.movements);
    let master_alive = movements.contains_key("sc-c1");
    let c2_alive = movements.contains_key("sc~c2-c1");
    drop(movements);
    lock_or_recover(&sh.score_timeline).generation += 1;
    assert!(master_alive, "le kill de c2 ne touche pas le maître");
    assert!(!c2_alive, "les moves namespacés de c2 sont coupés");
}

#[test]
fn cursor_added_live_joins_the_performance() {
    use super::scheduler::{spawn_one_cursor, spawn_score_thread};
    let sh = cursor_harness();
    {
        let mut tl = lock_or_recover(&sh.score_timeline);
        tl.duration_ms = 2000;
        // Clip à 500 ms — le maître part seul, le curseur entrera avant
        // le feu : la voix nouvelle doit tirer comme si elle avait
        // toujours été là (entrée canonique en tête de partition).
        tl.clips = vec![circular_clip("c1", 500)];
    }
    spawn_score_thread(&sh, &sh.score_timeline.clone()).expect("spawn");
    std::thread::sleep(std::time::Duration::from_millis(150));

    // Entrée live — la mécanique de score_cursor_add : push + spawn
    // du seul nouveau curseur (le maître n'est pas respawné).
    let spawn_data = {
        let mut tl = lock_or_recover(&sh.score_timeline);
        push_cursor(&mut tl, "c2", 1.0);
        tl.cursors
            .iter_mut()
            .find(|c| c.id == "c2")
            .expect("c2")
            .started_at = Some(std::time::Instant::now());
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
    let (gen, clips, gfx, mods, objs, sfx, osc, ends, active) = spawn_data;
    spawn_one_cursor(
        &sh,
        &sh.score_timeline.clone(),
        gen,
        "c2".to_string(),
        0,
        &clips,
        &gfx,
        &mods,
        &objs,
        &sfx,
        &osc,
        &ends,
        &active,
    );
    std::thread::sleep(std::time::Duration::from_millis(600));

    let movements = lock_or_recover(&sh.movements);
    let master_alive = movements.contains_key("sc-c1");
    let c2_alive = movements.contains_key("sc~c2-c1");
    drop(movements);
    lock_or_recover(&sh.score_timeline).generation += 1;
    assert!(master_alive, "le maître a tiré (t=500ms)");
    assert!(
        c2_alive,
        "le curseur entré en cours de lecture a rejoint la performance"
    );
}

#[test]
fn cursor_seek_leaves_the_master_untouched() {
    use super::scheduler::{kill_cursor_moves, spawn_one_cursor, spawn_score_thread};
    let sh = cursor_harness();
    {
        let mut tl = lock_or_recover(&sh.score_timeline);
        tl.duration_ms = 2000;
        // Un clip à 100 ms (déjà passé pour le seek) et un à 900 ms
        // (dans le futur du point d'arrivée — il doit tirer après le
        // seek du curseur).
        tl.clips = vec![circular_clip("early", 100), circular_clip("late", 900)];
        push_cursor(&mut tl, "c2", 1.0);
    }
    spawn_score_thread(&sh, &sh.score_timeline.clone()).expect("spawn");
    std::thread::sleep(std::time::Duration::from_millis(300));

    // Seek de c2 à 500 ms — la mécanique de la commande : génération
    // propre bumpée (son thread meurt, celui du maître NON), kills
    // namespacés, ré-ancrage, respawn.
    let spawn_data = {
        let mut tl = lock_or_recover(&sh.score_timeline);
        let master_gen = tl.generation;
        if let Some(c) = tl.cursors.iter_mut().find(|c| c.id == "c2") {
            c.generation += 1;
        }
        kill_cursor_moves(&sh, &mut tl, "c2", true);
        if let Some(c) = tl.cursors.iter_mut().find(|c| c.id == "c2") {
            c.seek_ms = 500;
            c.started_at = Some(std::time::Instant::now());
        }
        (
            master_gen,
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
    let (gen, clips, gfx, mods, objs, sfx, osc, ends, active) = spawn_data;
    spawn_one_cursor(
        &sh,
        &sh.score_timeline.clone(),
        gen,
        "c2".to_string(),
        500,
        &clips,
        &gfx,
        &mods,
        &objs,
        &sfx,
        &osc,
        &ends,
        &active,
    );
    // À +600 ms après le seek, c2 atteint 1100 ms partition — le clip
    // "late" (900 ms) a tiré pour lui. Le clip "early" (100 ms, durée
    // 1500) CHEVAUCHE le point d'arrivée 500 ms : il re-tire avec son
    // offset de spanning — la sémantique du seek curseur est identique
    // à celle du seek maître.
    std::thread::sleep(std::time::Duration::from_millis(600));

    let movements = lock_or_recover(&sh.movements);
    let master_early = movements.contains_key("sc-early");
    let master_late = movements.contains_key("sc-late");
    let c2_late = movements.contains_key("sc~c2-late");
    let c2_early_spanning = movements.contains_key("sc~c2-early");
    drop(movements);
    lock_or_recover(&sh.score_timeline).generation += 1;
    // LA preuve du seek non-massacrant : sc-early du maître (tiré à
    // 100 ms, durée 1500) vit encore à ~900 ms wall. Si le seek de c2
    // avait bumpé la génération GLOBALE ou tué tous les moves score,
    // il serait mort.
    assert!(
        master_early,
        "le move du maître survit au seek du curseur — aucun massacre croisé"
    );
    assert!(
        master_late,
        "le maître a continué sa lecture sans interruption (sc-late tiré à 900ms)"
    );
    assert!(
        c2_late,
        "le curseur seeké tire les événements depuis sa nouvelle position"
    );
    assert!(
        c2_early_spanning,
        "spanning au seek curseur — le clip chevauchant re-tire avec offset"
    );
}

// ─── PT4 — remplacement atomique d'arrangement (restauration show) ───

#[cfg(test)]
mod replace_arrangement_tests {
    use crate::commands::score::commands::{score_cursors_replace, ScoreCursorSpec};
    use crate::commands::score::types::ScoreTimeline;
    use crate::AppState;
    use stagespace_engines::merge_runtime::MergeRuntime;
    use stagespace_engines::osc_sender::{OscProfile, OscSender};
    use stagespace_engines::AudioState;
    use std::collections::{HashMap, HashSet};
    use std::sync::atomic::{AtomicBool, AtomicU64};
    use std::sync::{Arc, Mutex};
    use tauri::Manager;

    fn make_app_state() -> AppState {
        let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
        let merge = MergeRuntime::new("127.0.0.1".to_string(), 0, sender, 60.0).unwrap();
        AppState {
            audio_state: Arc::new(Mutex::new(AudioState::new())),
            osc_receiver: Arc::new(Mutex::new(
                stagespace_engines::osc_receiver::OscReceiver::new(0),
            )),
            presets: Arc::new(Mutex::new(stagespace_engines::presets::PresetManager::new())),
            event_sink: Arc::new(Mutex::new(None)),
            movements: Arc::new(Mutex::new(HashMap::new())),
            poses: Arc::new(Mutex::new(HashMap::new())),
            pending_move_ids: Arc::new(Mutex::new(HashSet::new())),
            move_generation: Arc::new(AtomicU64::new(0)),
            merge_runtime: Arc::new(Mutex::new(merge)),
            psn_receiver: Arc::new(stagespace_engines::psn_receiver::PsnReceiver::new()),
            recall_in_progress: Arc::new(AtomicBool::new(false)),
            deactivate_gen: Arc::new(AtomicU64::new(0)),
            audio_capture: Arc::new(Mutex::new(
                stagespace_engines::audio_capture::AudioCaptureManager::new(),
            )),
            audio_poller_shutdown: Arc::new(AtomicBool::new(false)),
            supervisor_shutdown: Arc::new(AtomicBool::new(false)),
            plugin_registry: None,
            plugins_dir: None,
            remote_ui: Mutex::new(crate::bridge_server::RemoteUi::default()),
            show_snapshot: Mutex::new(None),
            score_timeline: Arc::new(Mutex::new(ScoreTimeline::default())),
            osc_out_target: Arc::new(Mutex::new(("127.0.0.1".to_string(), 8000))),
        }
    }

    fn spec(id: &str, rate: f64) -> ScoreCursorSpec {
        ScoreCursorSpec {
            id: id.to_string(),
            rate,
        }
    }

    #[test]
    fn replace_creates_arrangement_with_exact_ids() {
        let app = tauri::test::mock_app();
        app.manage(make_app_state());
        let st = app.state::<AppState>();
        tauri::async_runtime::block_on(score_cursors_replace(
            vec![spec("c2", 2.0), spec("strate", 0.5)],
            st,
        ))
        .expect("replace");
        let st2 = app.state::<AppState>();
        let tl = st2.score_timeline.lock().unwrap_or_else(|e| e.into_inner());
        let ids: Vec<&str> = tl.cursors.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids, vec!["master", "c2", "strate"]);
        assert_eq!(tl.cursors[1].clock_rate, 2.0);
        assert_eq!(tl.cursors[2].clock_rate, 0.5);
    }

    #[test]
    fn replace_validation_is_all_or_nothing() {
        let app = tauri::test::mock_app();
        app.manage(make_app_state());
        // Un arrangement partiellement valide avec une entrée invalide
        // ne doit RIEN muter — sinon la restauration d'un show corrompu
        // laisserait un état à moitié remplacé.
        for bad in [
            vec![spec("c2", 2.0), spec("master", 1.0)],
            vec![spec("c2", 2.0), spec("bad-id", 1.0)],
            vec![spec("c2", 2.0), spec("c2", 1.0)],
            vec![spec("c2", 0.0)],
            vec![spec("c2", f64::NAN)],
        ] {
            let st = app.state::<AppState>();
            let res = tauri::async_runtime::block_on(score_cursors_replace(bad, st));
            assert!(res.is_err(), "l'arrangement invalide doit être refusé");
            let st2 = app.state::<AppState>();
            let tl = st2.score_timeline.lock().unwrap_or_else(|e| e.into_inner());
            assert_eq!(
                tl.cursors.len(),
                1,
                "rien n'a muté — le maître est seul (tout-ou-rien)"
            );
        }
    }

    #[test]
    fn replace_conserves_kept_cursors_and_removes_others() {
        let app = tauri::test::mock_app();
        app.manage(make_app_state());
        let st = app.state::<AppState>();
        tauri::async_runtime::block_on(score_cursors_replace(
            vec![spec("c2", 2.0), spec("c3", 1.01)],
            st,
        ))
        .expect("premier arrangement");
        // Simuler une position avancée de c2 — la conservation doit la
        // préserver (ré-ancrage de taux, pas recréation).
        {
            let st3 = app.state::<AppState>();
            let tl_arc = st3.score_timeline.clone();
            let mut tl = tl_arc.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(c) = tl.cursors.iter_mut().find(|c| c.id == "c2") {
                c.seek_ms = 4200;
                c.generation = 7;
            }
        }
        let st = app.state::<AppState>();
        tauri::async_runtime::block_on(
            score_cursors_replace(vec![spec("c2", 0.5)], st), // c3 retiré, c2 re-tauxé
        )
        .expect("second arrangement");
        let st2 = app.state::<AppState>();
        let tl = st2.score_timeline.lock().unwrap_or_else(|e| e.into_inner());
        let ids: Vec<&str> = tl.cursors.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids, vec!["master", "c2"], "c3 retiré, c2 conservé");
        let c2 = &tl.cursors[1];
        assert_eq!(c2.clock_rate, 0.5, "taux ré-appliqué");
        assert_eq!(c2.generation, 7, "le curseur conservé n'est PAS recréé");
        assert_eq!(c2.seek_ms, 4200, "sa position survit au re-taux");
    }
}

#[test]
fn cycle_suffix_clips_leaves_cycle_zero_untouched() {
    let clips = vec![slot_clip("c1", 0, Some(1000), None)];
    let out = super::scheduler::cycle_suffix_clips(&clips, 0);
    if let ScoreClipPayload::Slot { request, .. } = &out[0].payload {
        assert_eq!(request.movement_id, "sc-c1", "cycle 0 = ids nus");
    } else {
        panic!("slot attendu");
    }
}

#[test]
fn cycle_suffix_clips_suffixes_slot_ids_per_cycle() {
    let clips = vec![slot_clip("c1", 0, Some(1000), None)];
    let c2 = super::scheduler::cycle_suffix_clips(&clips, 2);
    let c3 = super::scheduler::cycle_suffix_clips(&clips, 3);
    let id2 = match &c2[0].payload {
        ScoreClipPayload::Slot { request, .. } => request.movement_id.clone(),
        _ => panic!("slot attendu"),
    };
    let id3 = match &c3[0].payload {
        ScoreClipPayload::Slot { request, .. } => request.movement_id.clone(),
        _ => panic!("slot attendu"),
    };
    assert_eq!(id2, "sc-c1-c2");
    assert_eq!(id3, "sc-c1-c3");
    assert_ne!(id2, id3, "chaque cycle est une incarnation distincte");
    // La source n'est jamais mutée — pas de composition -c2-c3.
    if let ScoreClipPayload::Slot { request, .. } = &clips[0].payload {
        assert_eq!(request.movement_id, "sc-c1");
    }
}

/// Régression S5-e — une boucle dont le clip commence au loop_start
/// re-tire à CHAQUE cycle. Pré-fix : le hard-cut désactivait le move
/// en fade asynchrone, le re-fire immédiat collisionnait avec l'id
/// encore actif → spawn refusé (conflict) → la boucle jouait
/// silencieuse un cycle sur deux. Le compteur de cycle suffixe les
/// ids : chaque incarnation est distincte, le spawn réussit toujours.
#[test]
fn loop_wrap_refire_spawns_distinct_ids_each_cycle() {
    use super::scheduler::spawn_score_thread;
    let sh = cursor_harness();
    {
        let mut tl = lock_or_recover(&sh.score_timeline);
        tl.duration_ms = 600;
        // Clip à 0 (= loop_start), durée 1500 — il spanne toute la
        // boucle de 600 ms : chaque wrap le coupe ET le re-tire
        // immédiatement, le scénario exact du conflit S5-e.
        tl.clips = vec![circular_clip("c1", 0)];
        tl.cursors[0].loop_region = Some((0, 600));
    }
    spawn_score_thread(&sh, &sh.score_timeline.clone()).expect("spawn");
    // ~4 cycles de 600 ms — collecte des ids vus en continu.
    let mut seen = std::collections::HashSet::new();
    for _ in 0..75 {
        std::thread::sleep(std::time::Duration::from_millis(40));
        let movements = lock_or_recover(&sh.movements);
        for id in movements.keys().filter(|id| id.starts_with("sc-")) {
            seen.insert(id.clone());
        }
    }
    lock_or_recover(&sh.score_timeline).generation += 1;
    assert!(seen.contains("sc-c1"), "cycle 0 — id nu — vu: {seen:?}");
    assert!(
        seen.contains("sc-c1-c1"),
        "cycle 1 — le re-fire au wrap doit réussir sous un id suffixé — vu: {seen:?}"
    );
    assert!(
        seen.contains("sc-c1-c2"),
        "cycle 2 — la boucle re-tire en continu — vu: {seen:?}"
    );
}

// ─── S5-a — le curseur ne recule pas à la mort naturelle ───

#[test]
fn natural_death_freezes_cursor_at_end_not_anchor() {
    // À la mort naturelle, `started_at` est fermé sans maj de `seek_ms`
    // — la dérivation canonique retombe alors sur l'ancre de départ et
    // le playhead affiché RECULE (trompeur en exploitation : on croit
    // le transport revenu au début). La position de mort doit devenir
    // l'ancre : le curseur reste là où la partition s'est éteinte.
    use crate::commands::state::Shared;
    use stagespace_engines::{AudioState, MergeRuntime, OscProfile, OscReceiver, OscSender};
    use std::sync::atomic::{AtomicBool, AtomicU64};

    let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
    let merge = MergeRuntime::new("127.0.0.1".to_string(), 0, sender, 60.0).expect("merge bind");
    let sh = Shared {
        audio_state: Arc::new(Mutex::new(AudioState::new())),
        event_sink: Arc::new(Mutex::new(None)),
        movements: Arc::new(Mutex::new(HashMap::new())),
        poses: Arc::new(Mutex::new(HashMap::new())),
        pending_move_ids: Arc::new(Mutex::new(std::collections::HashSet::new())),
        move_generation: Arc::new(AtomicU64::new(0)),
        merge_runtime: Arc::new(Mutex::new(merge)),
        recall_in_progress: Arc::new(AtomicBool::new(false)),
        deactivate_gen: Arc::new(AtomicU64::new(0)),
        score_timeline: Arc::new(Mutex::new(ScoreTimeline::default())),
        osc_out_target: Arc::new(Mutex::new(("127.0.0.1".to_string(), 8000))),
        osc_receiver: Arc::new(Mutex::new(OscReceiver::new(0))),
        plugin_registry: None,
        plugins_dir: None,
    };

    // Partition courte — mort naturelle attendue vers ~400 ms.
    {
        let mut tl = lock_or_recover(&sh.score_timeline);
        tl.duration_ms = 400;
        tl.modulation_curves.insert(
            "/test".to_string(),
            vec![
                ScoreKeyframe {
                    t: 0,
                    v: 0.0,
                    interp: ScoreInterp::Linear,
                    tin: None,
                    tout: None,
                },
                ScoreKeyframe {
                    t: 400,
                    v: 1.0,
                    interp: ScoreInterp::Linear,
                    tin: None,
                    tout: None,
                },
            ],
        );
    }
    super::scheduler::spawn_score_thread(&sh, &sh.score_timeline.clone()).expect("spawn");

    // Laisse mourir (400 ms de partition + marge large de scheduling).
    std::thread::sleep(std::time::Duration::from_millis(900));

    let tl = lock_or_recover(&sh.score_timeline);
    let pos = super::types::cursor_now_ms(&tl);
    assert!(
        tl.master().started_at.is_none(),
        "le transport doit être mort (started_at fermé)"
    );
    assert!(
        pos >= 300,
        "S5-a — le curseur doit rester à la position de mort (~400 ms), pas reculer à l'ancre 0 : pos={pos}"
    );
    drop(tl);
    lock_or_recover(&sh.score_timeline).generation += 1;
}

// ═══ Rolling mode — le transport ne meurt pas en fin de contenu tant
// que l'enregistrement roule (le curseur EST l'horloge de la prise) ═══

#[cfg(test)]
mod rolling_tests {
    use super::super::types::*;
    use crate::commands::state::{lock_or_recover, Shared};
    use stagespace_engines::{AudioState, MergeRuntime, OscProfile, OscReceiver, OscSender};
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, AtomicU64};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    fn test_shared() -> Shared {
        let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
        let merge =
            MergeRuntime::new("127.0.0.1".to_string(), 0, sender, 60.0).expect("merge bind");
        Shared {
            audio_state: Arc::new(Mutex::new(AudioState::new())),
            event_sink: Arc::new(Mutex::new(None)),
            movements: Arc::new(Mutex::new(HashMap::new())),
            poses: Arc::new(Mutex::new(HashMap::new())),
            pending_move_ids: Arc::new(Mutex::new(std::collections::HashSet::new())),
            move_generation: Arc::new(AtomicU64::new(0)),
            merge_runtime: Arc::new(Mutex::new(merge)),
            recall_in_progress: Arc::new(AtomicBool::new(false)),
            deactivate_gen: Arc::new(AtomicU64::new(0)),
            score_timeline: Arc::new(Mutex::new(ScoreTimeline::default())),
            osc_out_target: Arc::new(Mutex::new(("127.0.0.1".to_string(), 8000))),
            osc_receiver: Arc::new(Mutex::new(OscReceiver::new(0))),
            plugin_registry: None,
            plugins_dir: None,
        }
    }

    /// Partition courte : une courbe de 200 ms puis plus rien —
    /// le contenu s'éteint vite, c'est là que la mort naturelle frappe.
    fn short_curve_timeline(rolling: bool) -> ScoreTimeline {
        let mut tl = ScoreTimeline {
            duration_ms: 200,
            rolling,
            ..Default::default()
        };
        tl.modulation_curves.insert(
            "/test".to_string(),
            vec![
                ScoreKeyframe {
                    t: 0,
                    v: 0.0,
                    interp: ScoreInterp::Linear,
                    tin: None,
                    tout: None,
                },
                ScoreKeyframe {
                    t: 200,
                    v: 1.0,
                    interp: ScoreInterp::Linear,
                    tin: None,
                    tout: None,
                },
            ],
        );
        tl
    }

    fn cursor_pos(sh: &Shared) -> u64 {
        super::super::types::cursor_now_ms(&lock_or_recover(&sh.score_timeline))
    }

    fn master_started(sh: &Shared) -> bool {
        lock_or_recover(&sh.score_timeline)
            .master()
            .started_at
            .is_some()
    }

    fn kill_thread(sh: &Shared) {
        lock_or_recover(&sh.score_timeline).generation += 1;
    }

    #[test]
    fn rolling_past_content_end_keeps_transport_alive() {
        let sh = test_shared();
        *lock_or_recover(&sh.score_timeline) = short_curve_timeline(true);
        super::super::scheduler::spawn_score_thread(&sh, &sh.score_timeline.clone())
            .expect("spawn");
        // Bien après la fin du contenu (200 ms), le curseur doit ENCORE
        // avancer — deux échantillons séparés montrent la progression.
        std::thread::sleep(Duration::from_millis(450));
        let p1 = cursor_pos(&sh);
        std::thread::sleep(Duration::from_millis(150));
        let p2 = cursor_pos(&sh);
        let alive = master_started(&sh);
        kill_thread(&sh);
        assert!(
            alive,
            "le transport doit être vivant passé la fin du contenu en rolling"
        );
        assert!(p1 > 200, "curseur au-delà du contenu : {p1}");
        assert!(p2 > p1, "le curseur continue de rouler : {p1} → {p2}");
    }

    #[test]
    fn without_rolling_transport_dies_at_content_end() {
        // Verrou du comportement existant — hors rolling, la mort
        // naturelle en fin de contenu est la sémantique de lecture.
        let sh = test_shared();
        *lock_or_recover(&sh.score_timeline) = short_curve_timeline(false);
        super::super::scheduler::spawn_score_thread(&sh, &sh.score_timeline.clone())
            .expect("spawn");
        std::thread::sleep(Duration::from_millis(500));
        let alive = master_started(&sh);
        let pos = cursor_pos(&sh);
        kill_thread(&sh);
        assert!(!alive, "sans rolling le transport meurt en fin de contenu");
        assert!(
            pos >= 200,
            "le curseur s'est figé au bout du contenu : {pos}"
        );
    }

    #[test]
    fn clearing_rolling_resumes_natural_death() {
        let sh = test_shared();
        *lock_or_recover(&sh.score_timeline) = short_curve_timeline(true);
        super::super::scheduler::spawn_score_thread(&sh, &sh.score_timeline.clone())
            .expect("spawn");
        std::thread::sleep(Duration::from_millis(400));
        assert!(master_started(&sh), "vivant pendant le rolling");
        // L'enregistrement s'arrête → la mort naturelle reprend ses droits.
        lock_or_recover(&sh.score_timeline).rolling = false;
        std::thread::sleep(Duration::from_millis(200));
        let alive = master_started(&sh);
        kill_thread(&sh);
        assert!(!alive, "rolling retombé → le transport meurt naturellement");
    }

    #[test]
    fn spawn_on_empty_rolling_succeeds_and_transport_rolls() {
        // Verrou du garde interne du spawn — le punch-in sur partition
        // vide est LE cas d'usage premier du recorder (la prise écrit
        // là où rien n'existe encore). Le garde de la commande play et
        // celui du spawn doivent rester en phase : un oubli ici rejetait
        // le play avec « score timeline empty » malgré le rolling posé.
        let sh = test_shared();
        *lock_or_recover(&sh.score_timeline) = ScoreTimeline {
            rolling: true,
            ..Default::default()
        };
        super::super::scheduler::spawn_score_thread(&sh, &sh.score_timeline.clone())
            .expect("spawn sur vide + rolling doit réussir");
        std::thread::sleep(Duration::from_millis(300));
        let pos = cursor_pos(&sh);
        let started = master_started(&sh);
        kill_thread(&sh);
        assert!(started, "partition vide en rolling → le transport roule");
        assert!(pos > 100, "le curseur avance dans le vide (pos {pos})");
    }

    #[test]
    fn spawn_on_empty_without_rolling_still_refused() {
        // Le garde naturel ne doit pas être dissous par l'exception
        // rolling : play sur partition vide reste une erreur hors prise.
        let sh = test_shared();
        *lock_or_recover(&sh.score_timeline) = ScoreTimeline::default();
        let r = super::super::scheduler::spawn_score_thread(&sh, &sh.score_timeline.clone());
        kill_thread(&sh);
        assert!(r.is_err(), "vide sans rolling → refusé");
    }
}

// ─── OSC automation — formatage typé + delta/heartbeat (purs) ───

#[test]
fn format_osc_wire_types() {
    use super::scheduler::{format_osc_wire, OscWire};
    // float — le continu canonique OSC part en f32.
    assert_eq!(format_osc_wire(OscCurveType::Float, 0.5), OscWire::F(0.5));
    // int — arrondi à l'émission (grandMA/Resolume exigent des int stricts).
    assert_eq!(format_osc_wire(OscCurveType::Int, 127.4), OscWire::I(127));
    assert_eq!(format_osc_wire(OscCurveType::Int, 127.5), OscWire::I(128));
    assert_eq!(format_osc_wire(OscCurveType::Int, -3.5), OscWire::I(-4)); // half away from zero
                                                                          // bool — seuil à 0.5 (l'interpolation step est le cas d'usage).
    assert_eq!(format_osc_wire(OscCurveType::Bool, 0.49), OscWire::B(false));
    assert_eq!(format_osc_wire(OscCurveType::Bool, 0.5), OscWire::B(true));
}

#[test]
fn osc_auto_due_delta_and_heartbeat() {
    use super::scheduler::{OscAutoState, OscWire};
    use std::time::{Duration, Instant};
    let mut st = OscAutoState::default();
    let t0 = Instant::now();
    // Première valeur — toujours émise (annonce initiale au play/seek :
    // le récepteur doit retrouver l'état à la nouvelle position).
    assert!(st.due("/a", OscWire::F(0.5), t0));
    // Plateau exact — filtré (le continu statique ne spamme pas).
    assert!(!st.due("/a", OscWire::F(0.5), t0 + Duration::from_millis(50)));
    // Variation réelle — émise.
    assert!(st.due("/a", OscWire::F(0.6), t0 + Duration::from_millis(100)));
    // Bruit sub-epsilon — filtré (plateau bezier à la frontière de
    // représentation f32 : la comparaison exacte y flapperait).
    assert!(!st.due("/a", OscWire::F(0.6000001), t0 + Duration::from_millis(150)));
    // Heartbeat — une valeur tenue se ré-annonce passé ~1 s : un
    // récepteur qui redémarre retrouve l'état sans intervention.
    assert!(st.due(
        "/a",
        OscWire::F(0.6000001),
        t0 + Duration::from_millis(1200)
    ));
    // Les sous-pistes sont indépendantes — annonce initiale de /b.
    assert!(st.due("/b", OscWire::F(0.5), t0 + Duration::from_millis(1250)));
    // int/bool — comparaison exacte, pas d'epsilon.
    assert!(st.due("/i", OscWire::I(3), t0));
    assert!(!st.due("/i", OscWire::I(3), t0 + Duration::from_millis(50)));
    assert!(st.due("/i", OscWire::I(4), t0 + Duration::from_millis(100)));
}

// ─── OSC automation — intégration scheduler → UDP ───

#[cfg(test)]
mod osc_automation_tests {
    use super::super::types::*;
    use crate::commands::state::{lock_or_recover, Shared};
    use stagespace_engines::{AudioState, MergeRuntime, OscProfile, OscReceiver, OscSender};
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicBool, AtomicU64};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    fn test_shared() -> Shared {
        let sender = OscSender::new(OscProfile::GenericCartesian, "127.0.0.1".to_string(), 7000);
        let merge =
            MergeRuntime::new("127.0.0.1".to_string(), 0, sender, 60.0).expect("merge bind");
        Shared {
            audio_state: Arc::new(Mutex::new(AudioState::new())),
            event_sink: Arc::new(Mutex::new(None)),
            movements: Arc::new(Mutex::new(HashMap::new())),
            poses: Arc::new(Mutex::new(HashMap::new())),
            pending_move_ids: Arc::new(Mutex::new(std::collections::HashSet::new())),
            move_generation: Arc::new(AtomicU64::new(0)),
            merge_runtime: Arc::new(Mutex::new(merge)),
            recall_in_progress: Arc::new(AtomicBool::new(false)),
            deactivate_gen: Arc::new(AtomicU64::new(0)),
            score_timeline: Arc::new(Mutex::new(ScoreTimeline::default())),
            osc_out_target: Arc::new(Mutex::new(("127.0.0.1".to_string(), 8000))),
            osc_receiver: Arc::new(Mutex::new(OscReceiver::new(0))),
            plugin_registry: None,
            plugins_dir: None,
        }
    }

    fn kf(t: u64, v: f64) -> ScoreKeyframe {
        ScoreKeyframe {
            t,
            v,
            interp: ScoreInterp::Linear,
            tin: None,
            tout: None,
        }
    }

    fn lane(target: &str, value_type: OscCurveType, kfs: Vec<ScoreKeyframe>) -> OscAutoLane {
        OscAutoLane {
            target: Some(target.to_string()),
            value_type,
            keyframes: kfs,
        }
    }

    /// Collecte les messages OSC entrants pendant `dur_ms` —
    /// `addr → [(instant_ms relatif, premier arg)]`.
    fn collect(
        listener: &std::net::UdpSocket,
        dur_ms: u64,
    ) -> HashMap<String, Vec<(u64, rosc::OscType)>> {
        let t0 = std::time::Instant::now();
        let deadline = t0 + Duration::from_millis(dur_ms);
        let mut out: HashMap<String, Vec<(u64, rosc::OscType)>> = HashMap::new();
        while std::time::Instant::now() < deadline {
            let mut buf = [0u8; 512];
            match listener.recv_from(&mut buf) {
                Ok((n, _)) => {
                    if let Ok((_, rosc::OscPacket::Message(msg))) =
                        rosc::decoder::decode_udp(&buf[..n])
                    {
                        if let Some(arg) = msg.args.first() {
                            out.entry(msg.addr.clone())
                                .or_default()
                                .push((t0.elapsed().as_millis() as u64, arg.clone()));
                        }
                    }
                }
                Err(_) => break,
            }
        }
        out
    }

    fn kill(sh: &Shared) {
        lock_or_recover(&sh.score_timeline).generation += 1;
    }

    #[test]
    fn ramp_streams_at_tick_rate_and_plateau_is_delta_filtered() {
        // Doctrine delta-send : la rampe (valeur mouvante) émet au
        // tick ~20 Hz ; le plateau (valeur tenue) ne parle qu'à
        // l'annonce initiale — le heartbeat 1 s n'est pas encore dû
        // dans la fenêtre de 600 ms. C'est LE garde-fou anti-flood :
        // une partition tenue ne doit pas coûter 20 msg/s/adresse.
        let sh = test_shared();
        let listener = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        listener
            .set_read_timeout(Some(Duration::from_millis(120)))
            .unwrap();
        let desk = listener.local_addr().unwrap().to_string();
        {
            let mut tl = lock_or_recover(&sh.score_timeline);
            tl.duration_ms = 3000;
            tl.osc_curves.insert(
                "/test/ramp".to_string(),
                lane(&desk, OscCurveType::Float, vec![kf(0, 0.0), kf(3000, 1.0)]),
            );
            tl.osc_curves.insert(
                "/test/plateau".to_string(),
                lane(&desk, OscCurveType::Float, vec![kf(0, 0.5)]),
            );
        }
        super::super::scheduler::spawn_score_thread(&sh, &sh.score_timeline.clone())
            .expect("spawn");

        let got = collect(&listener, 600);
        kill(&sh);

        let ramp = got.get("/test/ramp").expect("la rampe doit parler");
        assert!(
            ramp.len() >= 6,
            "rampe mouvante → flux au tick (~12 attendus en 600 ms, reçu {})",
            ramp.len()
        );
        // Les valeurs montent avec la courbe — typées Float (f32).
        let vals: Vec<f32> = ramp
            .iter()
            .map(|(_, a)| match a {
                rosc::OscType::Float(f) => *f,
                other => panic!("la rampe doit être typée f32, reçu {other:?}"),
            })
            .collect();
        assert!(
            vals.windows(2).all(|w| w[1] >= w[0]),
            "valeurs croissantes avec la rampe : {vals:?}"
        );
        assert!(
            vals.last().unwrap() - vals.first().unwrap() > 0.05,
            "la courbe a réellement progressé dans la fenêtre"
        );

        let plateau_count = got.get("/test/plateau").map_or(0, |v| v.len());
        assert!(
            plateau_count <= 2,
            "plateau delta-filtré — annonce initiale seule (reçu {plateau_count})"
        );
        assert!(
            plateau_count >= 1,
            "le plateau s'annonce au moins une fois au play"
        );
    }

    #[test]
    fn int_lane_emits_rounded_i32() {
        // Typage par sous-piste — la rampe 0→100 arrondit à l'émission :
        // wire strictement Int32, jamais de float (protocoles stricts).
        let sh = test_shared();
        let listener = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        listener
            .set_read_timeout(Some(Duration::from_millis(120)))
            .unwrap();
        let desk = listener.local_addr().unwrap().to_string();
        {
            let mut tl = lock_or_recover(&sh.score_timeline);
            tl.duration_ms = 3000;
            tl.osc_curves.insert(
                "/test/int".to_string(),
                lane(&desk, OscCurveType::Int, vec![kf(0, 0.0), kf(3000, 100.0)]),
            );
        }
        super::super::scheduler::spawn_score_thread(&sh, &sh.score_timeline.clone())
            .expect("spawn");

        let got = collect(&listener, 500);
        kill(&sh);

        let msgs = got.get("/test/int").expect("la lane int doit parler");
        assert!(!msgs.is_empty(), "au moins un message int");
        for (_, a) in msgs {
            match a {
                rosc::OscType::Int(_) => {}
                other => panic!("la lane int doit émettre des i32, reçu {other:?}"),
            }
        }
    }

    #[test]
    fn disarmed_automation_is_silent() {
        // Garde dry-run — `osc_armed` faux = rien ne part, la partition
        // continue de tourner en silence (répétition sans renderer).
        let sh = test_shared();
        lock_or_recover(&sh.merge_runtime).set_osc_armed(false);
        let listener = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        listener
            .set_read_timeout(Some(Duration::from_millis(120)))
            .unwrap();
        let desk = listener.local_addr().unwrap().to_string();
        {
            let mut tl = lock_or_recover(&sh.score_timeline);
            tl.duration_ms = 3000;
            tl.osc_curves.insert(
                "/test/ramp".to_string(),
                lane(&desk, OscCurveType::Float, vec![kf(0, 0.0), kf(3000, 1.0)]),
            );
        }
        super::super::scheduler::spawn_score_thread(&sh, &sh.score_timeline.clone())
            .expect("spawn");

        let got = collect(&listener, 400);
        kill(&sh);
        assert!(
            got.get("/test/ramp").map_or(0, |v| v.len()) == 0,
            "désarmé — silence total côté automation"
        );
    }
}
