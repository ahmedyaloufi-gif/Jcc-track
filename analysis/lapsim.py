"""Quasi-steady-state kart lap sim, used to calibrate the layout scale against the
1:05.915 onboard lap. Kart params are typical of a 390cc rental kart."""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
import numpy as np
from geometry import centerline, curvature

G = 9.81
KART = dict(vmax=23.0, alat=1.35 * G, abrake=1.0 * G, a0=4.0)  # a0: accel at 0 speed, fades to 0 at vmax


def lap_on(q, step, kart=KART):
    """Lap sim on an explicit centreline q (N,2) sampled every `step` m. Returns (time, v)."""
    k = np.abs(curvature(q))
    k = np.convolve(np.r_[k[-10:], k, k[:10]], np.ones(7) / 7, 'same')[10:-10]
    R = 1.6 / np.maximum(k, 1e-6)        # racing line uses the width: ~1.6x the centreline radius
    vc = np.minimum(kart['vmax'], np.sqrt(kart['alat'] * R))
    n = len(vc); v = vc.copy()
    for _ in range(3):
        for i in range(2 * n):            # forward pass: acceleration
            a, b = i % n, (i + 1) % n
            acc = kart['a0'] * max(0.0, 1 - v[a] / kart['vmax'])
            v[b] = min(v[b], np.sqrt(v[a] ** 2 + 2 * acc * step))
        for i in range(2 * n, 0, -1):     # backward pass: braking
            a, b = i % n, (i - 1) % n
            v[b] = min(v[b], np.sqrt(v[a] ** 2 + 2 * kart['abrake'] * step))
    return float(np.sum(step / v)), v


def lap(scale, kart=KART, step=0.5, anticlockwise=True):
    q, L = centerline(scale, step, anticlockwise)
    t, v = lap_on(q, step, kart)
    return t, L, v, q


if __name__ == '__main__':
    for s in np.arange(0.9, 1.6, 0.05):
        t, L, v, _ = lap(s)
        print(f'scale {s:.2f} m/px  length {L:6.0f} m  lap {t:6.2f} s  vmin {v.min()*3.6:4.0f} vmax {v.max()*3.6:4.0f} km/h')
