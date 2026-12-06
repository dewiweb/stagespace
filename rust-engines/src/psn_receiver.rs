//! Réception PSN/RTTrP (PosiStageNet) — tracking industrie.
//!
//! Écoute multicast (défaut spec 236.10.10.10:56565), parse les paquets DATA v2,
//! extrait les positions par tracker_id et les injecte en positions
//! manuelles (`set_manual_position`) — le flux suivi est lissé par la
//! couche cinématique du merge. Utilisé par BlackTrax, Zactrack,
//! Follow-Me, StagePrecision.
//!
//! Format PSN v2 (little-endian — spec posistage.net 2.03, vérifiée
//! contre le déssecteur Wireshark officiel vyv/psn-dissector) :
//!   le paquet ENTIER est un chunk racine { id u16, data_field u16,
//!   payload } — data_field packé : bits 0-14 = longueur, bit 15 =
//!   has_subchunks. PAS de header fixe 12 octets.
//!   root 0x6755 DATA (positions live) / 0x6756 INFO (noms — ignoré ici)
//!   DATA ├─ chunk 0x0000 PACKET_HEADER { timestamp u64 µs, ver_hi u8,
//!   │        ver_lo u8, frame_id u8, frame_packet_count u8 }
//!   │     └─ chunk 0x0001 TRACKER_LIST └─ chunk <tracker_id>
//!   │          └─ champs { 0x0000 pos(3×f32 m) · 0x0001 speed ·
//!   │             0x0002 ori(rad) · 0x0003 status(f32 0-1) ·
//!   │             0x0004 accel · 0x0005 trgtpos · 0x0006 timestamp u64 }
//!   Frames fragmentées (frame_packet_count > 1) : chaque datagramme
//!   reste un arbre complet porteur d'une tranche de trackers — les
//!   positions étant absolues par tracker, parser chaque paquet
//!   indépendamment est correct (skew intra-frame négligeable, pas de
//!   réassemblage nécessaire).

use std::collections::HashMap;
use std::net::{Ipv4Addr, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::thread::JoinHandle;
use std::time::Instant;

/// Signatures v2 — 0x6755 = DATA (positions live), 0x6756 = INFO
/// (noms de trackers, ignoré — pas de positions). V1 (0x6754/0x503c)
/// est un format différent, non supporté : BlackTrax/zactrack émettent v2.
const SIG_DATA: u16 = 0x6755;

const CHUNK_TRACKER_LIST: u16 = 0x0001;
const CHUNK_POS: u16 = 0x0000;

/// Lit un chunk PSN à `pos` — retourne (id, payload_start, payload_len,
/// has_subchunks, next_pos) ou None si tronqué. Jamais de panic : un
/// paquet malformé est simplement ignoré, le flux live continue.
fn read_chunk(data: &[u8], pos: usize) -> Option<(u16, usize, usize, bool, usize)> {
    if pos + 4 > data.len() {
        return None;
    }
    let id = u16::from_le_bytes([data[pos], data[pos + 1]]);
    let field = u16::from_le_bytes([data[pos + 2], data[pos + 3]]);
    let len = (field & 0x7FFF) as usize;
    let has_subchunks = field & 0x8000 != 0;
    let start = pos + 4;
    if start + len > data.len() {
        return None;
    }
    Some((id, start, len, has_subchunks, start + len))
}

/// Parse un datagramme PSN v2 DATA → positions (tracker_id → [x, y, z]).
/// Vide pour tout le reste : INFO, v1, malformé, tronqué — le récepteur
/// ne doit jamais paniquer sur du trafic réseau hostile ou corrompu.
pub fn parse_psn_packet(data: &[u8]) -> Vec<(u32, [f64; 3])> {
    let mut out = Vec::new();
    // Le paquet entier est le chunk racine.
    let Some((id, rstart, rlen, _, _)) = read_chunk(data, 0) else {
        return out;
    };
    if id != SIG_DATA {
        return out;
    }
    let rend = rstart + rlen;
    // Chunks racine : cherche TRACKER_LIST (0x0001), ignore PACKET_HEADER
    // (frame/timestamp — pas de positions) et tout inconnu.
    let mut pos = rstart;
    while pos < rend {
        let Some((cid, cstart, clen, _, cnext)) = read_chunk(data, pos) else {
            break;
        };
        if cnext > rend {
            break; // chunk enfant déborde son parent — corruption
        }
        if cid == CHUNK_TRACKER_LIST {
            parse_tracker_list(&data[cstart..cstart + clen], &mut out);
        }
        pos = cnext;
    }
    out
}

fn parse_tracker_list(list: &[u8], out: &mut Vec<(u32, [f64; 3])>) {
    let mut pos = 0usize;
    while pos < list.len() {
        let Some((tid, tstart, tlen, _, tnext)) = read_chunk(list, pos) else {
            break;
        };
        let tend = tstart + tlen;
        if tend > list.len() {
            break;
        }
        // Champs du tracker — seule la position (0x0000) nous intéresse ;
        // speed/ori/status/accel/trgtpos/timestamp sont skippés proprement.
        let mut sp = tstart;
        while sp < tend {
            let Some((fid, fstart, flen, _, fnext)) = read_chunk(list, sp) else {
                break;
            };
            if fnext > tend {
                break;
            }
            if fid == CHUNK_POS && flen >= 12 {
                let pl = &list[fstart..fstart + flen];
                let x = f32::from_le_bytes([pl[0], pl[1], pl[2], pl[3]]);
                let y = f32::from_le_bytes([pl[4], pl[5], pl[6], pl[7]]);
                let z = f32::from_le_bytes([pl[8], pl[9], pl[10], pl[11]]);
                if x.is_finite() && y.is_finite() && z.is_finite() {
                    out.push((tid as u32, [x as f64, y as f64, z as f64]));
                }
            }
            sp = fnext;
        }
        pos = tnext;
    }
}

/// Récepteur PSN — thread d'écoute multicast + injection en positions
/// manuelles via un callback. Health exposé (`last_packet_age_ms`) pour
/// le bandeau de santé des flux.
pub struct PsnReceiver {
    running: Arc<AtomicBool>,
    thread: Mutex<Option<JoinHandle<()>>>,
    /// Timestamp (millis depuis epoch Instant approximé) du dernier
    /// paquet reçu — santé du flux.
    last_packet_ms: Arc<AtomicU64>,
    epoch: Instant,
    /// Map tracker_id → object_index.
    tracker_map: Arc<RwLock<HashMap<u32, usize>>>,
    /// Dernière trame vue par tracker (ms depuis epoch interne) —
    /// fraîcheur par objet de la confidence view : un tracker mappé dont
    /// la trame se fige doit être visible, pas seulement le flux global.
    tracker_last_seen: Arc<RwLock<HashMap<u32, u64>>>,
    /// Permutation+signe des axes PSN→stage : ((i,j,k),(sx,sy,sz)) —
    /// pos_stage = (pos[i]*sx, pos[j]*sy, pos[k]*sz). Défaut identité.
    axis_map: Arc<RwLock<([usize; 3], [f64; 3])>>,
}

impl Default for PsnReceiver {
    fn default() -> Self {
        Self::new()
    }
}

impl PsnReceiver {
    pub fn new() -> Self {
        Self {
            running: Arc::new(AtomicBool::new(false)),
            thread: Mutex::new(None),
            // u64::MAX = "jamais reçu" — 0 est une valeur légitime
            // (paquet reçu dans la première ms) : la sentinelle ne doit
            // jamais pouvoir être un timestamp réel.
            last_packet_ms: Arc::new(AtomicU64::new(u64::MAX)),
            epoch: Instant::now(),
            tracker_map: Arc::new(RwLock::new(HashMap::new())),
            tracker_last_seen: Arc::new(RwLock::new(HashMap::new())),
            axis_map: Arc::new(RwLock::new(([0, 1, 2], [1.0, 1.0, 1.0]))),
        }
    }

    /// Configure le mapping d'axes — `order` = indices PSN vers stage,
    /// `signs` = ±1 par axe. Ex: PSN y-up → stage z-up :
    /// `set_axes([0, 2, 1], [1.0, 1.0, 1.0])`.
    pub fn set_axes(&self, order: [usize; 3], signs: [f64; 3]) {
        if order.iter().all(|&i| i < 3) {
            *self.axis_map.write().unwrap_or_else(|e| e.into_inner()) = (order, signs);
        }
    }

    /// Démarre l'écoute multicast sur `group:port`. `on_position` reçoit
    /// (object_index, [x,y,z]) après mapping tracker→objet.
    pub fn start(
        &self,
        group: &str,
        port: u16,
        on_position: impl Fn(usize, [f64; 3]) + Send + 'static,
    ) -> Result<(), String> {
        if self.running.load(Ordering::SeqCst) {
            self.stop();
        }
        let socket = UdpSocket::bind(format!("0.0.0.0:{port}"))
            .map_err(|e| format!("PSN bind failed: {e}"))?;
        let group_addr: Ipv4Addr = group
            .parse()
            .map_err(|e| format!("PSN group invalid: {e}"))?;
        if group_addr.is_multicast() {
            socket
                .join_multicast_v4(&group_addr, &Ipv4Addr::UNSPECIFIED)
                .map_err(|e| format!("PSN join multicast failed: {e}"))?;
        }
        // Unicast (127.0.0.1, bridge, tests) : pas de join — bind suffit.
        socket
            .set_read_timeout(Some(std::time::Duration::from_millis(500)))
            .map_err(|e| format!("PSN timeout: {e}"))?;

        self.running.store(true, Ordering::SeqCst);
        let running = self.running.clone();
        let last_packet_ms = self.last_packet_ms.clone();
        let epoch = self.epoch;
        let tracker_map = self.tracker_map.clone();
        let tracker_seen = self.tracker_last_seen.clone();
        let axis_map = self.axis_map.clone();
        let handle = std::thread::spawn(move || {
            let mut buf = [0u8; 65535];
            while running.load(Ordering::SeqCst) {
                match socket.recv_from(&mut buf) {
                    Ok((n, _src)) => {
                        last_packet_ms.store(epoch.elapsed().as_millis() as u64, Ordering::SeqCst);
                        let map = tracker_map
                            .read()
                            .unwrap_or_else(|e| e.into_inner())
                            .clone();
                        let (order, signs) = *axis_map.read().unwrap_or_else(|e| e.into_inner());
                        let now_ms = epoch.elapsed().as_millis() as u64;
                        let parsed = parse_psn_packet(&buf[..n]);
                        {
                            let mut seen = tracker_seen.write().unwrap_or_else(|e| e.into_inner());
                            for (tracker_id, _) in &parsed {
                                seen.insert(*tracker_id, now_ms);
                            }
                        }
                        for (tracker_id, pos) in parsed {
                            if let Some(&obj) = map.get(&tracker_id) {
                                on_position(
                                    obj,
                                    [
                                        pos[order[0]] * signs[0],
                                        pos[order[1]] * signs[1],
                                        pos[order[2]] * signs[2],
                                    ],
                                );
                            }
                        }
                    }
                    Err(ref e)
                        if e.kind() == std::io::ErrorKind::WouldBlock
                            || e.kind() == std::io::ErrorKind::TimedOut =>
                    {
                        continue;
                    }
                    Err(_) => break,
                }
            }
        });
        *self.thread.lock().unwrap_or_else(|e| e.into_inner()) = Some(handle);
        Ok(())
    }

    pub fn stop(&self) {
        self.running.store(false, Ordering::SeqCst);
        if let Some(h) = self.thread.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = h.join();
        }
    }

    /// Configure le mapping tracker_id → object_index.
    pub fn set_tracker_map(&self, map: HashMap<u32, usize>) {
        *self.tracker_map.write().unwrap_or_else(|e| e.into_inner()) = map;
    }

    /// Âge en ms du dernier paquet reçu (None = jamais reçu).
    pub fn last_packet_age_ms(&self) -> Option<u64> {
        let last = self.last_packet_ms.load(Ordering::SeqCst);
        if last == u64::MAX {
            return None;
        }
        Some(self.epoch.elapsed().as_millis() as u64 - last)
    }

    /// Âge de la dernière trame d'un tracker (ms) — `None` si jamais vu.
    pub fn tracker_age_ms(&self, tracker_id: u32) -> Option<u64> {
        let seen = self
            .tracker_last_seen
            .read()
            .unwrap_or_else(|e| e.into_inner());
        seen.get(&tracker_id)
            .map(|t| self.epoch.elapsed().as_millis() as u64 - t)
    }

    /// Reverse map objet → tracker — la confidence view résout la
    /// fraîcheur par objet.
    pub fn tracker_of_object(&self, obj: usize) -> Option<u32> {
        self.tracker_map
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .find(|(_, o)| **o == obj)
            .map(|(t, _)| *t)
    }

    pub fn is_running(&self) -> bool {
        self.running.load(Ordering::SeqCst)
    }
}

impl Drop for PsnReceiver {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    type Captured = Arc<Mutex<Vec<(usize, [f64; 3])>>>;
    use super::*;

    /// Émetteur PSN v2 conforme spec (posistage.net 2.03 / déssecteur
    /// officiel) — l'instrument de validation B1.3. Construit le vrai
    /// arbre : root DATA 0x6755 → PACKET_HEADER + TRACKER_LIST → chunks
    /// tracker → champs. Plusieurs trackers possibles, comme un vrai flux.
    fn chunk(id: u16, payload: &[u8], has_subchunks: bool) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(&id.to_le_bytes());
        let field = (payload.len() as u16) | if has_subchunks { 0x8000 } else { 0 };
        out.extend_from_slice(&field.to_le_bytes());
        out.extend_from_slice(payload);
        out
    }

    fn pos_field(pos: [f32; 3]) -> Vec<u8> {
        let mut pl = Vec::new();
        for v in pos {
            pl.extend_from_slice(&v.to_le_bytes());
        }
        chunk(0x0000, &pl, false)
    }

    fn make_packet(tracker_id: u16, pos: [f32; 3]) -> Vec<u8> {
        make_multi_packet(&[(tracker_id, pos)], 0, 1)
    }

    /// Paquet DATA multi-trackers — `frame_id`/`frame_packet_count` pour
    /// simuler les frames fragmentées des gros systèmes.
    fn make_multi_packet(
        trackers: &[(u16, [f32; 3])],
        frame_id: u8,
        frame_packet_count: u8,
    ) -> Vec<u8> {
        // PACKET_HEADER (0x0000) : timestamp u64 µs + ver_hi + ver_lo +
        // frame_id + frame_packet_count.
        let mut hdr = Vec::new();
        hdr.extend_from_slice(&1_700_000_000_000u64.to_le_bytes());
        hdr.push(2);
        hdr.push(3);
        hdr.push(frame_id);
        hdr.push(frame_packet_count);
        let hdr_chunk = chunk(0x0000, &hdr, false);

        // TRACKER_LIST (0x0001) — chaque tracker = chunk id=tracker_id
        // avec subchunks dont la position (0x0000).
        let mut list_payload = Vec::new();
        for (tid, pos) in trackers {
            let mut tracker_payload = pos_field(*pos);
            // Un flux réel envoie plus que la position — speed + status
            // systématiquement présents chez BlackTrax : l'émetteur les
            // inclut pour éprouver le skip des champs inconnus.
            let mut speed = Vec::new();
            for v in [0.1f32, 0.0, -0.2] {
                speed.extend_from_slice(&v.to_le_bytes());
            }
            tracker_payload.extend_from_slice(&chunk(0x0001, &speed, false));
            tracker_payload.extend_from_slice(&chunk(0x0003, &0.95f32.to_le_bytes(), false));
            list_payload.extend_from_slice(&chunk(*tid, &tracker_payload, true));
        }
        let list_chunk = chunk(0x0001, &list_payload, true);

        let mut root_payload = hdr_chunk;
        root_payload.extend_from_slice(&list_chunk);
        chunk(0x6755, &root_payload, true)
    }

    #[test]
    fn parse_rttrpl_tracker_pos() {
        let pkt = make_packet(7, [1.5, -2.0, 3.25]);
        let got = parse_psn_packet(&pkt);
        assert_eq!(got.len(), 1);
        let (tid, p) = got[0];
        assert_eq!(tid, 7);
        assert!((p[0] - 1.5).abs() < 1e-5);
        assert!((p[1] + 2.0).abs() < 1e-5);
        assert!((p[2] - 3.25).abs() < 1e-5);
    }

    #[test]
    fn parse_ignores_non_psn() {
        assert!(parse_psn_packet(b"garbage-packet").is_empty());
        assert!(parse_psn_packet(&[]).is_empty());
        // Mauvaise signature
        let mut pkt = make_packet(1, [0.0; 3]);
        pkt[0] = 0xFF;
        assert!(parse_psn_packet(&pkt).is_empty());
    }

    #[test]
    fn parse_ignores_nan() {
        let pkt = make_packet(3, [f32::NAN, 1.0, 2.0]);
        assert!(parse_psn_packet(&pkt).is_empty());
    }

    // ── B1.3 — batterie de validation spec (émetteur synthétique) ──

    #[test]
    fn spec_multi_tracker_single_packet() {
        // Un vrai flux transporte plusieurs trackers par datagramme.
        let pkt = make_multi_packet(
            &[
                (1, [1.0, 0.0, 0.0]),
                (7, [0.0, 2.0, 0.0]),
                (42, [0.0, 0.0, 3.0]),
            ],
            0,
            1,
        );
        let got = parse_psn_packet(&pkt);
        assert_eq!(got.len(), 3);
        assert_eq!(got[0].0, 1);
        assert_eq!(got[1].0, 7);
        assert_eq!(got[2].0, 42);
        assert!((got[2].1[2] - 3.0).abs() < 1e-5);
    }

    #[test]
    fn spec_fragmented_frame_pieces_parse_independently() {
        // frame_packet_count = 2 : le système fragmente son flux — chaque
        // datagramme reste un arbre complet porteur d'une tranche. Les
        // positions absolues se parsent sans réassemblage.
        let p1 = make_multi_packet(&[(1, [1.0, 0.0, 0.0])], 5, 2);
        let p2 = make_multi_packet(&[(2, [0.0, 1.0, 0.0])], 5, 2);
        assert_eq!(parse_psn_packet(&p1).len(), 1);
        assert_eq!(parse_psn_packet(&p2).len(), 1);
        assert_eq!(parse_psn_packet(&p2)[0].0, 2);
    }

    #[test]
    fn spec_info_packet_yields_no_positions() {
        // 0x6756 INFO — noms de trackers, jamais de positions.
        let mut name_payload = Vec::new();
        name_payload.extend_from_slice(&chunk(0x0000, b"perfume", false));
        let pkt = chunk(0x6756, &name_payload, true);
        assert!(parse_psn_packet(&pkt).is_empty());
    }

    #[test]
    fn spec_truncation_never_panics() {
        // Coupure à CHAQUE octet d'un paquet complet — la corruption
        // réseau ne doit jamais panic ni produire de position partielle.
        let full = make_multi_packet(&[(3, [1.0, 2.0, 3.0])], 0, 1);
        for cut in 0..full.len() {
            let _ = parse_psn_packet(&full[..cut]); // ne pas paniquer
        }
        // Le paquet complet, lui, parse — sanity check du test lui-même.
        assert_eq!(parse_psn_packet(&full).len(), 1);
    }

    #[test]
    fn spec_corrupt_sizes_never_panics() {
        // Champs length hostiles : 0xFFFF partout — le parser doit
        // borner, pas lire hors limites.
        let mut pkt = make_packet(1, [1.0, 2.0, 3.0]);
        for i in (0..pkt.len() - 1).step_by(7) {
            let mut corrupted = pkt.clone();
            corrupted[i] = 0xFF;
            corrupted[i + 1] = 0xFF;
            let _ = parse_psn_packet(&corrupted);
        }
        pkt.clear();
        let _ = parse_psn_packet(&pkt);
    }

    #[test]
    fn spec_tracker_appearing_disappearing_stream() {
        // Trackers apparaissant/disparaissant mid-stream : le parser est
        // sans état — chaque datagramme reflète exactement la tranche
        // présente. Le freeze de l'objet en cas de perte est la
        // sémantique merge (positions manuelles), pas le parser.
        let stream_a = make_multi_packet(&[(1, [1.0, 0.0, 0.0])], 0, 1);
        let stream_b = make_multi_packet(&[(1, [1.0, 0.0, 0.0]), (2, [0.0, 2.0, 0.0])], 1, 1);
        let stream_c = make_multi_packet(&[(2, [0.0, 2.5, 0.0])], 2, 1);
        assert_eq!(parse_psn_packet(&stream_a).len(), 1);
        assert_eq!(parse_psn_packet(&stream_b).len(), 2);
        let gone = parse_psn_packet(&stream_c);
        assert_eq!(gone.len(), 1);
        assert_eq!(gone[0].0, 2, "tracker 1 disparu — seul le 2 reste");
    }

    /// E2E flux continu — plusieurs datagrammes en séquence sur socket
    /// réel, y compris un paquet corrompu au milieu : le récepteur ne
    /// meurt pas, le flux suivant passe.
    #[test]
    fn e2e_stream_survives_corrupt_packet() {
        let receiver = PsnReceiver::new();
        receiver.set_tracker_map(std::iter::once((2u32, 9usize)).collect());
        let got: Captured = Arc::new(Mutex::new(Vec::new()));
        let got_c = got.clone();
        receiver
            .start("127.0.0.1", 56579, move |obj, pos| {
                got_c
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .push((obj, pos));
            })
            .expect("start");
        let sender = UdpSocket::bind("127.0.0.1:0").unwrap();
        let dst = "127.0.0.1:56579";
        sender
            .send_to(&make_packet(2, [1.0, 0.0, 0.0]), dst)
            .unwrap();
        sender.send_to(&[0xFF, 0xFF, 0x00], dst).unwrap(); // corruption
        sender
            .send_to(&make_packet(2, [4.0, 5.0, 6.0]), dst)
            .unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(1200);
        loop {
            if got.lock().unwrap_or_else(|e| e.into_inner()).len() >= 2 {
                break;
            }
            if std::time::Instant::now() > deadline {
                panic!("stream did not survive corrupt packet");
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let positions = got.lock().unwrap_or_else(|e| e.into_inner());
        let last = positions[positions.len() - 1];
        assert_eq!(last.0, 9);
        assert!(
            (last.1[0] - 4.0).abs() < 1e-5,
            "le flux continue après corruption"
        );
        receiver.stop();
    }

    /// E2E réel : socket UDP loopback → parse → map tracker→objet →
    /// callback + health. Prouve la chaîne complète, pas seulement le
    /// parser.
    #[test]
    fn e2e_udp_to_position() {
        let receiver = PsnReceiver::new();
        receiver.set_tracker_map(std::iter::once((7u32, 42usize)).collect());
        let got: Captured = Arc::new(Mutex::new(Vec::new()));
        let got_c = got.clone();
        receiver
            .start("127.0.0.1", 56577, move |obj, pos| {
                got_c
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .push((obj, pos));
            })
            .expect("start unicast");
        let sender = UdpSocket::bind("127.0.0.1:0").unwrap();
        sender
            .send_to(&make_packet(7, [3.5, -1.0, 2.0]), "127.0.0.1:56577")
            .unwrap();
        // Le recv timeout est 500ms — on attend jusqu'à 800ms.
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(800);
        loop {
            if !got.lock().unwrap_or_else(|e| e.into_inner()).is_empty() {
                break;
            }
            if std::time::Instant::now() > deadline {
                panic!("no PSN position received on loopback within 800ms");
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let (obj, pos) = got.lock().unwrap_or_else(|e| e.into_inner())[0];
        assert_eq!(obj, 42);
        assert!((pos[0] - 3.5).abs() < 1e-5);
        assert!((pos[1] + 1.0).abs() < 1e-5);
        assert!((pos[2] - 2.0).abs() < 1e-5);
        assert!(receiver.last_packet_age_ms().is_some());
        receiver.stop();
        assert!(!receiver.is_running());
    }

    /// Mapping d'axes — un tracker y-up est permuté vers stage z-up
    /// (convention Zactrack y-up → stagespace z-up : order [0,2,1]).
    #[test]
    fn e2e_axis_map_permutation() {
        let receiver = PsnReceiver::new();
        receiver.set_tracker_map(std::iter::once((1u32, 5usize)).collect());
        receiver.set_axes([0, 2, 1], [1.0, -1.0, 1.0]); // y↔z, z négatif
        let got: Captured = Arc::new(Mutex::new(Vec::new()));
        let got_c = got.clone();
        receiver
            .start("127.0.0.1", 56578, move |obj, pos| {
                got_c
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .push((obj, pos));
            })
            .expect("start");
        let sender = UdpSocket::bind("127.0.0.1:0").unwrap();
        sender
            .send_to(&make_packet(1, [1.0, 2.0, 3.0]), "127.0.0.1:56578")
            .unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(800);
        loop {
            if !got.lock().unwrap_or_else(|e| e.into_inner()).is_empty() {
                break;
            }
            if std::time::Instant::now() > deadline {
                panic!("no PSN position received");
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let (_, pos) = got.lock().unwrap_or_else(|e| e.into_inner())[0];
        // (x,y,z) psn=(1,2,3) → stage (x=pos[0]*1, y=pos[2]*-1, z=pos[1]*1) = (1,-3,2)
        assert!((pos[0] - 1.0).abs() < 1e-5);
        assert!((pos[1] + 3.0).abs() < 1e-5);
        assert!((pos[2] - 2.0).abs() < 1e-5);
        receiver.stop();
    }
}
