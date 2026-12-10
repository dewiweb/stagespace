# Test soutenu 24 objets — le verdict accumulation.
# Lag direct: distance entre position EMISE (get_emitted_positions obj 0)
# et position APPLIQUEE par Designer (echo /track/1 via mappings).
# Orbit ~4.7 m/s => 100ms de lag = 47cm d'ecart. Si l'ecart CROIT dans
# le temps, Designer accumule; s'il est stable, il suit en temps reel.
import json, urllib.request, time, subprocess, math

def invoke(cmd, args, tries=3):
    for _ in range(tries):
        try:
            data = json.dumps({'cmd': cmd, 'args': args}).encode()
            req = urllib.request.Request('http://127.0.0.1:4173/invoke', data=data, headers={'Content-Type': 'application/json'})
            return json.loads(urllib.request.urlopen(req, timeout=5).read())
        except Exception:
            time.sleep(0.4)
    return {}

def designer_cpu():
    try:
        out = subprocess.check_output(
            ['powershell', '-NoProfile', '-Command',
             '(Get-Process | Where-Object {$_.ProcessName -like "*olophonix*"} | Measure-Object CPU -Sum).Sum'],
            timeout=8).decode().strip().replace(',', '.')
        return float(out) if out else None
    except Exception:
        return None

def echo_pos():
    v = invoke('osc_get_all_values', {}, tries=1).get('ok', {})
    try:
        return (v['echo-x'][0], v['echo-z'][0])
    except Exception:
        return None

def emitted_pos():
    v = invoke('get_emitted_positions', {}, tries=1).get('ok', {})
    p = v.get('0')
    return (p[0], p[2]) if p else None

def freeze_all():
    invoke('deactivate_all_moves', {'honorEndMode': False})

def load_orbit():
    show = json.load(open('examples/conduite-epilogue.hfg', encoding='utf-8'))
    orbit = next(sl for sl in show['slots'] if sl['id'] == 'slot-orbit')
    g = orbit['graphJson']
    return json.loads(g) if isinstance(g, str) else g

# mappings echo track 1
for ax in 'xyz':
    invoke('osc_add_mapping', {'mapping': {
        'address': f'/track/1/{ax}',
        'destination': {'kind': 'handler', 'name': f'echo-{ax}'},
        'enabled': True}})

freeze_all()
time.sleep(1.5)
N = 24
r = invoke('activate_move', {'request': {
    'movement_id': 'bench-sustained', 'name': 'Orbit Sustained', 'graph_json': load_orbit(),
    'osc_ids': list(range(1, N + 1)), 'track_indices': list(range(N)),
    'is_preview': False, 'duration': 8.0, 'loop_mode': 'loop', 'direction': 'forward'}})
print('activation:', 'ok' if 'ok' in r else r, flush=True)

DUR = 180  # 3 minutes
cpu0 = designer_cpu()
t0 = time.time()
rows = []
print('t(s) | gap(m) | emis(x,z) | echo(x,z) | frame_us | osc/s', flush=True)
while time.time() - t0 < DUR:
    time.sleep(0.5)
    ep = emitted_pos()
    ec = echo_pos()
    if ep and ec:
        gap = math.dist(ep, ec)
    else:
        gap = float('nan')
    el = time.time() - t0
    rows.append((el, gap, ep, ec))
    if len(rows) % 20 == 0:
        p = invoke('get_perf_stats', {}, tries=1).get('ok', {})
        print(f"{el:5.0f} | {gap:5.2f} | ({ep[0]:+.2f},{ep[1]:+.2f}) | ({ec[0]:+.2f},{ec[1]:+.2f}) | {p.get('mergeFrameUs')} | {p.get('oscRate')}", flush=True)

cpu1 = designer_cpu()
# freeze + drain final
freeze_all()
t_freeze = time.time()
last = echo_pos()
last_change = time.time()
drain = None
while time.time() - t_freeze < 15:
    time.sleep(0.1)
    cur = echo_pos()
    if cur and last and math.dist(cur, last) > 0.005:
        last_change = time.time()
    last = cur
    if time.time() - last_change > 1.2:
        drain = last_change - t_freeze
        break

# analyse
gaps = [g for _, g, _, _ in rows if g == g]
third = len(gaps) // 3
g1 = sum(gaps[:third]) / max(1, third)
g3 = sum(gaps[-third:]) / max(1, third)
cpu_rate = ((cpu1 - cpu0) / DUR) if cpu0 and cpu1 else None
print()
print(f'gap moyen 1er tiers: {g1:.2f}m | dernier tiers: {g3:.2f}m | evolution: {((g3-g1)/max(g1,0.01))*100:+.0f}%', flush=True)
print(f'gap max: {max(gaps):.2f}m | min: {min(gaps):.2f}m', flush=True)
print(f'CPU designer: {cpu_rate:.2f} coeurs pendant le test' if cpu_rate else 'CPU designer: ?', flush=True)
print(f'DRAIN final: {drain:.2f}s' if drain else 'DRAIN final: >15s — BACKLOG MASSIF', flush=True)
print()
if g3 > g1 * 1.5 and g3 - g1 > 0.3:
    print('VERDICT: gap CROISSANT — Designer accumule un backlog', flush=True)
elif g3 < 1.0:
    print('VERDICT: gap faible et stable — Designer suit en temps reel, pas d\'accumulation a 24 objets', flush=True)
else:
    print('VERDICT: gap present mais stable — lag constant (pas d\'accumulation) ou bruit de mesure', flush=True)
