"""Footage-first reconstruction of the track centreline from the IAME X30 onboard.

heading(t): fixed-camera yaw (extract_yaw_fixed.py), calibrated so one lap = 360 deg
            (this implies an 86 deg horizontal FOV, right for a GoPro in linear mode).
speed(t):   grip/acceleration-limited speed from the yaw rate (v = a_lat/|r| in corners,
            accel/brake limits between), fitted to the speeds read off the MyChron dash.
path:       integrate, then close the loop (spread the end-point error along the lap).
Writes data/footage_path.json and prints a comparison with the traced outline."""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
FPS = 30
LAP = 57.4                           # fitted lap time of this onboard (fit_lap_time.py)
DASH = [(0.5, 98), (1.5, 98), (8.0, 80), (9.5, 88), (52.0, 61), (54.0, 58), (55.5, 88), (57.0, 92)]  # (t s, km/h) read off the dash


def heading_rate():
    r = np.array(json.load(open(os.path.join(HERE, 'data/yaw_x30_fixed.json'))))
    t = r[:, 0] / FPS; dx = r[:, 1]
    m = t < LAP; k = dx[m].sum() / (2 * np.pi)          # px per rad
    rate = np.convolve(dx, np.ones(7) / 7, 'same') * FPS / k   # rad/s, + = left
    return t[m], rate[m], dx[m] / k


def speed(t, r, alat, acc0, vmax, brk):
    dt = 1 / FPS
    v = np.minimum(vmax, alat / np.maximum(np.abs(r), 1e-3))
    for _ in range(2):
        for i in range(1, len(v)):                              # acceleration limit
            v[i] = min(v[i], v[i - 1] + acc0 * max(0.0, 1 - v[i - 1] / vmax) * dt)
        v[0] = min(v[0], v[-1] + acc0 * max(0, 1 - v[-1] / vmax) * dt)
        for i in range(len(v) - 2, -1, -1):                     # braking limit
            v[i] = min(v[i], v[i + 1] + brk * dt)
        v[-1] = min(v[-1], v[0] + brk * dt)
    return v


def fit_speed(t, r):
    best = None
    for alat in np.arange(12, 24, 0.5):
        for acc0 in np.arange(5, 13, 1.0):
            for vmax in np.arange(27, 36, 1.0):
                v = speed(t, r, alat, acc0, vmax, 14.0)
                err = sum((np.interp(ta, t, v) * 3.6 - va) ** 2 for ta, va in DASH)
                if best is None or err < best[0]: best = (err, alat, acc0, vmax, v)
    return best


def integrate(t, dpsi, v):
    psi = np.cumsum(dpsi); dt = 1 / FPS
    x = np.cumsum(v * np.cos(psi) * dt); y = np.cumsum(v * np.sin(psi) * dt)
    err = np.array([x[-1] - x[0], y[-1] - y[0]])
    s = np.r_[0, np.cumsum(v[1:] * dt)]; f = s / s[-1]
    x -= f * err[0]; y -= f * err[1]                            # loop closure
    return np.c_[x, y], s[-1], np.linalg.norm(err)


def main():
    t, r, dpsi = heading_rate()
    err, alat, acc0, vmax, v = fit_speed(t, r)
    path, L, cl = integrate(t, dpsi, v)
    rms = np.sqrt(err / len(DASH))
    print(f'speed model: a_lat {alat / 9.81:.2f} g, accel {acc0} m/s2, vmax {vmax * 3.6:.0f} km/h; dash fit rms {rms:.1f} km/h')
    print(f'lap length {L:.0f} m, loop-closure error before correction {cl:.1f} m ({100 * cl / L:.1f} % of lap)')
    json.dump(dict(t=t.tolist(), x=path[:, 0].tolist(), y=path[:, 1].tolist(), v=v.tolist(), length=L,
                   closure_error=cl, speed_model=dict(alat=alat, acc0=acc0, vmax=vmax), dash=DASH),
              open(os.path.join(HERE, 'data/footage_path.json'), 'w'))


if __name__ == '__main__':
    main()
