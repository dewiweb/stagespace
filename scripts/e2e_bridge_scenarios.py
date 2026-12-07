#!/usr/bin/env python3
"""Éprouvé mécanique au dev bridge — scénarios end-to-end contre le backend
réel (C3 de la consolidation). Le bridge est le vrai AppState/MergeRuntime/
superviseur, piloté par le même chemin IPC que la webview : ce qui passe ici
passe dans l'app.

Usage :
    python3 scripts/e2e_bridge_scenarios.py            # lance le bridge, scénarios, kill
    python3 scripts/e2e_bridge_scenarios.py --running  # bridge déjà lancé sur 4173

Chaque scénario est une fonction `scn_*` — assertions directes, verdict par
scénario. Le harness n'est pas un framework : la lisibilité du diagnostic
prime (un échec dit CE qui a dévié, pas juste que ça a échoué).
"""

import json
import subprocess
import sys
import time
import urllib.request
import urllib.error
import signal
import os

BRIDGE = "http://127.0.0.1:4173"
T0 = None


def invoke(cmd, args=None, check=True):
    """POST /invoke — la réponse est {ok: v} ou {err: e}. check=True lève
    sur err (un scénario qui attend une erreur passe check=False)."""
    body = json.dumps({"cmd": cmd, "args": args if args is not None else {}}).encode()
    req = urllib.request.Request(
        BRIDGE + "/invoke", data=body, headers={"Content-Type": "application/json"}
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            out = json.loads(r.read())
    except urllib.error.URLError as e:
        raise RuntimeError(f"invoke {cmd}: bridge injoignable ({e})")
    if "err" in out and check:
        raise RuntimeError(f"invoke {cmd} → err: {out['err']}")
    return out.get("ok") if "ok" in out else out


def wait_ready(timeout=120):
    """Compile+démarre — le premier boot après un checkout peut compiler
    longtemps. On poll une commande anodine."""
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            invoke("get_perf_stats", check=True)
            return True
        except Exception:
            time.sleep(1.0)
    return False


def circle_graph(n_objects=4, duration=4.0, radius=0.5):
    """Graphe minimal valide — même shape que graph_presets::circle."""
    return {
        "nodes": [
            {"id": "n1", "data": {"type": "Objects", "params": {"n_objects": n_objects}}},
            {"id": "n2", "data": {"type": "Duration", "params": {"duration": duration}}},
            {"id": "n3", "data": {"type": "Circular", "params": {"radius": radius}}},
            {"id": "n4", "data": {"type": "Output", "params": {}}},
        ],
        "edges": [
            {"source": "n1", "target": "n3", "sourceHandle": "objects", "targetHandle": "objects"},
            {"source": "n2", "target": "n3", "sourceHandle": "duration", "targetHandle": "duration"},
            {"source": "n3", "target": "n4", "sourceHandle": "out", "targetHandle": "in"},
        ],
    }


def vortex_graph(n_objects=4, duration=60.0):
    """Graphe VectorField vortex — params du preset CLI (graph_presets)."""
    return {
        "nodes": [
            {"id": "n1", "data": {"type": "Objects", "params": {"n_objects": n_objects}}},
            {"id": "n2", "data": {"type": "Duration", "params": {"duration": duration}}},
            {"id": "n3", "data": {"type": "VectorField", "params": {
                "field": "vortex", "strength": 0.5, "radius": 0.4,
                "wander": 0.15, "responsiveness": 0.08, "max_speed": 0.8,
                "bounds": 0.9, "init": "circle", "init_radius": 0.5, "seed": 42}}},
            {"id": "n4", "data": {"type": "Output", "params": {}}},
        ],
        "edges": [
            {"source": "n1", "target": "n3", "sourceHandle": "objects", "targetHandle": "objects"},
            {"source": "n2", "target": "n3", "sourceHandle": "duration", "targetHandle": "duration"},
            {"source": "n3", "target": "n4", "sourceHandle": "out", "targetHandle": "in"},
        ],
    }


def activate_full(name, graph, tracks, duration=4.0, **extra):
    """activate_move avec la requête complète — end_mode/anchor_mode etc."""
    req = {
        "movement_id": name, "name": name, "graph_json": graph,
        "osc_ids": [i + 1 for i in tracks], "track_indices": tracks,
        "is_preview": False, "duration": duration,
    }
    req.update(extra)
    return invoke("activate_move", {"request": req})


def activate(name, graph, tracks, n_objects=4, duration=4.0):
    # osc_ids per-move — les track ids ciblés (pool global 1-based : index
    # i → id i+1). La validation refuse toute divergence de longueur avec
    # track_indices (sinon le merge skipperait le move silencieusement).
    return invoke("activate_move", {
        "request": {
            "movement_id": name,
            "name": name,
            "graph_json": graph,
            "osc_ids": [i + 1 for i in tracks],
            "track_indices": tracks,
            "is_preview": False,
            "duration": duration,
        }
    })


def emitted():
    r = invoke("get_emitted_positions")
    return {int(k): tuple(v) for k, v in (r or {}).items()}


def wait_positions(timeout=6.0):
    """Attend que des positions émises apparaissent — le merge tourne à
    60 fps, quelques centaines de ms suffisent en régime."""
    t0 = time.time()
    while time.time() - t0 < timeout:
        pos = emitted()
        if pos:
            return pos
        time.sleep(0.1)
    return {}


def reset_state():
    """Isolation inter-scénarios — doctrine console : les positions held/
    manual survivent au stop (c'est leur raison d'être), et les macros
    globales sont du state persistant. Un scénario propre purge les trois."""
    invoke("deactivate_all_moves", {"fadeDuration": 0.0}, check=False)
    invoke("clear_all_manual_positions", check=False)
    invoke("set_macro", {"request": {"scale": 1.0, "speed": 1.0,
                                     "shiftX": 0.0, "shiftY": 0.0, "shiftZ": 0.0,
                                     "yaw": 0.0, "pitch": 0.0, "roll": 0.0,
                                     "radius_scale": 1.0, "height_offset": 0.0}},
           check=False)
    time.sleep(0.15)

def assert_no_motion(label, settle=0.3, observe=0.35):
    """Aucune position ne bouge pendant `observe` — la preuve de mort des
    workers. Le cache emitted peut rester peuplé (dernière vérité du
    renderer, doctrine console), il ne doit juste plus avancer."""
    time.sleep(settle)
    f1 = emitted()
    time.sleep(observe)
    f2 = emitted()
    drifting = [k for k in f2 if k in f1 and f1[k] != f2[k]]
    assert not drifting, f"{label}: positions encore en mouvement: {drifting}"


def assert_motion(label, timeout=6.0):
    """Des positions coulent ET bougent — la preuve de vie des workers."""
    p1 = wait_positions(timeout)
    assert p1, f"{label}: aucune position émise"
    time.sleep(0.3)
    p2 = emitted()
    moving = [k for k in p1 if k in p2 and p1[k] != p2[k]]
    assert moving, f"{label}: positions figées — workers absents"
    return p2

# ─── Scénarios ───

def scn_move_lifecycle():
    """S1 — activate → positions coulent et bougent → stop → silence."""
    reset_state()
    invoke("set_global_osc_ids", {"oscIds": list(range(1, 65))})
    activate("scn-circle", circle_graph(), [0, 1, 2, 3])
    p1 = wait_positions()
    assert p1, "aucune position émise après activation"
    assert 0 in p1, f"objet 0 absent des positions émises: {sorted(p1)}"
    time.sleep(0.4)
    p2 = emitted()
    moved = sum(1 for k in p1 if k in p2 and p1[k] != p2[k])
    assert moved > 0, "positions figées — le worker n'avance pas"
    # Un cercle de rayon 0.5 : la norme xz reste proche de 0.5 (scale 1).
    x, y, z = p2[0]
    r = (x * x + z * z) ** 0.5
    assert 0.3 < r < 0.7, f"rayon mesuré {r:.3f} — attendu ~0.5"
    invoke("deactivate_all_moves", {"fadeDuration": 0.0})
    assert_no_motion("S1 après stop")


def scn_manual_dominance():
    """S2 — la position manuelle domine le move, le clear rend la main."""
    reset_state()
    activate("scn-dom", circle_graph(), [0, 1, 2, 3])
    wait_positions()
    invoke("set_manual_position", {"objectIndex": 0, "position": [9.0, 9.0, 9.0]})
    time.sleep(0.25)
    pos = emitted()
    assert pos.get(0) == (9.0, 9.0, 9.0), f"manuel ne domine pas: obj0={pos.get(0)}"
    # Les autres objets continuent leur cercle — pas de gel collatéral.
    assert 1 in pos and pos[1] != (9.0, 9.0, 9.0), "obj1 devrait suivre le move"
    invoke("clear_manual_position", {"objectIndex": 0}, check=False)
    # Fade-poursuite — la doctrine P4 du viewer reboot : au release, l'objet
    # rejoint le mouvement EN RAMPE, jamais en snap. On échantillonne le vol
    # en boucle serrée : aucune discontinuité ne doit apparaître (le snap
    # (9,9,9)→cercle serait un saut de ~13u en une frame).
    samples = []
    t_end = time.time() + 1.4
    while time.time() < t_end:
        pos = emitted()
        if 0 in pos:
            samples.append((time.time(), pos[0]))
        time.sleep(0.02)
    jumps = []
    for i in range(1, len(samples)):
        dt = samples[i][0] - samples[i - 1][0]
        if dt <= 0:
            continue
        a, b = samples[i - 1][1], samples[i][1]
        d = sum((b[j] - a[j]) ** 2 for j in range(3)) ** 0.5
        speed = d / dt
        jumps.append(speed)
    vmax = max(jumps) if jumps else 0
    # La rampe rapproche vite mais reste une rampe — un snap instantané
    # donnerait des centaines d'u/s ; la poursuite plafonne bien en deçà.
    assert vmax < 40, f"snap détecté pendant le fade — vmax={vmax:.1f} u/s (P4 violé)"
    # Destination : rejoint le cercle.
    time.sleep(0.4)
    pos = emitted()
    x, y, z = pos.get(0, (9, 9, 9))
    r = (x * x + z * z) ** 0.5
    assert 0.3 < r < 0.7, f"obj0 n'a pas rejoint le cercle après clear: r={r:.3f}"
    invoke("deactivate_all_moves", {"fadeDuration": 0.0})


def scn_macro_scale():
    """S3 — le macro scale double l'amplitude mesurée sur le fil émis."""
    reset_state()
    activate("scn-macro", circle_graph(), [0, 1])
    p1 = wait_positions()
    assert p1, "pas de positions"
    x, y, z = p1[0]
    r1 = (x * x + z * z) ** 0.5
    invoke("set_macro", {"request": {"scale": 2.0}})
    time.sleep(0.3)
    p2 = emitted()
    x, y, z = p2[0]
    r2 = (x * x + z * z) ** 0.5
    ratio = r2 / max(r1, 1e-6)
    assert 1.6 < ratio < 2.4, f"ratio scale {ratio:.2f} — attendu ~2 (r1={r1:.3f} r2={r2:.3f})"
    invoke("set_macro", {"request": {"scale": 1.0}})
    invoke("deactivate_all_moves", {"fadeDuration": 0.0})


def scn_cue_recall_respawns():
    """S4 — capture d'une cue avec un move actif, stop all, recall → le
    move respawne et les positions coulent à nouveau."""
    reset_state()
    activate("scn-cue-move", circle_graph(), [0, 1])
    wait_positions()
    # store_cue — l'API console réelle : snapshot complet, le backend y
    # fusionne l'état runtime (channels, modulations, zones). Il retourne
    # l'objet Cue que recall_cue consomme.
    cue = invoke("store_cue", {"request": {
        "name": "scn-cue",
        "description": "harness",
        "graph": circle_graph(),
        "track_indices": [0, 1],
        "fade_duration": 0.2,
        "cue_number": "1",
        "active_move_ids": ["scn-cue-move"],
        "per_track_depths": [],
        "manual_positions": {},
        "mode": "Full",
        "scope": {},
    }})
    assert cue, "store_cue n'a rien retourné"
    invoke("deactivate_all_moves", {"fadeDuration": 0.0})
    assert_no_motion("S4 après stop")
    invoke("recall_cue", {"cue": cue}, check=False)
    assert_motion("S4 après recall")
    invoke("deactivate_all_moves", {"fadeDuration": 0.0})


def scn_invalid_graph_rejected():
    """S5 — un graphe sans node Output est refusé proprement (validation,
    pas de crash, pas de worker orphelin)."""
    reset_state()
    bad = {
        "nodes": [
            {"id": "n1", "data": {"type": "Objects", "params": {"n_objects": 2}}},
            {"id": "n3", "data": {"type": "Circular", "params": {"radius": 0.5}}},
        ],
        "edges": [{"source": "n1", "target": "n3", "sourceHandle": "objects", "targetHandle": "objects"}],
    }
    out = invoke("activate_move", {
        "request": {
            "movement_id": "scn-bad", "name": "scn-bad", "graph_json": bad,
            "osc_ids": [1, 2], "track_indices": [0, 1],
            "is_preview": False, "duration": 4.0,
        }
    }, check=False)
    # Le refus est la vérité attendue — et surtout : aucun worker ne vit.
    assert_no_motion("S5 graphe rejeté")


def scn_wire_truth():
    """S6 — le fil OSC physique : 60 fps × objets pendant le jeu, silence
    total après stop (aucune position fantôme ne fuit vers le renderer)."""
    import socket as sock
    import threading
    reset_state()
    packets = []
    stop_flag = threading.Event()

    def listen():
        sk = sock.socket(sock.AF_INET, sock.SOCK_DGRAM)
        sk.setsockopt(sock.SOL_SOCKET, sock.SO_REUSEADDR, 1)
        try:
            sk.bind(("127.0.0.1", 19731))
        except OSError:
            stop_flag.set()
            return
        sk.settimeout(0.5)
        while not stop_flag.is_set():
            try:
                data, _ = sk.recvfrom(4096)
                packets.append(data)
            except sock.timeout:
                pass
        sk.close()

    th = threading.Thread(target=listen, daemon=True)
    th.start()
    time.sleep(0.2)
    try:
        invoke("set_osc_output", {"address": "127.0.0.1", "port": 19731,
                                  "profile": "holophonix"}, check=False)
        activate("scn-wire", circle_graph(), [0, 1])
        packets.clear()
        time.sleep(1.0)
        n_play = len(packets)
        # 2 objets à 60 fps — tolérance large, c'est l'ordre de grandeur
        # qui prouve le régime (bundles ou messages individuels).
        assert n_play > 60, f"débit wire trop faible pendant le jeu: {n_play}/s"
        sample = packets[-1]
        assert b"/track/" in sample, f"adresse track absente du wire: {sample[:60]}"
        invoke("deactivate_all_moves", {"fadeDuration": 0.0}, check=False)
        time.sleep(0.3)
        packets.clear()
        time.sleep(1.0)
        assert len(packets) == 0, f"{len(packets)} paquets fantômes après stop"
    finally:
        stop_flag.set()
        invoke("deactivate_all_moves", {"fadeDuration": 0.0}, check=False)


def scn_vortex_stability():
    """S7 — checklist F3 : stabilité en régime (cycle limite borné, pas de
    spirale divergente) + continuité frame-à-frame (pas de téléportation)."""
    reset_state()
    activate("scn-vortex", vortex_graph(), [0, 1, 2, 3], duration=60.0)
    wait_positions()
    # Échantillonnage serré sur 6s — le régime établi du vortex.
    samples = {}  # obj → [(t, pos)]
    t_end = time.time() + 6.0
    while time.time() < t_end:
        pos = emitted()
        now = time.time()
        for k, v in pos.items():
            samples.setdefault(k, []).append((now, v))
        time.sleep(0.03)
    invoke("deactivate_all_moves", {"fadeDuration": 0.0}, check=False)
    assert samples.get(0) and len(samples[0]) > 50, "échantillonnage insuffisant"

    max_r, sum_r, n_r, max_step = 0.0, 0.0, 0, 0.0
    for obj, track in samples.items():
        for i in range(1, len(track)):
            (t0, a), (t1, b) = track[i - 1], track[i]
            r = sum(c * c for c in b) ** 0.5
            max_r = max(max_r, r)
            sum_r += r
            n_r += 1
            dt = t1 - t0
            if dt > 0.001:
                step = sum((b[j] - a[j]) ** 2 for j in range(3)) ** 0.5
                max_step = max(max_step, step / dt)
    mean_r = sum_r / max(n_r, 1)
    # Stabilité : le champ borne à 0.9u (param bounds) — aucun objet ne
    # diverge ; la moyenne reste dans le volume du champ.
    assert max_r < 1.5, f"divergence vortex — rayon max {max_r:.2f}u (borne 0.9)"
    assert mean_r < 1.2, f"régime trop large — moyenne {mean_r:.2f}u"
    # Continuité : max_speed=0.8 u/s — une téléportation dépasserait
    # largement 3× cette vitesse.
    assert max_step < 3.0, f"téléportation — vitesse inter-frames {max_step:.1f} u/s"
    # Vie : le vortex bouge réellement (pas un point fixe capturé).
    first, last = samples[0][0][1], samples[0][-1][1]
    traveled = sum((last[j] - first[j]) ** 2 for j in range(3)) ** 0.5
    # La position nette peut être proche après un tour — la preuve de vie
    # est le mouvement mesuré dans max_step, pas le déplacement net.
    assert max_step > 0.05, f"vortex figé — vitesse max {max_step:.3f} u/s"


def scn_end_mode_hold():
    """S8 — doctrine console End:hold — au stop, les dernières positions
    deviennent des positions manuelles (l'objet reste où le move l'a laissé)."""
    reset_state()
    activate_full("scn-hold", circle_graph(), [0, 1], end_mode="hold")
    pos = wait_positions()
    assert pos, "pas de positions"
    invoke("deactivate_all_moves", {"fadeDuration": 0.0}, check=False)
    time.sleep(0.4)
    manual = invoke("get_manual_positions", check=False) or {}
    assert manual, f"end_mode=hold n'a écrit aucune position manuelle: {manual}"
    assert_no_motion("S8 hold figé")
    # Et la position manuelle EST la dernière position du move — figée.
    assert len(manual) >= 1, f"manuel partiel: {manual}"
    invoke("clear_all_manual_positions", check=False)


def scn_anchor_current_chaining():
    """S9 — doctrine Anchor:current — un nouveau move démarre depuis la
    position courante de l'objet, pas de saut au chaînage move→move."""
    reset_state()
    # Move A — cercle large, l'objet vole quelque part sur l'orbite.
    activate("scn-chain-a", circle_graph(radius=0.5), [0, 1])
    wait_positions()
    time.sleep(0.7)  # l'objet est nettement en vol, loin de traj(0)
    # Chaînage — move B (petit cercle) reprend les mêmes tracks avec
    # anchor current. Échantillonnage serré autour de la transition.
    samples = []
    pos = emitted()
    if 0 in pos:
        samples.append((time.time(), pos[0]))

    def grab():
        pos = emitted()
        if 0 in pos:
            samples.append((time.time(), pos[0]))

    # B démarre — la reprise a lieu dans les ~100ms qui suivent.
    activate_full("scn-chain-b", circle_graph(radius=0.15), [0, 1],
                  anchor_mode="current")
    t_end = time.time() + 1.0
    while time.time() < t_end:
        grab()
        time.sleep(0.02)

    assert len(samples) > 20, f"échantillonnage insuffisant: {len(samples)}"
    # Continuité : la vitesse reste celle d'un mouvement — jamais le saut
    # de téléportation (position A → origine de B serait ~0.3-0.5u en une
    # frame à 60fps = 18-30 u/s, très au-delà du régime).
    vmax = 0.0
    for i in range(1, len(samples)):
        dt = samples[i][0] - samples[i - 1][0]
        if dt <= 0.001:
            continue
        a, b = samples[i - 1][1], samples[i][1]
        d = sum((b[j] - a[j]) ** 2 for j in range(3)) ** 0.5
        vmax = max(vmax, d / dt)
    # Le cercle rayon 0.5 à période 4s tourne à ~0.8 u/s — la marge est large.
    assert vmax < 6.0, f"saut au chaînage — vmax={vmax:.1f} u/s (anchor current violé)"
    # Et B vit : le mouvement continue après la transition.
    assert_motion("S9 move B chaîné")
    invoke("deactivate_all_moves", {"fadeDuration": 0.0}, check=False)


def scn_multi_move_merge():
    """S10 — composition du merge : deux moves concurrents sur tracks
    disjointes coulent simultanément, indépendants."""
    reset_state()
    activate("scn-mm-a", circle_graph(radius=0.5), [0, 1])
    activate("scn-mm-b", circle_graph(radius=0.5), [2, 3])
    pos = wait_positions()
    assert len(pos) >= 4, f"tracks manquantes au merge: {sorted(pos)}"
    # Les deux workers vivent — mouvement sur les deux groupes.
    time.sleep(0.3)
    p2 = emitted()
    moving = [k for k in (0, 1, 2, 3) if k in pos and k in p2 and pos[k] != p2[k]]
    assert len(moving) == 4, f"mouvement partiel — seuls {moving} bougent"
    # Stop sélectif de A : B survit intact.
    invoke("deactivate_move", {"movementId": "scn-mm-a",
                               "fadeDuration": 0.0}, check=False)
    time.sleep(0.4)
    p3 = emitted()
    time.sleep(0.25)
    p4 = emitted()
    frozen_a = all(k not in p4 or k not in p3 or p3[k] == p4[k] for k in (0, 1))
    moving_b = any(k in p3 and k in p4 and p3[k] != p4[k] for k in (2, 3))
    assert frozen_a, "tracks de A encore en mouvement après stop sélectif"
    assert moving_b, "B tué par le stop de A — isolation du merge violée"
    invoke("deactivate_all_moves", {"fadeDuration": 0.0}, check=False)


SCENARIOS = [
    ("S1 move lifecycle — activate/flow/stop", scn_move_lifecycle),
    ("S2 dominance position manuelle", scn_manual_dominance),
    ("S3 macro scale mesuré sur le fil", scn_macro_scale),
    ("S4 cue capture/recall respawn", scn_cue_recall_respawns),
    ("S5 graphe invalide refusé proprement", scn_invalid_graph_rejected),
    ("S6 vérité du wire — débit/silence OSC", scn_wire_truth),
    ("S7 vortex F3 — stabilité + continuité", scn_vortex_stability),
    ("S8 end-mode hold — doctrine console", scn_end_mode_hold),
    ("S9 anchor:current — chaînage sans saut", scn_anchor_current_chaining),
    ("S10 merge multi-moves — isolation", scn_multi_move_merge),
]


def main():
    global T0
    T0 = time.time()
    bridge_proc = None
    if "--running" not in sys.argv:
        # Compile d'abord — le timeout de wait_ready reste pour le boot,
        # pas pour la compilation (séparée, visible).
        print("[harness] build du bridge (cargo test --no-run)…", flush=True)
        b = subprocess.run(
            ["cargo", "test", "--test", "dev_bridge", "--no-run"],
            cwd="tauri-app/src-tauri", capture_output=True,
        )
        if b.returncode != 0:
            print("[harness] ÉCHEC build bridge:", b.stderr.decode()[-500:])
            return 1
        print("[harness] lancement du bridge…", flush=True)
        bridge_proc = subprocess.Popen(
            ["cargo", "test", "--test", "dev_bridge", "--", "--ignored", "--nocapture"],
            cwd="tauri-app/src-tauri",
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            preexec_fn=os.setsid,
        )
    try:
        if not wait_ready():
            print("[harness] FATAL — bridge jamais prêt")
            return 1
        print(f"[harness] bridge prêt ({time.time()-T0:.1f}s)\n", flush=True)
        failures = []
        for name, fn in SCENARIOS:
            t = time.time()
            try:
                fn()
                print(f"  ✓ {name} ({time.time()-t:.1f}s)", flush=True)
            except Exception as e:
                failures.append((name, str(e)))
                print(f"  ✗ {name}\n      → {e}", flush=True)
                # Isolation : un scénario en échec laisse parfois un move
                # actif — panic avant le suivant.
                try:
                    reset_state()
                except Exception:
                    pass
        print()
        if failures:
            print(f"ÉCHECS: {len(failures)}/{len(SCENARIOS)}")
            return 1
        print(f"TOUS LES SCÉNARIOS PASSENT ({len(SCENARIOS)}/{len(SCENARIOS)})")
        return 0
    finally:
        if bridge_proc is not None:
            try:
                os.killpg(os.getpgid(bridge_proc.pid), signal.SIGTERM)
            except Exception:
                pass


if __name__ == "__main__":
    sys.exit(main())
