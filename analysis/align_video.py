"""Align the onboard yaw signal (horizon optical flow) with the simulated lap to
(a) confirm the driving direction, (b) locate the start/finish line.
CLI: python align_video.py data/yaw_onboard_lap.json"""
import sys, os, json
sys.path.insert(0, os.path.dirname(__file__))
import numpy as np
from lapsim import lap
from geometry import curvature

LAP = 65.915  # the onboard's displayed lap time
FPS = 30


def _box(x, w):
    return np.convolve(np.r_[x[-w:], x, x[:w]], np.ones(w) / w, 'same')[w:-w]


def align(yaw_path, scale, step=1.0, anticlockwise=True):
    r = np.array(json.load(open(yaw_path)))
    grid = np.arange(0, LAP, 1 / FPS)
    vid = np.interp(grid, r[:, 0] / FPS, r[:, 1] * FPS)
    t, L, v, q = lap(scale, step=step, anticlockwise=anticlockwise)
    k = curvature(q)
    tt = np.r_[0, np.cumsum(step / v)][:-1] * (LAP / t)     # time-warp sim to the real lap time
    yr = np.interp(grid, tt, k * v * (t / LAP), period=LAP)
    best = (-9, 0, 0)
    for lag_s in np.arange(0, LAP, 0.1):
        sh = np.roll(yr, -int(lag_s * FPS))
        for w in (15, 30, 45):                               # the 360-cam reframe smooths yaw
            c = np.corrcoef(_box(sh, w), vid)[0, 1]
            if c > best[0]:
                best = (c, lag_s, w)
    c, lag_s, w = best
    s_start = float(np.interp(lag_s, tt, np.arange(len(tt)) * step))
    return dict(corr=float(c), lag_s=float(lag_s), s_start=s_start, smooth_s=w / FPS,
                tt=tt, v=v * (t / LAP), q=q, L=L, sim_time=t)


if __name__ == '__main__':
    path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), 'data/yaw_onboard_lap.json')
    for acw in (True, False):
        for scale in (1.0, 1.23, 1.45):
            a = align(path, scale, anticlockwise=acw)
            print(f"{'anticlockwise' if acw else 'clockwise    '} scale {scale:.2f}  corr {a['corr']:.3f}  "
                  f"video starts at s={a['s_start']:.0f} m of {a['L']:.0f} m")
