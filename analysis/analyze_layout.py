import math, sys
import numpy as np
sys.path.insert(0, __import__('os').path.dirname(__file__))
from layout_trace import PTS

def resample(pts, step):
    p = np.array(pts + [pts[0]], float); p[:, 1] *= -1  # y up
    seg = np.linalg.norm(np.diff(p, axis=0), axis=1); s = np.r_[0, np.cumsum(seg)]
    t = np.arange(0, s[-1], step)
    return np.c_[np.interp(t, s, p[:, 0]), np.interp(t, s, p[:, 1])], s[-1]

def turns(pts, reverse=False, step=0.5):
    q, L = resample(pts[::-1] if reverse else pts, step)
    d = np.diff(np.vstack([q, q[:1]]), axis=0)
    h = np.unwrap(np.arctan2(d[:, 1], d[:, 0]))
    dh = np.diff(np.r_[h, h[0] + (h[-1] - h[0]) // (2 * np.pi) * 0]); dh = np.diff(np.r_[h, h[0]])
    dh = (dh + np.pi) % (2 * np.pi) - np.pi
    k = np.convolve(dh, np.ones(9) / 9, mode='same')  # smooth
    out = []; cur = None
    for i, v in enumerate(k):
        sgn = 0 if abs(v) < 0.012 else (1 if v > 0 else -1)
        if sgn != (cur[0] if cur else 0):
            if cur and cur[0]: out.append(cur)
            cur = [sgn, i * step, 0.0] if sgn else None
        if cur: cur[2] += dh[i]
    if cur and cur[0]: out.append(cur)
    return L, [(('L' if s > 0 else 'R'), round(pos), round(math.degrees(a))) for s, pos, a in out if abs(math.degrees(a)) > 15]

for rev in (False, True):
    L, t = turns(PTS, rev)
    print('reverse' if rev else 'forward', 'length px', round(L), 'net', sum(a for _, _, a in t))
    print('  ', t)
