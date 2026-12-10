# STRESS TEST — 128 tracks, rapide, longue duree.
# 128 objets x 60fps = ~7680 paquets/s theoriques (5x la charge precedente).
# Questions: notre sender tient-il le budget frame ? Designer accumule-t-il ?
# Lag = distance echo(Designer applique) vs emis(nous envoyons) track 1.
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

# reset distance-reality du test precedent + mappings echo
invoke('set_distance_reality', {'cfg': None})
for ax in 'xyz':
    invoke('osc_add_mapping', {'mapping': {
        'address': f'/track/1/{ax}',
        'destination': {'kind': 'handler', 'name': f'echo-{ax}'},
        'enabled': True}})

freeze_all()
time.sleep(1.5)
# venue 128 objets — impossible pendant playback, tout est stoppe
r = invoke('set_global_osc_ids', {'oscIds': list(range(1, 129))})
print('venue 128:', 'ok' if 'ok' in r or r == {} else json.dumps(r)[:110], flush=True)
time.sleep(0.5)

N = 128
r = invoke('activate_move', {'request': {
    'movement_id': 'bench-128', 'name': 'Orbit x128 fast', 'graph_json': load_orbit(),
    'osc_ids': list(range(1, N + 1)), 'track_indices': list(range(N)),
    'is_preview': False, 'duration': 4.0, 'loop_mode': 'loop', 'direction': 'forward'}})
print('activation 128:', 'ok' if 'ok' in r else json.dumps(r)[:130], flush=True)
if 'err' in r:
    raise SystemExit('echec activation — abort')

DUR = 360  # 6 minutes
cpu0 = designer_cpu()
t0 = time.time()
rows = []
frame_samples = []
print('t(s) | gap(m) | frame_us | fps | osc/s', flush=True)
while time.time() - t0 < DUR:
    time.sleep(1.0)
    ep = emitted_pos()
    ec = echo_pos()
    gap = math.dist(ep, ec) if ep and ec else float('nan')
    el = time.time() - t0
    rows.append((el, gap))
    if len(rows) % 15 == 0:
        p = invoke('get_perf_stats', {}, tries=1).get('ok', {})
        fu = p.get('mergeFrameUs')
        fps = p.get('fps')
        rate = p.get('oscRate')
        frame_samples.append((el, fu, fps, rate))
        print(f"{el:5.0f} | {gap:5.2f} | {fu} | {fps and round(fps,1)} | {rate and round(rate)}", flush=True)

cpu1 = designer_cpu()
freeze_all()
t_freeze = time.time()
last = echo_pos()
last_change = time.time()
drain = None
while time.time() - t_freeze < 20:
    time.sleep(0.1)
    cur = echo_pos()
    if cur and last and math.dist(cur, last) > 0.005:
        last_change = time.time()
    last = cur
    if time.time() - last_change > 1.2:
        drain = last_change - t_freeze
        break

gaps = [g for _, g in rows if g == g]
third = max(1, len(gaps) // 3)
g1 = sum(gaps[:third]) / third
g3 = sum(gaps[-third:]) / third
cpu_rate = ((cpu1 - cpu0) / DUR) if cpu0 is not None and cpu1 is not None else None
fus = [f[1] for f in frame_samples if f[1]]
fpss = [f[2] for f in frame_samples if f[2]]
rates = [f[3] for f in frame_samples if f[3]]
print()
print('=== RESULTATS 128 tracks / 6 min ===', flush=True)
print(f'gap: 1er tiers {g1:.2f}m | dernier tiers {g3:.2f}m | max {max(gaps):.2f}m', flush=True)
if fus:
    print(f'frame: moy {sum(fus)/len(fus):.0f}us max {max(fus):.0f}us (budget 16600) | fps min {min(fpss):.1f} | osc moy {sum(rates)/len(rates):.0f}/s', flush=True)
print(f'CPU designer: {cpu_rate:.2f} coeurs' if cpu_rate else 'CPU designer: ?', flush=True)
print(f'DRAIN final: {drain:.2f}s' if drain is not None else 'DRAIN final: >20s — BACKLOG MASSIF', flush=True)
print()
if g3 > g1 * 1.5 and g3 - g1 > 0.3:
    print('VERDICT: gap CROISSANT — accumulation detectee (Designer ou sender)', flush=True)
elif min(fpss or [60]) < 55:
    print('VERDICT: sender SATURE — fps sous 55, le moteur ne tient pas 128 objets en debug', flush=True)
elif g3 < 1.5:
    print('VERDICT: pas d accumulation — Designer suit 128 tracks en temps reel', flush=True)
else:
    print('VERDICT: lag constant present — pas d accumulation mais latence a investiguer', flush=True)
