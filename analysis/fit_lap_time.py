"""Estimate the lap time of an onboard that covers about one lap, by fitting the simulated
yaw-rate profile (time-warped to a trial lap time) to the video's yaw signal.
Usage: python fit_lap_time.py yaw.json [kart]   kart = rental | x30"""
import sys, os, json
sys.path.insert(0, os.path.dirname(__file__))
import numpy as np
from lapsim import lap, KART
from geometry import curvature

KARTS = {'rental': KART,
         'x30': dict(vmax=31.0, alat=1.9 * 9.81, abrake=1.4 * 9.81, a0=7.5)}   # IAME X30 senior, ~110 km/h
FPS = 30


def fit(yaw_path, scale, kart):
    r = np.array(json.load(open(yaw_path)))
    tv = r[:, 0] / FPS; vid = r[:, 1] * FPS
    t_sim, L, v, q = lap(scale, kart=kart, step=1.0)
    k = curvature(q); tt = np.r_[0, np.cumsum(1.0 / v)][:-1]
    best = (-9, 0, 0)
    for T in np.arange(44, 70, 0.2):
        f = T / t_sim
        for lag in np.arange(0, T, 0.2):
            tq = (tv * 1 + lag) % T
            yr = np.interp(tq, tt * f, k * v / f, period=T)
            yr = np.convolve(yr, np.ones(30) / 30, 'same')
            c = np.corrcoef(yr, vid)[0, 1]
            if c > best[0]: best = (c, T, lag)
    return best, t_sim, L


if __name__ == '__main__':
    path = sys.argv[1]; kart = KARTS[sys.argv[2] if len(sys.argv) > 2 else 'x30']
    for scale in (1.0, 1.229, 1.45):
        (c, T, lag), t_sim, L = fit(path, scale, kart)
        print(f'scale {scale:.3f} ({L:.0f} m): best lap time {T:.1f} s (corr {c:.3f}); lap sim for this kart predicts {t_sim:.1f} s')
