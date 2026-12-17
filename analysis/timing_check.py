"""Footage-first check of the layout's proportions: for each full-lap onboard, compare when the
kart reaches each turn (yaw-rate centroid in the video) with when the lap sim on the current
geometry says it should. Systematic drift between two turns => the section between them is
too long/short in the model. Usage: python timing_check.py"""
import sys, os, json
sys.path.insert(0, os.path.dirname(__file__))
import numpy as np
from geometry import curvature
from lapsim import lap, KART
from fit_lap_time import KARTS
HERE = os.path.dirname(os.path.abspath(__file__))
TR = json.load(open(os.path.join(os.path.dirname(HERE), 'track/jcc_track.json')))
SCALE = TR['evidence']['scale_m_per_layout_px']
FPS = 30
VIDEOS = [('onboard 1 rental 1:05.915', 'data/yaw_onboard_lap.json', 'rental', 65.915, 15),
          ('onboard 4 IAME X30', 'data/yaw_x30_onboard.json', 'x30', 57.4, 1)]


def centroid_times(sig, t, groups):
    out = []
    for a, b in groups:
        m = (t >= a) & (t < b); w = np.abs(sig[m])
        out.append(float((t[m] * w).sum() / w.sum()))
    return out


def run(name, path, kart, LAP, smooth):
    r = np.array(json.load(open(os.path.join(HERE, path)))); tv = r[:, 0] / FPS; vid = r[:, 1] * FPS
    vid = np.convolve(vid, np.ones(9) / 9, 'same')
    t_sim, L, v, q = lap(SCALE, kart=KARTS[kart], step=1.0)
    k = curvature(q); tt = np.r_[0, np.cumsum(1.0 / v)][:-1] * LAP / t_sim; yr = k * v * t_sim / LAP
    best = (-9, 0)
    for lag in np.arange(0, LAP, 0.1):
        y = np.convolve(np.interp((tv + lag) % LAP, tt, yr, period=LAP), np.ones(smooth) / smooth, 'same')
        c = np.corrcoef(y, vid)[0, 1]
        if c > best[0]: best = (c, lag)
    c, lag = best
    y = np.convolve(np.interp((tv + lag) % LAP, tt, yr, period=LAP), np.ones(smooth) / smooth, 'same')
    # turn groups = contiguous same-sign lobes of the model yaw
    sgn = np.sign(np.where(np.abs(y) > 0.15 * np.abs(y).max(), y, 0)); groups = []; i = 0
    while i < len(sgn):
        if sgn[i] != 0:
            j = i
            while j < len(sgn) and sgn[j] == sgn[i]: j += 1
            if j - i > 10: groups.append((tv[i], tv[min(j, len(tv) - 1)]))
            i = j
        else: i += 1
    tm = centroid_times(y, tv, groups); tvid = centroid_times(vid, tv, groups)
    s_at = lambda tt_: float(np.interp((tt_ + lag) % LAP, tt, np.arange(len(tt)), period=LAP))
    print(f'\n{name}: corr {c:.3f}')
    for (a, b), m_, v_ in zip(groups, tm, tvid):
        print(f'  lobe {a:5.1f}-{b:5.1f}s  s~{s_at(m_):4.0f} m  model {m_:5.1f}s  video {v_:5.1f}s  diff {v_ - m_:+.2f}s')


for args in VIDEOS:
    run(*args)
