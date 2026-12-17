"""Corner-group angles from a fixed-camera heading trace: integrate the calibrated yaw between
sign changes of the smoothed yaw rate. No windows from the model, so nothing is lost between
corners. Usage: python lobe_angles.py yaw.json lap_start lap_time"""
import sys, json
import numpy as np
FPS = 30


def lobes(path, t0, T, smooth=15, min_deg=8):
    r = np.array(json.load(open(path))); t = r[:, 0] / FPS; dx = r[:, 1]
    m = (t >= t0) & (t < t0 + T); t, dx = t[m], dx[m]
    k = dx.sum() / 360.0
    sm = np.convolve(dx, np.ones(smooth) / smooth, 'same')
    sg = np.sign(np.where(np.abs(sm) > 0.25 * k / FPS * 30, sm, 0))   # > ~7.5 deg/s counts as turning
    out = []; i = 0
    while i < len(sg):
        j = i
        while j < len(sg) and sg[j] == sg[i]: j += 1
        if sg[i] != 0:
            ang = dx[i:j].sum() / k
            if abs(ang) >= min_deg: out.append([round(t[i], 1), round(t[j - 1], 1), round(ang)])
        i = j
    # merge consecutive same-sign lobes separated by < 0.6 s
    mg = []
    for o in out:
        if mg and np.sign(o[2]) == np.sign(mg[-1][2]) and o[0] - mg[-1][1] < 0.6:
            mg[-1][1] = o[1]; mg[-1][2] += o[2]
        else: mg.append(o)
    return mg, 720 / k


if __name__ == '__main__':
    mg, fov = lobes(sys.argv[1], float(sys.argv[2]), float(sys.argv[3]))
    print(f'implied HFOV {fov:.0f} deg (720px-wide frames)')
    for a, b, ang in mg: print(f'  {a:5.1f}-{b:5.1f}s  {ang:+5d} deg')
