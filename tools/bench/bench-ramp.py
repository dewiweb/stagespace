# Bench rampe — stagespace vs HOLOPHONIX Designer.
# Question: qui accumule ? Sender stats (nous) + drain echo (Designer).
# Methode decisive: stop NET du stimulus -> temps pendant lequel l'echo
# continue de bouger = backlog de Designer. Monte en charge 4/8/16/24.
import json, urllib.request, time, subprocess, sys

def invoke(cmd, args, tries=4):
    for _ in range(tries):
        try:
            data = json.dumps({'cmd': cmd, 'args': args}).encode()
            req = urllib.request.Request('http://127.0.0.1:4173/invoke', data=data, headers={'Content-Type': 'application/json'})
            return json.loads(urllib.request.urlopen(req, timeout=5).read())
        except Exception:
            time.sleep(0.5)
    return {'err': 'ko'}

def designer_cpu():
    try:
        out = subprocess.check_output(
            ['powershell', '-NoProfile', '-Command',
             "(Get-Process | Where-Object {$_.ProcessName -match 'HOLOPHONIX|HolophonixDesigner'} | Measure-Object CPU -Sum).Sum"],
            timeout=8).decode().strip()
        return float(out) if out else None
    except Exception:
        return None

def read_echo():
    v = invoke('osc_get_all_values', {}, tries=1).get('ok', {})
    return {k: val[0] for k, val in v.items() if k.startswith('echo-') and val}

def perf():
    s = invoke('get_perf_stats', {}, tries=1).get('ok', {})
    return {k: s.get(k) for k in ('mergeFrameUs', 'fps', 'oscRate')}

def setup_echo_mappings(track):
    invoke('osc_remove_mapping', {'address': '/track/#'})
    for ax in 'xyz':
        invoke('osc_add_mapping', {'mapping': {
            'address': f'/track/{track}/{ax}',
            'destination': {'kind': 'handler', 'name': f'echo-{ax}'},
            'enabled': True}})

def load_orbit():
    show = json.load(open('examples/conduite-epilogue.hfg', encoding='utf-8'))
    orbit = next(sl for sl in show['slots'] if sl['id'] == 'slot-orbit')
    g = orbit['graphJson']
    return json.loads(g) if isinstance(g, str) else g

def freeze_all():
    invoke('deactivate_all_moves', {'honorEndMode': False})
    try:
        import pythonosc.udp_client
        osc = pythonosc.udp_client.SimpleUDPClient('127.0.0.1', 8001)
        osc.send_message('/stagespace/position/clearall', [])
    except Exception:
        pass

GRAPH = load_orbit()
LEVELS = [4, 8, 16, 24]
HOLD_S = 15
results = []

print('=== bench rampe — orbit reel, drain echo ===', flush=True)
setup_echo_mappings(1)
freeze_all()
time.sleep(2)

# baseline drain a vide: verifier que l'echo est deja stable
base = read_echo()
print(f'baseline echo: {base}', flush=True)

for n in LEVELS:
    freeze_all()
    time.sleep(1.5)
    mid = f'bench-orbit-{n}'
    r = invoke('activate_move', {'request': {
        'movement_id': mid, 'name': f'Orbit x{n}', 'graph_json': GRAPH,
        'osc_ids': list(range(1, n + 1)), 'track_indices': list(range(n)),
        'is_preview': False, 'duration': 8.0, 'loop_mode': 'loop', 'direction': 'forward'}})
    if 'err' in r:
        print(f'N={n}: ECHEC activation — {json.dumps(r)[:100]}', flush=True)
        continue
    cpu0 = designer_cpu()
    t0 = time.time()
    # phase de charge — mesure sender a mi-parcours
    time.sleep(HOLD_S / 2)
    p_mid = perf()
    time.sleep(HOLD_S / 2)
    cpu1 = designer_cpu()
    p_end = perf()
    cpu_pct = None
    if cpu0 is not None and cpu1 is not None:
        cpu_pct = (cpu1 - cpu0) / (HOLD_S / 2)  # secondes CPU par seconde wall sur la 2e moitie
    # echo vivant avant freeze ?
    pre = read_echo()
    # FREEZE net + chronometre
    freeze_all()
    t_freeze = time.time()
    # drain: poll echo jusqu'a stabilite (delta < epsilon sur 1s)
    last = read_echo()
    last_change = time.time()
    drain_end = None
    samples = 0
    while time.time() - t_freeze < 12:
        time.sleep(0.1)
        cur = read_echo()
        samples += 1
        if cur and last:
            delta = max(abs(cur.get(k, 0) - last.get(k, 0)) for k in set(cur) | set(last))
            if delta > 0.002:
                last_change = time.time()
        last = cur
        if time.time() - last_change > 1.0:
            drain_end = last_change - t_freeze
            break
    drain = round(drain_end, 2) if drain_end is not None else '>12'
    row = {
        'n': n,
        'frame_us': p_end.get('mergeFrameUs'),
        'fps': round(p_end.get('fps') or 0, 1),
        'oscRate': round(p_end.get('oscRate') or 0),
        'cpu_designer': round(cpu_pct, 2) if cpu_pct else '?',
        'echo_pre': {k: round(v, 2) for k, v in pre.items()},
        'drain_s': drain,
    }
    results.append(row)
    print(f"N={n:2d} | frame {row['frame_us']}us fps {row['fps']} osc {row['oscRate']}/s | CPU designer {row['cpu_designer']}c | DRAIN {row['drain_s']}s", flush=True)

freeze_all()
print()
print('=== VERDICT ===', flush=True)
ok_sender = all((r.get('frame_us') or 99999) < 10000 for r in results)
drains = [r['drain_s'] for r in results]
print('sender toujours sain (<10ms/frame):', ok_sender, flush=True)
print('drains par niveau:', drains, flush=True)
growing = all(isinstance(drains[i], float) and isinstance(drains[i+1], float) and drains[i+1] > drains[i] + 0.3 for i in range(len(drains)-1))
print('drain croissant avec la charge -> DESIGNER ACCUMULE' if growing else 'drain stable/faible -> pas de preuve d\'accumulation', flush=True)
