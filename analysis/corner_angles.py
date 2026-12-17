"""Measure each corner's heading change in fixed-camera onboards (calibrated: one lap = 360 deg)
and compare with the current model. Usage: python corner_angles.py"""
import sys, os, json
sys.path.insert(0, os.path.dirname(__file__))
import numpy as np
from lapsim import lap
from fit_lap_time import fit, KARTS
from align_video import align
HERE = os.path.dirname(os.path.abspath(__file__))
TR = json.load(open(os.path.join(os.path.dirname(HERE), 'track/jcc_track.json')))
SCALE = TR['evidence']['scale_m_per_layout_px']
FPS = 30
VIDEOS = [('X30 night (fixed cam)', 'data/yaw_x30_fixed.json', 'x30'),
          ('X30 dusk (fixed cam)', 'data/motion_x30_dusk.json', 'x30')]


def turn_windows(vpath, kart):
    (c, T, lag), t_sim, L = fit(os.path.join(HERE, vpath), SCALE, KARTS[kart])
    _, _, v, q = lap(SCALE, kart=KARTS[kart], step=1.0)
    tt = np.r_[0, np.cumsum(1.0 / v)][:-1] * T / t_sim             # sim time at each sim metre
    s_sf = align(os.path.join(HERE, 'data/yaw_onboard_lap.json'), SCALE)['s_start']
    n = len(tt)
    def vid_t(s):                                                    # model s (from S/F) -> video time
        i = int(round(s + s_sf)) % n
        return (tt[i] - lag) % T
    return T, lag, c, vid_t


def measure(vpath, kart):
    r = np.array(json.load(open(os.path.join(HERE, vpath))))
    t = r[:, 0] / FPS; dx = r[:, 1]
    T, lag, c, vid_t = turn_windows(vpath, kart)
    # calibrate on a full lap that fits inside the video
    t0 = 0.0 if t.max() - T < 1 else max(0.0, min(t.max() - T, 2.0))
    m = (t >= t0) & (t < t0 + T); k = dx[m].sum() / 360.0
    out = {}
    for tn in TR['turns']:
        a, b = vid_t(tn['s_in'] - 4), vid_t(tn['s_out'] + 4)
        if b < a: b += T
        sel = ((t >= a) & (t < b)) | ((t + T >= a) & (t + T < b))
        out[tn['name']] = dx[sel].sum() / k
    return out, T, c, 720 / k if 'x30_fixed' in vpath else 780 / k * 1080 / 780


res = []
for name, p, kart in VIDEOS:
    out, T, c, fov = measure(p, kart)
    res.append(out)
    print(f'{name}: lap {T:.1f}s corr {c:.2f}')
print('\nturn  model  ' + '  '.join(f'{n.split()[1]:>6}' for n, _, _ in VIDEOS) + '   footage mean')
summary = {}
for tn in TR['turns']:
    vals = [r[tn['name']] for r in res]
    sg = 1 if tn['dir'] == 'L' else -1
    mean = float(np.mean(vals))
    summary[tn['name']] = dict(model=sg * tn['angle'], footage=[round(v) for v in vals], mean=round(mean))
    print(f"{tn['name']:>4} {sg * tn['angle']:6d} " + '  '.join(f'{v:6.0f}' for v in vals) + f'   {mean:6.0f}')
json.dump(summary, open(os.path.join(HERE, 'data/corner_angles.json'), 'w'), indent=1)
