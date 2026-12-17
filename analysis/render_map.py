"""Top-down map of the generated track data -> analysis/track_map.png"""
import json, os, math
import numpy as np
from PIL import Image, ImageDraw, ImageFont
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
T = json.load(open(os.path.join(ROOT, 'track/jcc_track.json')))
c = T['centerline']; q = np.c_[c['x'], c['y']]; w = np.array(c['width']); n = len(q)
d = np.roll(q, -1, 0) - np.roll(q, 1, 0); d /= np.linalg.norm(d, axis=1)[:, None]; nr = np.c_[-d[:, 1], d[:, 0]]
S = 4; pad = 30
mn = q.min(0) - 25; mx = q.max(0) + 25
W, H = int((mx[0] - mn[0]) * S) + 2 * pad, int((mx[1] - mn[1]) * S) + 2 * pad + 40
im = Image.new('RGB', (W, H), (24, 27, 33)); g = ImageDraw.Draw(im)
P = lambda p: (pad + (p[0] - mn[0]) * S, pad + 40 + (mx[1] - p[1]) * S)
for i in range(n):  # asphalt
    j = (i + 1) % n
    a, b = q[i] + nr[i] * w[i] / 2, q[i] - nr[i] * w[i] / 2
    a2, b2 = q[j] + nr[j] * w[j] / 2, q[j] - nr[j] * w[j] / 2
    g.polygon([P(a), P(a2), P(b2), P(b)], fill=(92, 94, 99))
def band(side, s0, s1, col, inner=0.0, width=1.0):
    sg = 1 if side == 'left' else -1
    for k in range(int(s0), int(s1)):
        i, j = k % n, (k + 1) % n
        pts = []
        for m in (i, j):
            pts.append(q[m] + sg * nr[m] * (w[m] / 2 - inner))
        for m in (j, i):
            pts.append(q[m] + sg * nr[m] * (w[m] / 2 - inner - width))
        cc = col(k) if callable(col) else col
        g.polygon([P(p) for p in pts], fill=cc)
for kb in T['kerbs']:
    band(kb['side'], kb['s0'], kb['s1'], lambda k: (0, 150, 80) if k % 2 else (235, 235, 235), 0, 1.0)
for y in T['yellow_paint']:
    band(y['side'], y['s'] - 1.5, y['s'] + 1.5, (240, 200, 0), 1.0, 2.0)
for ld in T['ladders']:
    band(ld['side'], ld['s0'], ld['s1'], lambda k: (230, 230, 230) if k % 3 == 0 else (110, 112, 118), 0.4, 3.2)
for side in ('left', 'right'):
    sg = 1 if side == 'left' else -1
    off = np.array(c['wall_' + side]); vis = c['wall_' + side + '_vis']; per = c['perim_' + side]
    for i in range(n):
        j = (i + 1) % n
        if not vis[i]: continue
        a = q[i] + sg * nr[i] * off[i]; b = q[j] + sg * nr[j] * off[j]
        g.line([P(a), P(b)], fill=(120, 190, 235) if per[i] else (225, 70, 90), width=3)
for t in T['tyres']:
    x, y = P(t[:2]); g.ellipse([x - 1.5, y - 1.5, x + 1.5, y + 1.5], fill=(240, 210, 0) if t[2] else (10, 10, 10))
for p in T['light_poles']:
    x, y = P(p); g.ellipse([x - 3, y - 3, x + 3, y + 3], fill=(255, 250, 200))
for b in T['bumps']:
    i = int(b['s']) % n; x, y = P(q[i]); g.rectangle([x - 3, y - 3, x + 3, y + 3], outline=(255, 120, 0), width=2)
# start/finish
a = q[0] + nr[0] * w[0] / 2; b = q[0] - nr[0] * w[0] / 2
g.line([P(a), P(b)], fill=(255, 255, 255), width=5)
try:
    f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 18)
    fs = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 14)
except Exception:
    f = fs = ImageFont.load_default()
for t in T['turns']:
    i = int(t['s_apex']) % n
    sg = 1 if t['dir'] == 'L' else -1          # label on the inside of the corner
    p = q[i] + sg * nr[i] * (w[i] / 2 + 6)
    x, y = P(p); g.text((x, y), t['name'], fill=(255, 255, 255), font=f, anchor='mm')
x, y = P(q[0] + nr[0] * (w[0] / 2 + 6)); g.text((x, y), 'S/F', fill=(255, 255, 255), font=f, anchor='mm')
i = 20; x, y = P(q[i]); x2, y2 = P(q[i] + d[i] * 12); g.line([x, y, x2, y2], fill=(255, 255, 255), width=3)
g.text((pad, 12), f"JCC Karting replica  |  {T['length']:.0f} m  |  anticlockwise  |  red = separator wall, blue = perimeter fence, black = tyres, orange squares = bumps",
       fill=(220, 220, 220), font=fs)
im.save(os.path.join(ROOT, 'analysis/track_map.png'))
print(im.size)
