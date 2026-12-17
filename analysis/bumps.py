"""Find bumps / kerb strikes: spikes in vertical image motion (pitch jolts) of the onboard,
mapped to lap distance with the yaw alignment. Usage: python bumps.py yawA.json SCALE START_LAG_S"""
import sys, os, json
sys.path.insert(0, os.path.dirname(__file__))
import numpy as np
from lapsim import lap

LAP = 65.915
r = np.array(json.load(open(sys.argv[1]))); scale = float(sys.argv[2]); lag = float(sys.argv[3])
fps = 30
dy = r[:, 2]
hp = dy - np.convolve(dy, np.ones(9) / 9, 'same')          # remove slow pitch (braking/accel)
energy = np.convolve(np.abs(hp), np.ones(5) / 5, 'same')
thr = np.median(energy) + 3.0 * np.median(np.abs(energy - np.median(energy))) * 1.4826
t, L, v, q = lap(scale)
step = 0.5
tt = np.r_[0, np.cumsum(step / v)][:-1] * (LAP / t)
events = []
i = 0
while i < len(energy):
    if energy[i] > thr:
        j = i
        while j < len(energy) and energy[j] > thr: j += 1
        k = i + int(np.argmax(energy[i:j]))
        tvid = (r[k, 0]) / fps
        s = np.interp((tvid + lag) % LAP, tt, np.arange(len(tt)) * step)
        events.append((round(tvid, 2), round(float(s), 1), round(float(energy[k]), 2)))
        i = j
    i += 1
print('threshold', round(thr, 2))
for e in events: print('video t=%5.2fs  lap s=%6.1f m  strength %.2f' % e)
