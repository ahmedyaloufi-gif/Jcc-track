"""Track scale from the X30 onboard alone: distance = integral of speed between two corner
apexes, with speed from the MyChron dash readings (km/h) and apex times from the yaw lobes.
Corner (apex) speeds are the lowest dash-consistent values; edit them to test sensitivity.
Compared with the same apex-to-apex distances in the current model."""
import json, os
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
TR = json.load(open(os.path.join(os.path.dirname(HERE), 'track/jcc_track.json')))
LAP = 57.4
# (t, km/h): apex lobes from timing_check.py, straight speeds from the dash
SEGMENTS = {
    'T15 -> T1 (main straight)': ([(52.3, 61), (55.5, 88), (57.0, 92), (LAP + 0.5, 98), (LAP + 1.5, 98), (LAP + 3.0, 52)], 'T15', 'T1'),
    'T2 -> T3 (bottom straight)': ([(6.3, 52), (8.0, 80), (9.5, 88), (11.0, 88), (13.3, 52)], 'T2', 'T3'),
}
turn = {t['name']: t for t in TR['turns']}
ratios = []
for name, (pts, a, b) in SEGMENTS.items():
    t = np.linspace(pts[0][0], pts[-1][0], 400)
    v = np.interp(t, [p[0] for p in pts], [p[1] for p in pts]) / 3.6
    d_footage = np.trapezoid(v, t)
    sa, sb = turn[a]['s_apex'], turn[b]['s_apex']
    if b == 'T3': sb = turn[b]['s_in'] + 13          # first lobe of T3 (the leg corner)
    d_model = (sb - sa) % TR['length']
    ratios.append(d_footage / d_model)
    print(f'{name}: footage {d_footage:5.0f} m  model {d_model:5.0f} m  ratio {d_footage / d_model:.3f}')
r = float(np.mean(ratios))
print(f'mean ratio {r:.3f} -> footage-implied lap length {TR["length"] * r:.0f} m (model now {TR["length"]:.0f} m)')
