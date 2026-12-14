use super::*;

fn recv() -> OscReceiver {
    OscReceiver::new(8001)
}

fn channel_mapping(addr: &str, ch: SpatialChannel, obj: ObjectRef) -> OscMapping {
    OscMapping {
        address: addr.to_string(),
        destination: MappingDestination::Channel {
            channel: ch,
            object: obj,
        },
        transform: Transform::default(),
        enabled: true,
        source: MappingSource::Value,
    }
}

// ── match_address ──

#[test]
fn test_match_exact() {
    let c = match_address("/track/1/x", "/track/1/x").unwrap();
    assert!(c.is_empty());
    assert!(match_address("/track/1/x", "/track/2/x").is_none());
    assert!(match_address("/track/1/x", "/track/1").is_none());
}

#[test]
fn test_match_wildcard() {
    let c = match_address("/track/*/gain", "/track/7/gain").unwrap();
    assert_eq!(c, vec!["7".to_string()]);
    let c = match_address("/*/*/x", "/a/b/x").unwrap();
    assert_eq!(c, vec!["a".to_string(), "b".to_string()]);
    assert!(match_address("/track/*/gain", "/track/1/freq").is_none());
}

// ── Transform ──

#[test]
fn test_transform_affine_clamp() {
    let t = Transform {
        scale: 2.0,
        offset: 1.0,
        min: Some(0.0),
        max: Some(5.0),
        ..Default::default()
    };
    assert_eq!(t.apply(1.0), 3.0);
    assert_eq!(t.apply(10.0), 5.0);
    assert_eq!(t.apply(-10.0), 0.0);
}

#[test]
fn test_transform_deadzone() {
    let t = Transform {
        deadzone: 0.1,
        ..Default::default()
    };
    assert_eq!(t.apply(0.05), 0.0);
    assert_eq!(t.apply(-0.05), 0.0);
    assert_eq!(t.apply(0.5), 0.5);
}

// ── Validation ──

#[test]
fn test_add_mapping_validation() {
    let r = recv();
    // Adresse invalide
    let mut m = channel_mapping("track/1", SpatialChannel::Gain, ObjectRef::Index(0));
    assert!(r.add_mapping(m.clone()).is_err());
    // Wildcard object sans wildcard dans l'adresse
    m = channel_mapping(
        "/track/gain",
        SpatialChannel::Gain,
        ObjectRef::Wildcard("*".into()),
    );
    assert!(r.add_mapping(m).is_err());
    // Wildcard index trop grand
    m = channel_mapping(
        "/track/*/gain",
        SpatialChannel::Gain,
        ObjectRef::Wildcard("*1".into()),
    );
    assert!(r.add_mapping(m).is_err());
    // Smooth hors [0,1)
    m = channel_mapping("/x", SpatialChannel::Gain, ObjectRef::Index(0));
    m.transform.smooth = 1.5;
    assert!(r.add_mapping(m).is_err());
    // min > max
    m = channel_mapping("/x", SpatialChannel::Gain, ObjectRef::Index(0));
    m.transform.min = Some(2.0);
    m.transform.max = Some(1.0);
    assert!(r.add_mapping(m).is_err());
}

// ── Handler (passif) ──

#[test]
fn test_handler_mapping_stores_value() {
    let r = recv();
    r.add_handler_mapping("/fader/1", "fader1").unwrap();
    r.handle_message("/fader/1", vec![0.5]);
    assert_eq!(r.get_last_value("fader1"), Some(vec![0.5]));
    assert_eq!(r.get_last_value("/fader/1"), None); // key = handler name
}

// ── Routage macro ──

#[test]
fn test_macro_routing() {
    let r = recv();
    let macros = Arc::new(MacroState::new());
    r.set_targets(OscInTargets {
        macros: Some(macros.clone()),
        ..Default::default()
    });
    r.add_mapping(OscMapping {
        address: "/ctl/scale".into(),
        destination: MappingDestination::Macro {
            name: MacroTarget::Scale,
        },
        transform: Transform {
            scale: 2.0,
            ..Default::default()
        },
        enabled: true,
        source: MappingSource::Value,
    })
    .unwrap();
    r.handle_message("/ctl/scale", vec![0.75]);
    assert_eq!(f64::from_bits(macros.scale.load(Ordering::Relaxed)), 1.5);
    assert_eq!(r.get_last_value("macro:scale"), Some(vec![1.5]));
}

// ── Routage channel + wildcard ──

#[test]
fn test_channel_routing_wildcard() {
    let r = recv();
    let channels: Arc<RwLock<HashMap<usize, SpatialChannels>>> =
        Arc::new(RwLock::new(HashMap::new()));
    r.set_targets(OscInTargets {
        object_channels: Some(channels.clone()),
        ..Default::default()
    });
    r.add_mapping(channel_mapping(
        "/track/*/gain",
        SpatialChannel::Gain,
        ObjectRef::Wildcard("*".into()),
    ))
    .unwrap();
    r.handle_message("/track/3/gain", vec![0.8]);
    let chs = channels.read().unwrap();
    assert_eq!(chs.get(&3).and_then(|c| c.gain), Some(0.8));
}

#[test]
fn test_channel_routing_non_numeric_wildcard_dropped() {
    let r = recv();
    let channels: Arc<RwLock<HashMap<usize, SpatialChannels>>> =
        Arc::new(RwLock::new(HashMap::new()));
    r.set_targets(OscInTargets {
        object_channels: Some(channels.clone()),
        ..Default::default()
    });
    r.add_mapping(channel_mapping(
        "/track/*/gain",
        SpatialChannel::Gain,
        ObjectRef::Wildcard("*".into()),
    ))
    .unwrap();
    r.handle_message("/track/abc/gain", vec![0.8]);
    assert!(channels.read().unwrap().is_empty());
    // Le feedback est quand même stocké (clé = wildcard brut)
    assert_eq!(r.get_last_value("channel:Gain:*"), Some(vec![0.8]));
}

// ── Routage position ──

#[test]
fn test_position_routing() {
    let r = recv();
    let positions: Arc<RwLock<HashMap<usize, [f64; 3]>>> = Arc::new(RwLock::new(HashMap::new()));
    r.set_targets(OscInTargets {
        manual_positions: Some(positions.clone()),
        ..Default::default()
    });
    r.add_mapping(OscMapping {
        address: "/spacemouse/pos".into(),
        destination: MappingDestination::Position {
            object: ObjectRef::Index(2),
        },
        transform: Transform::default(),
        enabled: true,
        source: MappingSource::Value,
    })
    .unwrap();
    r.handle_message("/spacemouse/pos", vec![1.0, 2.0, 3.0]);
    assert_eq!(positions.read().unwrap().get(&2), Some(&[1.0, 2.0, 3.0]));
    // Pas assez de valeurs → pas de routage
    r.handle_message("/spacemouse/pos", vec![9.0]);
    assert_eq!(positions.read().unwrap().get(&2), Some(&[1.0, 2.0, 3.0]));
}

// ── Enable / suppression ──

#[test]
fn test_disabled_mapping_not_routed() {
    let r = recv();
    r.add_mapping(OscMapping {
        address: "/x".into(),
        destination: MappingDestination::Handler { name: "h".into() },
        transform: Transform::default(),
        enabled: false,
        source: MappingSource::Value,
    })
    .unwrap();
    r.handle_message("/x", vec![1.0]);
    assert!(r.get_last_value("h").is_none());
}

#[test]
fn test_in_disabled_drops_all() {
    let r = recv();
    r.add_handler_mapping("/x", "h").unwrap();
    r.set_in_enabled(false);
    r.handle_message("/x", vec![1.0]);
    assert!(r.get_last_value("h").is_none());
    assert_eq!(r.stats().messages_dropped, 1);
    r.set_in_enabled(true);
    r.handle_message("/x", vec![2.0]);
    assert_eq!(r.get_last_value("h"), Some(vec![2.0]));
}

#[test]
fn test_suppress_window() {
    let r = recv();
    r.add_handler_mapping("/x", "h").unwrap();
    r.suppress_ms(100);
    assert!(r.is_suppressed());
    r.handle_message("/x", vec![1.0]);
    assert!(r.get_last_value("h").is_none());
    std::thread::sleep(Duration::from_millis(120));
    r.handle_message("/x", vec![2.0]);
    assert_eq!(r.get_last_value("h"), Some(vec![2.0]));
}

// ── Lissage ──

#[test]
fn test_smoothing_converges() {
    let r = recv();
    r.add_mapping(OscMapping {
        address: "/jitter".into(),
        destination: MappingDestination::Handler { name: "j".into() },
        transform: Transform {
            smooth: 0.5,
            ..Default::default()
        },
        enabled: true,
        source: MappingSource::Value,
    })
    .unwrap();
    r.handle_message("/jitter", vec![0.0]);
    r.handle_message("/jitter", vec![1.0]);
    // État initialisé à 0, puis 0.5*0 + 0.5*1 = 0.5
    assert_eq!(r.get_last_value("j"), Some(vec![0.5]));
    r.handle_message("/jitter", vec![1.0]);
    // 0.5*0.5 + 0.5*1 = 0.75
    assert_eq!(r.get_last_value("j"), Some(vec![0.75]));
}

// ── Hot-reload pendant run ──

#[test]
fn test_mappings_shared_for_hot_reload() {
    let r = recv();
    r.add_handler_mapping("/a", "ha").unwrap();
    // Simule ce que fait le thread socket : handle_message lit
    // les mappings live — pas de clone figé au start()
    r.handle_message("/a", vec![1.0]);
    assert_eq!(r.get_last_value("ha"), Some(vec![1.0]));
    r.remove_mapping("/a");
    r.add_handler_mapping("/b", "hb").unwrap();
    r.handle_message("/a", vec![2.0]);
    r.handle_message("/b", vec![3.0]);
    assert_eq!(r.get_last_value("ha"), Some(vec![1.0])); // inchangé
    assert_eq!(r.get_last_value("hb"), Some(vec![3.0]));
}

// ── Stats ──

#[test]
fn test_stats() {
    let r = recv();
    r.add_handler_mapping("/x", "h").unwrap();
    r.handle_message("/x", vec![1.0]);
    r.handle_message("/unmapped", vec![1.0]);
    let s = r.stats();
    assert_eq!(s.packets_received, 2);
    assert_eq!(s.messages_matched, 1);
    assert_eq!(s.values_routed, 1);
}

// ── CRUD legacy ──

#[test]
fn test_osc_receiver_new() {
    let receiver = OscReceiver::new(8001);
    assert_eq!(receiver.port, 8001);
    assert!(!receiver.is_running);
    assert!(receiver.in_enabled());
}

#[test]
fn test_list_and_clear_mappings() {
    let r = recv();
    r.add_handler_mapping("/a", "ha").unwrap();
    r.add_handler_mapping("/b", "hb").unwrap();
    assert_eq!(r.list_mappings().len(), 2);
    r.clear_mappings();
    assert_eq!(r.list_mappings().len(), 0);
}

#[test]
fn test_get_all_values() {
    let r = recv();
    assert_eq!(r.get_all_values().len(), 0);
    r.add_handler_mapping("/x", "h").unwrap();
    r.handle_message("/x", vec![1.0, 2.0]);
    let all = r.get_all_values();
    assert_eq!(all.get("h"), Some(&vec![1.0, 2.0]));
}

// ── Borne sur les index d'objet (anti wildcard-storm) ──

#[test]
fn test_out_of_range_object_index_rejected() {
    let r = recv();
    let channels: Arc<RwLock<HashMap<usize, SpatialChannels>>> =
        Arc::new(RwLock::new(HashMap::new()));
    let positions: Arc<RwLock<HashMap<usize, [f64; 3]>>> = Arc::new(RwLock::new(HashMap::new()));
    r.set_targets(OscInTargets {
        object_channels: Some(channels.clone()),
        manual_positions: Some(positions.clone()),
        ..Default::default()
    });
    r.add_mapping(channel_mapping(
        "/track/*/gain",
        SpatialChannel::Gain,
        ObjectRef::Wildcard("*".into()),
    ))
    .unwrap();
    r.add_mapping(OscMapping {
        address: "/obj/*/pos".into(),
        destination: MappingDestination::Position {
            object: ObjectRef::Wildcard("*".into()),
        },
        transform: Transform::default(),
        enabled: true,
        source: MappingSource::Value,
    })
    .unwrap();

    // Index >= MAX_OBJECTS (1024) → rejeté, les maps ne grossissent pas
    r.handle_message("/track/5000/gain", vec![0.8]);
    r.handle_message("/obj/99999/pos", vec![1.0, 2.0, 3.0]);
    assert!(channels.read().unwrap().is_empty());
    assert!(positions.read().unwrap().is_empty());
    assert_eq!(r.stats().values_routed, 0);

    // Index valide → routé
    r.handle_message("/track/3/gain", vec![0.8]);
    r.handle_message("/obj/7/pos", vec![1.0, 2.0, 3.0]);
    assert_eq!(
        channels.read().unwrap().get(&3).and_then(|c| c.gain),
        Some(0.8)
    );
    assert_eq!(positions.read().unwrap().get(&7), Some(&[1.0, 2.0, 3.0]));
    assert_eq!(r.stats().values_routed, 2);
}

#[test]
fn test_max_objects_configurable() {
    let r = recv();
    assert_eq!(r.max_objects(), MAX_OBJECTS);
    let channels: Arc<RwLock<HashMap<usize, SpatialChannels>>> =
        Arc::new(RwLock::new(HashMap::new()));
    r.set_targets(OscInTargets {
        object_channels: Some(channels.clone()),
        ..Default::default()
    });
    r.add_mapping(channel_mapping(
        "/track/*/gain",
        SpatialChannel::Gain,
        ObjectRef::Wildcard("*".into()),
    ))
    .unwrap();
    r.set_max_objects(8);
    assert_eq!(r.max_objects(), 8);
    r.handle_message("/track/9/gain", vec![0.5]);
    assert!(channels.read().unwrap().is_empty());
    r.handle_message("/track/7/gain", vec![0.5]);
    assert_eq!(
        channels.read().unwrap().get(&7).and_then(|c| c.gain),
        Some(0.5)
    );
}

// ── Borne mémoire sur le feedback ──

#[test]
fn test_last_values_capped() {
    let r = recv();
    r.add_handler_mapping("/x", "h").unwrap();
    {
        let mut lv = r.shared.last_values.lock().unwrap();
        // Pré-remplit à la cap, en gardant "h" pour tester l'update
        lv.insert("h".to_string(), vec![0.0]);
        for i in 0..MAX_FEEDBACK_KEYS - 1 {
            lv.insert(format!("k{i}"), vec![0.0]);
        }
    }
    // Clé existante mise à jour malgré la cap atteinte
    r.handle_message("/x", vec![1.0]);
    assert_eq!(r.get_last_value("h"), Some(vec![1.0]));
    assert_eq!(r.get_all_values().len(), MAX_FEEDBACK_KEYS);
    // Nouvelle clé rejetée au-delà de la cap
    r.add_handler_mapping("/y", "h2").unwrap();
    r.handle_message("/y", vec![2.0]);
    assert!(r.get_last_value("h2").is_none());
    assert_eq!(r.get_all_values().len(), MAX_FEEDBACK_KEYS);
}

// ── Bundle depth limit ──

fn nested_bundle(depth: usize, leaf: OscPacket) -> OscPacket {
    let mut p = leaf;
    for _ in 0..depth {
        p = OscPacket::Bundle(rosc::OscBundle {
            timetag: rosc::OscTime {
                seconds: 0,
                fractional: 1,
            },
            content: vec![p],
        });
    }
    p
}

#[test]
fn test_bundle_depth_limit() {
    let r = recv();
    r.add_handler_mapping("/x", "h").unwrap();
    let shared = r.shared.clone();

    // Bundle de 2 niveaux → le message interne est dispatché
    let ok = nested_bundle(
        2,
        OscPacket::Message(rosc::OscMessage {
            addr: "/x".to_string(),
            args: vec![OscType::Float(0.5)],
        }),
    );
    handle_packet(ok, &shared, 0, "127.0.0.1:1".parse().unwrap());
    assert_eq!(r.get_last_value("h"), Some(vec![0.5]));

    // Bundle imbriqué > MAX_BUNDLE_DEPTH → droppé, pas de stack overflow
    let deep = nested_bundle(
        MAX_BUNDLE_DEPTH + 4,
        OscPacket::Message(rosc::OscMessage {
            addr: "/x".to_string(),
            args: vec![OscType::Float(9.9)],
        }),
    );
    handle_packet(deep, &shared, 0, "127.0.0.1:1".parse().unwrap());
    assert_eq!(r.get_last_value("h"), Some(vec![0.5])); // inchangé
    assert!(r.stats().messages_dropped >= 1);
}

// ── Vrai socket UDP (couverture réelle du pipeline recv) ──

fn send_udp(addr: &str, args: Vec<OscType>, port: u16) {
    let sock = UdpSocket::bind("127.0.0.1:0").unwrap();
    let pkt = OscPacket::Message(rosc::OscMessage {
        addr: addr.to_string(),
        args,
    });
    let bytes = rosc::encoder::encode(&pkt).unwrap();
    sock.send_to(&bytes, ("127.0.0.1", port)).unwrap();
}

fn wait_until(cond: impl Fn() -> bool) -> bool {
    let deadline = Instant::now() + Duration::from_secs(2);
    while Instant::now() < deadline {
        if cond() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    false
}

#[test]
fn test_real_socket_udp_routing() {
    let mut r = OscReceiver::new(0); // port éphémère
    r.add_handler_mapping("/test/fader", "f").unwrap();
    let macros = Arc::new(MacroState::new());
    let channels: Arc<RwLock<HashMap<usize, SpatialChannels>>> =
        Arc::new(RwLock::new(HashMap::new()));
    r.set_targets(OscInTargets {
        macros: Some(macros.clone()),
        object_channels: Some(channels.clone()),
        ..Default::default()
    });
    r.add_mapping(OscMapping {
        address: "/ctl/scale".into(),
        destination: MappingDestination::Macro {
            name: MacroTarget::Scale,
        },
        transform: Transform::default(),
        enabled: true,
        source: MappingSource::Value,
    })
    .unwrap();
    r.add_mapping(channel_mapping(
        "/track/*/gain",
        SpatialChannel::Gain,
        ObjectRef::Wildcard("*".into()),
    ))
    .unwrap();

    r.start().unwrap();
    assert!(r.is_alive());
    let port = r.port;
    assert_ne!(port, 0, "port éphémère non résolu");

    send_udp("/test/fader", vec![OscType::Float(0.5)], port);
    send_udp("/ctl/scale", vec![OscType::Float(1.5)], port);
    send_udp("/track/3/gain", vec![OscType::Float(0.8)], port);

    assert!(wait_until(|| r.get_last_value("f").is_some()));
    assert_eq!(r.get_last_value("f"), Some(vec![0.5]));

    assert!(wait_until(|| {
        f64::from_bits(macros.scale.load(Ordering::Relaxed)) == 1.5
    }));
    // 0.8 n'est pas représentable en f32 — la valeur routée est
    // 0.8f32 as f64 ≈ 0.8000000119, jamais égale à 0.8f64 exactement.
    assert!(wait_until(|| {
        channels
            .read()
            .unwrap()
            .get(&3)
            .and_then(|c| c.gain)
            .is_some_and(|g| (g - 0.8).abs() < 1e-6)
    }));

    let s = r.stats();
    assert!(s.packets_received >= 3);
    assert_eq!(s.decode_errors, 0);
    r.stop();
    assert!(!r.is_alive());
}

#[test]
fn test_double_start_error_and_restart() {
    let mut r = OscReceiver::new(0);
    r.start().unwrap();
    assert!(r.is_running);
    assert!(r.is_alive());
    // Double-start → erreur explicite
    assert!(r.start().is_err());
    r.stop();
    assert!(!r.is_running);
    assert!(!r.is_alive());
    // Restart propre après stop
    r.start().unwrap();
    assert!(r.is_running);
    assert!(r.is_alive());
    r.stop();
}

#[test]
fn test_decode_errors_counted() {
    let mut r = OscReceiver::new(0);
    r.start().unwrap();
    let sock = UdpSocket::bind("127.0.0.1:0").unwrap();
    // Datagram non-OSC → erreur de décodage comptée (pas de drop silencieux)
    sock.send_to(b"definitely not an osc packet", ("127.0.0.1", r.port))
        .unwrap();
    assert!(wait_until(|| r.stats().decode_errors >= 1));
    r.stop();
}

#[test]
fn test_timecode_stamps_lock_timestamp() {
    // B1.1 — le lock TC mesure le flux timecode continu, distinct du
    // voyant console (toute commande /stagespace/*).
    let mut r = OscReceiver::new(0);
    r.start().unwrap();
    let port = r.port;

    assert!(r.last_timecode_age().is_none());

    // Une commande show quelconque ne doit PAS compter pour le lock TC.
    send_udp("/stagespace/status", vec![], port);
    std::thread::sleep(Duration::from_millis(50));
    assert!(
        r.last_timecode_age().is_none(),
        "une commande non-timecode ne doit pas tamponner le lock"
    );

    send_udp("/stagespace/timecode", vec![OscType::Float(12.5)], port);
    assert!(wait_until(|| r.last_timecode_age().is_some()));
    let age = r.last_timecode_age().unwrap();
    assert!(
        age < 1.0,
        "le lock doit être frais juste après réception : {age}"
    );

    // Forme string HH:MM:SS:FF aussi.
    send_udp(
        "/stagespace/timecode",
        vec![OscType::String("00:00:01:10".into())],
        port,
    );
    assert!(wait_until(|| r.last_timecode_age().is_some()));
}

#[test]
fn test_format_smpte() {
    use crate::osc_receiver::OscReceiver;
    assert_eq!(OscReceiver::format_smpte(0.0, 25.0), "00:00:00:00");
    assert_eq!(OscReceiver::format_smpte(12.5, 25.0), "00:00:12:12");
    assert_eq!(OscReceiver::format_smpte(3661.5, 25.0), "01:01:01:12");
    // fps 30 : 0.5s = frame 15.
    assert_eq!(OscReceiver::format_smpte(12.5, 30.0), "00:00:12:15");
    // Négatif clampé à zéro — jamais de string négative.
    assert_eq!(OscReceiver::format_smpte(-1.0, 25.0), "00:00:00:00");
}

#[test]
fn test_media_timecode_emission() {
    // B1.5 — `{prefix}/tc <secs:float> <smpte:string>` vers la cible
    // media-sync. Socket réel : un listener joue le desk.
    let listener = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    listener
        .set_read_timeout(Some(Duration::from_millis(500)))
        .unwrap();
    let desk_addr = listener.local_addr().unwrap();

    let r = OscReceiver::new(0);
    // Le receiver n'est pas démarré — on injecte le socket de réponse
    // à la main (le thread le pose normalement au démarrage).
    let sender = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    *r.reply_socket_handle()
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = Some(std::sync::Arc::new(sender));

    // Sans cible configurée : silence (et pas de panic).
    r.send_media_timecode(1.0);
    assert!(listener.recv_from(&mut [0u8; 512]).is_err());

    r.set_media_sync(Some(desk_addr), "/media".to_string());
    r.send_media_timecode(12.5);
    let mut buf = [0u8; 512];
    let (n, _src) = listener.recv_from(&mut buf).unwrap();
    let packet = rosc::decoder::decode_udp(&buf[..n]).unwrap().1;
    let rosc::OscPacket::Message(msg) = packet else {
        panic!("message attendu");
    };
    assert_eq!(msg.addr, "/media/tc");
    assert_eq!(msg.args.len(), 2);
    match &msg.args[0] {
        OscType::Float(f) => assert!((f - 12.5).abs() < 0.01, "secondes float : {f}"),
        other => panic!("arg0 float attendu, got {other:?}"),
    }
    match &msg.args[1] {
        OscType::String(smp) => assert_eq!(smp, "00:00:12:12"),
        other => panic!("arg1 string attendu, got {other:?}"),
    }

    // fps reconfiguré → le frame count suit.
    r.set_timecode_fps(30.0);
    r.send_media_timecode(12.5);
    let (n, _) = listener.recv_from(&mut buf).unwrap();
    let packet = rosc::decoder::decode_udp(&buf[..n]).unwrap().1;
    let rosc::OscPacket::Message(msg) = packet else {
        panic!("message attendu");
    };
    match &msg.args[1] {
        OscType::String(smp) => assert_eq!(smp, "00:00:12:15"),
        other => panic!("arg1 string attendu, got {other:?}"),
    }
}

// ── D2 : matching # multi-segments ──

#[test]
fn test_match_hash_terminal() {
    // # terminal : zéro ou plusieurs segments, non capturant.
    assert!(match_address("/mixer/#", "/mixer").is_some());
    assert!(match_address("/mixer/#", "/mixer/bus").is_some());
    assert!(match_address("/mixer/#", "/mixer/bus/3/gain").is_some());
    // Zéro capture — les indices des * ne dérivent pas.
    assert_eq!(match_address("/mixer/#", "/mixer/bus/3").unwrap().len(), 0);
    // Hors préfixe : pas de match.
    assert!(match_address("/mixer/#", "/other/bus").is_none());
}

#[test]
fn test_match_hash_mid_pattern() {
    // # milieu de pattern : backtracking jusqu'à la queue littérale.
    assert!(match_address("/a/#/gain", "/a/gain").is_some());
    assert!(match_address("/a/#/gain", "/a/bus/3/gain").is_some());
    assert!(match_address("/a/#/gain", "/a/bus/3/freq").is_none());
}

#[test]
fn test_match_hash_preserves_star_captures() {
    // La capture * reste indexée sur les seules étoiles — # n'en crée pas.
    let c = match_address("/track/*/#/gain", "/track/7/bus/2/gain").unwrap();
    assert_eq!(c, vec!["7".to_string()]);
    // Étoile après le # — le backtracking la positionne correctement.
    let c = match_address("/a/#/b/*", "/a/x/y/b/9").unwrap();
    assert_eq!(c, vec!["9".to_string()]);
    // Rollback : un échec complet ne laisse aucune capture orpheline.
    assert!(match_address("/a/#/b/*", "/a/x/y/c/9").is_none());
}

// ── D2 : destination modparam ──

fn mod_table_with_rule() -> (
    Arc<RwLock<Arc<Vec<crate::kinematics::ChannelModulation>>>>,
    String,
) {
    let rule = crate::kinematics::ChannelModulation::new(
        crate::kinematics::KinematicSource::Speed,
        SpatialChannel::Gain,
        1.0,
    );
    let id = rule.id.clone();
    (Arc::new(RwLock::new(Arc::new(vec![rule]))), id)
}

#[test]
fn test_modparam_routing_patches_rule_in_place() {
    let r = recv();
    let (table, rule_id) = mod_table_with_rule();
    r.set_targets(OscInTargets {
        channel_modulations: Some(table.clone()),
        ..Default::default()
    });
    r.add_mapping(OscMapping {
        address: "/ctl/modscale".into(),
        destination: MappingDestination::ModulationParam {
            rule: rule_id.clone(),
            field: ModParamField::Scale,
        },
        transform: Transform::default(),
        enabled: true,
        source: MappingSource::Value,
    })
    .unwrap();
    r.handle_message("/ctl/modscale", vec![2.5]);
    let guard = table.read().unwrap_or_else(|e| e.into_inner());
    assert_eq!(guard[0].scale, 2.5);
    // L'identité est préservée — même règle, même id.
    assert_eq!(guard[0].id, rule_id);
}

#[test]
fn test_modparam_unknown_rule_is_not_routed() {
    let r = recv();
    let (table, _id) = mod_table_with_rule();
    r.set_targets(OscInTargets {
        channel_modulations: Some(table.clone()),
        ..Default::default()
    });
    r.add_mapping(OscMapping {
        address: "/ctl/modx".into(),
        destination: MappingDestination::ModulationParam {
            rule: "inexistant".into(),
            field: ModParamField::Offset,
        },
        transform: Transform::default(),
        enabled: true,
        source: MappingSource::Value,
    })
    .unwrap();
    r.handle_message("/ctl/modx", vec![9.0]);
    let guard = table.read().unwrap_or_else(|e| e.into_inner());
    // Rien n'a été patché — la règle réelle garde son offset d'origine.
    assert_eq!(guard[0].offset, 0.0);
}

#[test]
fn test_modparam_min_max_fields() {
    let r = recv();
    let (table, rule_id) = mod_table_with_rule();
    r.set_targets(OscInTargets {
        channel_modulations: Some(table.clone()),
        ..Default::default()
    });
    for (field, addr, v) in [
        (ModParamField::Min, "/ctl/min", 0.2),
        (ModParamField::Max, "/ctl/max", 4.0),
    ] {
        r.add_mapping(OscMapping {
            address: addr.into(),
            destination: MappingDestination::ModulationParam {
                rule: rule_id.clone(),
                field,
            },
            transform: Transform::default(),
            enabled: true,
            source: MappingSource::Value,
        })
        .unwrap();
        r.handle_message(addr, vec![v]);
    }
    let guard = table.read().unwrap_or_else(|e| e.into_inner());
    assert_eq!(guard[0].min, 0.2);
    assert_eq!(guard[0].max, 4.0);
}

// ── D2 : aspects delta / velocity ──

#[test]
fn test_delta_aspect_routes_variation_not_value() {
    let r = recv();
    r.add_mapping(OscMapping {
        address: "/enc/1".into(),
        destination: MappingDestination::Handler { name: "enc".into() },
        transform: Transform::default(),
        enabled: true,
        source: MappingSource::Delta,
    })
    .unwrap();
    // Premier message : pas de référence — delta 0, pas de saut.
    r.handle_message("/enc/1", vec![0.5]);
    assert_eq!(r.get_last_value("enc"), Some(vec![0.0]));
    // Variation +0.3 — c'est elle qui est routée, pas la valeur 0.8.
    r.handle_message("/enc/1", vec![0.8]);
    let v = r.get_last_value("enc").unwrap();
    assert!(
        (v[0] - 0.3).abs() < 1e-9,
        "delta +0.3 attendu, got {}",
        v[0]
    );
    // Variation négative.
    r.handle_message("/enc/1", vec![0.6]);
    let v = r.get_last_value("enc").unwrap();
    assert!(
        (v[0] + 0.2).abs() < 1e-9,
        "delta négatif attendu, got {}",
        v[0]
    );
}

#[test]
fn test_velocity_aspect_is_delta_over_dt() {
    let r = recv();
    r.add_mapping(OscMapping {
        address: "/jog/1".into(),
        destination: MappingDestination::Handler { name: "jog".into() },
        transform: Transform::default(),
        enabled: true,
        source: MappingSource::Velocity,
    })
    .unwrap();
    r.handle_message("/jog/1", vec![0.0]);
    assert_eq!(r.get_last_value("jog"), Some(vec![0.0]));
    // Deux messages rapprochés — la vélocité est positive et finie.
    r.handle_message("/jog/1", vec![0.5]);
    let v = r.get_last_value("jog").unwrap();
    assert!(
        v[0] > 0.0 && v[0].is_finite(),
        "vélocité positive finie, got {}",
        v[0]
    );
    // Valeur constante → vélocité nulle (delta 0).
    r.handle_message("/jog/1", vec![0.5]);
    assert_eq!(r.get_last_value("jog"), Some(vec![0.0]));
}

#[test]
fn test_aspect_transform_applies_to_derivative() {
    let r = recv();
    r.add_mapping(OscMapping {
        address: "/enc/scaled".into(),
        destination: MappingDestination::Handler {
            name: "encs".into(),
        },
        transform: Transform {
            scale: 10.0,
            ..Default::default()
        },
        enabled: true,
        source: MappingSource::Delta,
    })
    .unwrap();
    r.handle_message("/enc/scaled", vec![1.0]);
    r.handle_message("/enc/scaled", vec![1.1]);
    // Le transform s'applique À l'aspect : 0.1 × 10 = 1.0.
    let v = r.get_last_value("encs").unwrap();
    assert!(
        (v[0] - 1.0).abs() < 1e-9,
        "scale sur le delta, got {}",
        v[0]
    );
}

#[test]
fn test_modparam_resolves_by_name_when_no_id_match() {
    let r = recv();
    let (table, _id) = mod_table_with_rule();
    // Nom propre donné à la règle — l'opérateur l'adresse par son nom.
    {
        let mut guard = table.write().unwrap_or_else(|e| e.into_inner());
        let mut rules = (**guard).clone();
        rules[0].name = "monologue".to_string();
        *guard = Arc::new(rules);
    }
    r.set_targets(OscInTargets {
        channel_modulations: Some(table.clone()),
        ..Default::default()
    });
    r.add_mapping(OscMapping {
        address: "/ctl/byname".into(),
        destination: MappingDestination::ModulationParam {
            rule: "monologue".into(),
            field: ModParamField::Scale,
        },
        transform: Transform::default(),
        enabled: true,
        source: MappingSource::Value,
    })
    .unwrap();
    r.handle_message("/ctl/byname", vec![3.0]);
    let guard = table.read().unwrap_or_else(|e| e.into_inner());
    assert_eq!(guard[0].scale, 3.0);
}

#[test]
fn test_receiver_survives_icmp_port_unreachable() {
    // Régression roadtrip T1 — la séquence exacte du show-stopper Windows :
    // le socket de réception sert aussi aux réponses (try_clone). Quand une
    // réponse part vers le port d'un contrôleur fire-and-forget déjà terminé
    // (python-osc SimpleUDPClient, script one-shot), la machine répond ICMP
    // port-unreachable — et Windows matérialise cette erreur ICMP en
    // WSAECONNRESET(10054) sur le recv SUIVANT du socket partagé. Avant le
    // correctif, cette erreur était fatale : mort silencieuse du thread —
    // blackout de tout l'OSC IN (mappings + show-control) en plein show.
    // Linux ne remonte pas les erreurs ICMP sur UDP non connecté — le test y
    // passe trivialement (le routage marche, point) ; sur Windows il ne passe
    // que si ConnectionReset est traité comme transitoire.
    let mut r = OscReceiver::new(0);
    r.add_handler_mapping("/probe/alive", "alive").unwrap();
    r.start().unwrap();
    let port = r.port;

    // Trouve un port UDP garanti fermé : bind puis drop immédiat.
    let dead_port = {
        let s = UdpSocket::bind("127.0.0.1:0").unwrap();
        let p = s.local_addr().unwrap().port();
        drop(s);
        p
    };

    // Empoisonne : envoi depuis le socket de réponse (clone du socket de
    // réception) vers le port mort — mécanisme exact du feedback contrôleur.
    {
        let reply = r.reply_socket_handle();
        let guard = reply.lock().unwrap();
        let sock = guard.as_ref().expect("reply socket posé au start");
        let pkt = OscPacket::Message(rosc::OscMessage {
            addr: "/stagespace/cue/current".to_string(),
            args: vec![OscType::String("1".into()), OscType::String("x".into())],
        });
        let bytes = rosc::encoder::encode(&pkt).unwrap();
        // Plusieurs envois espacés — la remontée ICMP est asynchrone, on
        // maximise la chance qu'au moins un soit déjà mort au moment du recv.
        for _ in 0..5 {
            let _ = sock.send_to(&bytes, ("127.0.0.1", dead_port));
            std::thread::sleep(Duration::from_millis(30));
        }
    }

    // Laisse l'ICMP remonter et le recv le consommer (timeout lecture 100ms).
    std::thread::sleep(Duration::from_millis(300));

    // Le receiver doit être TOUJOURS vivant et router le message suivant.
    assert!(
        r.is_alive(),
        "le thread receiver est mort après l'ICMP port-unreachable — blackout OSC IN"
    );
    send_udp("/probe/alive", vec![OscType::Float(1.0)], port);
    assert!(
        wait_until(|| r.get_last_value("alive").is_some()),
        "le routage ne reprend pas après l'ICMP — le thread est mort"
    );
    r.stop();
}

// ── Noise lane (routage anti-flood) ──
//
// Un flux non-matché (spatializer qui cause, console en stream continu,
// garbage réseau) ne doit ni payer le scan des mappings à pleine cadence,
// ni noyer le canal de contrôle `/stagespace/*`. La noise lane verdicté
// l'adresse au premier scan vide, échantillonne à NOISE_SAMPLE_WINDOW et
// droppe le reste pour un hash lookup — jusqu'à la prochaine mutation
// des mappings qui invalide les verdicts.

fn noise_msg(addr: &str, v: f32) -> OscPacket {
    OscPacket::Message(OscMessage {
        addr: addr.to_string(),
        args: vec![OscType::Float(v)],
    })
}

fn noise_src() -> std::net::SocketAddr {
    "127.0.0.1:1111".parse().unwrap()
}

fn noise_dropped(r: &OscReceiver) -> u64 {
    r.shared.stats.noise_dropped.load(Ordering::Relaxed)
}

#[test]
fn noise_lane_throttles_unmatched_stream() {
    let r = recv();
    // Rafale de 50 messages sur une adresse non-matchée — le premier passe
    // (scan + verdict), les suivants dans la fenêtre sont droppés.
    for _ in 0..50 {
        handle_packet(noise_msg("/noise/stream", 1.0), &r.shared, 0, noise_src());
    }
    let dropped = noise_dropped(&r);
    assert!(
        dropped >= 40,
        "la rafale non-matchée devrait être majoritairement droppée, got {dropped}"
    );
    // L'échantillon initial a alimenté le cache par adresse (nodes OSCInput).
    let lv = r.shared.last_by_address.lock().unwrap();
    assert_eq!(lv.get("/noise/stream"), Some(&vec![1.0]));
}

#[test]
fn noise_lane_samples_pass_after_window() {
    let r = recv();
    handle_packet(noise_msg("/noise/slow", 1.0), &r.shared, 0, noise_src());
    handle_packet(noise_msg("/noise/slow", 1.5), &r.shared, 0, noise_src());
    assert_eq!(noise_dropped(&r), 1, "dans la fenêtre → droppé");
    // Fenêtre échue → échantillon traité, valeur fraîche dans le cache.
    std::thread::sleep(NOISE_SAMPLE_WINDOW + Duration::from_millis(15));
    handle_packet(noise_msg("/noise/slow", 2.0), &r.shared, 0, noise_src());
    assert_eq!(
        noise_dropped(&r),
        1,
        "l'échantillon post-fenêtre ne droppe pas"
    );
    let lv = r.shared.last_by_address.lock().unwrap();
    assert_eq!(
        lv.get("/noise/slow"),
        Some(&vec![2.0]),
        "l'échantillon doit rafraîchir la valeur lue par les nodes OSCInput"
    );
}

#[test]
fn noise_lane_never_throttles_matched_traffic() {
    let r = recv();
    r.add_mapping(channel_mapping(
        "/fader/1",
        SpatialChannel::Gain,
        ObjectRef::Index(0),
    ))
    .unwrap();
    // Un flux MATCHÉ à pleine cadence — chaque message compte (aspects
    // delta/velocity) : rien ne doit être droppé, tout doit matcher.
    for i in 0..50 {
        handle_packet(noise_msg("/fader/1", i as f32), &r.shared, 0, noise_src());
    }
    assert_eq!(noise_dropped(&r), 0);
    assert_eq!(
        r.shared.stats.messages_matched.load(Ordering::Relaxed),
        50,
        "un flux matché ne passe jamais par la noise lane"
    );
    // Et aucun verdict bruit ne doit exister pour cette adresse.
    assert!(r
        .shared
        .noise_filter
        .lock()
        .unwrap()
        .get("/fader/1")
        .is_none());
}

#[test]
fn noise_verdict_invalidated_on_mapping_add() {
    let r = recv();
    for _ in 0..10 {
        handle_packet(noise_msg("/future/fader", 1.0), &r.shared, 0, noise_src());
    }
    assert!(noise_dropped(&r) > 0, "verdict bruit posé");
    // L'opérateur branche un mapping sur cette adresse — elle devient signal.
    r.add_mapping(channel_mapping(
        "/future/fader",
        SpatialChannel::Gain,
        ObjectRef::Index(0),
    ))
    .unwrap();
    let before = noise_dropped(&r);
    for i in 0..10 {
        handle_packet(
            noise_msg("/future/fader", i as f32),
            &r.shared,
            0,
            noise_src(),
        );
    }
    assert_eq!(
        noise_dropped(&r),
        before,
        "plus aucun drop après le mapping"
    );
    assert_eq!(
        r.shared.stats.messages_matched.load(Ordering::Relaxed),
        10,
        "tous les messages post-mapping sont traités à pleine cadence"
    );
}

#[test]
fn noise_stats_expose_top_offenders() {
    let r = recv();
    for _ in 0..30 {
        handle_packet(noise_msg("/spam/a", 1.0), &r.shared, 0, noise_src());
    }
    for _ in 0..10 {
        handle_packet(noise_msg("/spam/b", 1.0), &r.shared, 0, noise_src());
    }
    let snap = r.stats();
    assert!(snap.noise_dropped > 0);
    assert_eq!(
        snap.top_noise.first().map(|n| n.address.as_str()),
        Some("/spam/a"),
        "le plus gros flux parasite doit être visible en tête des stats"
    );
    assert!(snap.top_noise.iter().any(|n| n.address == "/spam/b"));
}

#[test]
fn noise_filter_memory_stays_bounded() {
    let r = recv();
    // Plus d'adresses distinctes que la capacité — le reset amorti borne
    // la mémoire quelle que soit la diversité du garbage reçu.
    for i in 0..(MAX_NOISE_KEYS + 100) {
        handle_packet(
            noise_msg(&format!("/garbage/{i}"), 1.0),
            &r.shared,
            0,
            noise_src(),
        );
    }
    let len = r.shared.noise_filter.lock().unwrap().len();
    assert!(
        len <= MAX_NOISE_KEYS,
        "le cache de verdicts reste borné ({len} <= {MAX_NOISE_KEYS})"
    );
}

#[test]
fn show_control_never_enters_noise_lane() {
    let r = recv();
    for _ in 0..30 {
        handle_packet(
            noise_msg("/stagespace/panic", 0.0),
            &r.shared,
            0,
            noise_src(),
        );
    }
    assert_eq!(
        noise_dropped(&r),
        0,
        "une commande de contrôle n'est jamais throttlée, même en rafale"
    );
    assert!(r
        .shared
        .noise_filter
        .lock()
        .unwrap()
        .get("/stagespace/panic")
        .is_none());
}

/// Le test d'acceptation du mécanisme : sous un flood massif de streams
/// inconsistents (plusieurs adresses, cadence maximale), le canal de
/// contrôle reste intégralement fonctionnel — chaque commande envoyée
/// arrive au sink — et la quasi-totalité du bruit est droppée pour
/// un coût marginal.
#[test]
fn flood_never_drowns_show_control() {
    let mut r = OscReceiver::new(0);
    let (tx, rx) = std::sync::mpsc::channel();
    r.set_show_sink(move |cmd, _addr| {
        let _ = tx.send(cmd);
    });
    // Des mappings configurés — le cas réel où le bruit paierait le plein
    // tarif sans la noise lane (scan + transform + routage par message).
    for i in 0..20 {
        r.add_handler_mapping(format!("/valid/fader{i}"), format!("f{i}"))
            .unwrap();
    }
    r.start().unwrap();
    let port = r.port;

    // Deux threads de flood : streams inconsistents multi-adresses en rafale
    // continue — le profil exact du spatializer qui a noyé le port 8001.
    let stop = Arc::new(AtomicBool::new(false));
    let mut flooders = Vec::new();
    for t in 0..2 {
        let stop = stop.clone();
        flooders.push(std::thread::spawn(move || {
            let sock = UdpSocket::bind("127.0.0.1:0").unwrap();
            let mut n = 0u32;
            while !stop.load(Ordering::Relaxed) {
                for track in 1..=12 {
                    let pkt = OscPacket::Message(OscMessage {
                        addr: format!("/track/{track}/position"),
                        args: vec![
                            OscType::Float((n % 100) as f32 * 0.01),
                            OscType::Float(0.0),
                            OscType::Float(0.0),
                        ],
                    });
                    let bytes = encode(&pkt).unwrap();
                    let _ = sock.send_to(&bytes, ("127.0.0.1", port));
                    n += 1;
                }
                // Physique de production : un vrai flood arrive du RÉSEAU et
                // ne coûte aucun CPU local au récepteur. Sans ce yield les
                // threads de flood tournent à 100% CPU et privent le reader
                // de scheduling — un artifact de test que la production ne
                // connaît pas, et qui rendait ce test flaky (CI v1.3.0 :
                // 14/15 panics reçus). Le flood reste massif (des milliers
                // de paquets), il partage juste le CPU comme le ferait
                // n'importe quel processus bien élevé.
                std::thread::yield_now();
            }
            n
        }));
        let _ = t;
    }

    // Pendant le flood : rafale de commandes de contrôle espacées.
    let n_commands = 15;
    for _ in 0..n_commands {
        send_udp("/stagespace/panic", vec![], port);
        std::thread::sleep(Duration::from_millis(15));
    }
    std::thread::sleep(Duration::from_millis(150));
    stop.store(true, Ordering::Relaxed);
    let sent: u64 = flooders.into_iter().map(|h| h.join().unwrap() as u64).sum();

    // TOUTES les commandes sont arrivées — le canal de contrôle n'a
    // ni perdu ni noyé sous le bruit.
    let mut received = 0;
    while let Ok(ShowCommand::Panic) = rx.try_recv() {
        received += 1;
    }
    assert_eq!(
        received, n_commands,
        "chaque panic envoyé sous le flood doit arriver au sink"
    );

    // Le flood a été massivement throttlé — preuve que le coût du bruit
    // est resté marginal (sinon le reader serait à la traîne et les
    // commandes se perdraient dans le buffer kernel).
    let noise = noise_dropped(&r);
    assert!(
        sent > 1000,
        "le flood doit être massif pour que le test soit significatif (sent={sent})"
    );
    assert!(
        noise as f64 > sent as f64 * 0.9,
        "au moins 90% du bruit non-matché devrait être droppé (noise={noise} sent={sent})"
    );
    let snap = r.stats();
    assert!(
        !snap.top_noise.is_empty(),
        "les streams tenus à l'écart sont visibles dans les stats"
    );
    r.stop();
}
