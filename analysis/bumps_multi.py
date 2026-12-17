"""Bumps from several onboards: camera pitch jolts (high-passed vertical image motion of the
horizon band) are mapped to track position in each lap; a bump is kept only where at least two
different laps jolt within 10 m of each other. Output: data/bumps_footage.json, positions as a
fraction of the lap so they survive geometry refits. Usage: python bumps_multi.py"""
import sys, os, json
sys.path.insert(0, os.path.dirname(__file__))
import numpy as np
from lapsim import lap
from fit_lap_time import fit, KARTS
from align_video import align
HERE = os.path.dirname(os.path.abspath(__file__))
FPS = 30
SKETCH_SCALE = 1.371    # the fit/alignment runs on the sketch-shaped lap; only fractions are kept
VIDEOS = [  # name, file with (frame, dx, dy), kart, lap time (None = fit), skip first seconds (overlays)
    ('rental night 1:05.915', 'data/yaw_onboard_lap.json', 'rental', 65.915, 5),
    ('X30 night', 'data/yaw_x30_onboard.json', 'x30', None, 5),
    ('X30 dusk', 'data/yaw_x30_dusk_band.json', 'x30', None, 1),
]


def events(path, skip):
    r = np.array(json.load(open(os.path.join(HERE, path))))
    dy = r[:, 2]; hp = dy - np.convolve(dy, np.ones(9) / 9, 'same')
    en = np.convolve(np.abs(hp), np.ones(5) / 5, 'same')
    thr = np.median(en) + 3 * 1.4826 * np.median(np.abs(en - np.median(en)))
    ev = []; j = 0
    while j < len(en):
        if en[j] > thr:
            e = j
            while e < len(en) and en[e] > thr: e += 1
            m = j + int(np.argmax(en[j:e])); t = r[m, 0] / FPS
            if t > skip: ev.append((t, float(en[m] / thr)))
            j = e
        j += 1
    return ev


s_sf = align(os.path.join(HERE, 'data/yaw_onboard_lap.json'), SKETCH_SCALE)['s_start']
allev = []
for name, path, kart, T, skip in VIDEOS:
    if T is None:
        (c, T, lag), t_sim, L = fit(os.path.join(HERE, path), SKETCH_SCALE, KARTS[kart])
    else:
        a = align(os.path.join(HERE, path), SKETCH_SCALE); lag, t_sim = a['lag_s'], a['sim_time']
    _, L, v, q = lap(SKETCH_SCALE, kart=KARTS[kart], step=1.0)
    tt = np.r_[0, np.cumsum(1.0 / v)][:-1]; tt = tt * T / tt[-1]
    for t, strength in events(path, skip):
        if t > T + 1: continue                                     # one lap per video
        s_sim = np.interp((t + lag) % T, tt, np.arange(len(tt)))
        allev.append(dict(video=name, t=round(t, 2), frac=float(((s_sim - s_sf) % L) / L), strength=round(strength, 2)))
    print(f'{name}: lap {T:.1f}s, {sum(1 for e in allev if e["video"] == name)} jolts')
allev.sort(key=lambda e: e['frac'])
L_model = json.load(open(os.path.join(os.path.dirname(HERE), 'track/jcc_track.json')))['length']
tol = 10 / L_model
clusters = []
for e in allev:
    if clusters and e['frac'] - clusters[-1][-1]['frac'] < tol: clusters[-1].append(e)
    else: clusters.append([e])
if len(clusters) > 1 and clusters[0][0]['frac'] + 1 - clusters[-1][-1]['frac'] < tol:
    clusters[0] = clusters.pop() + clusters[0]
bumps = []
for c in clusters:
    vids = sorted(set(e['video'] for e in c))
    if len(vids) >= 2:
        fr = float(np.median([e['frac'] for e in c]))
        bumps.append(dict(frac=round(fr, 4), seen_in=vids, strength=round(float(np.mean([e['strength'] for e in c])), 2),
                          t_video={e['video']: e['t'] for e in c}))
json.dump(dict(events=allev, bumps=bumps), open(os.path.join(HERE, 'data/bumps_footage.json'), 'w'), indent=1)
print(f'{len(allev)} jolts in total -> {len(bumps)} bumps confirmed by 2+ laps:')
for b in bumps: print(f"  {b['frac'] * L_model:6.0f} m  strength {b['strength']:.2f}  {', '.join(b['seen_in'])}")
