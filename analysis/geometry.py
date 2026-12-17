"""Shared geometry helpers: smooth the traced layout into a driving centerline."""
import numpy as np
from layout_trace import PTS


def smooth_closed(pts, it=3):
    p = np.asarray(pts, float)
    for _ in range(it):
        q = np.roll(p, -1, axis=0)
        r = np.empty((2 * len(p), 2))
        r[0::2] = 0.75 * p + 0.25 * q
        r[1::2] = 0.25 * p + 0.75 * q
        p = r
    return p


def resample_closed(p, step):
    c = np.vstack([p, p[:1]])
    seg = np.linalg.norm(np.diff(c, axis=0), axis=1)
    s = np.r_[0, np.cumsum(seg)]
    n = int(s[-1] // step)
    t = np.linspace(0, s[-1], n, endpoint=False)
    return np.c_[np.interp(t, s, c[:, 0]), np.interp(t, s, c[:, 1])], s[-1]


def centerline(scale, step=1.0, anticlockwise=True, smooth_it=3):
    """Return (N,2) metres, x east, y north, in driving order, and total length."""
    p = np.asarray(PTS, float)
    p[:, 1] *= -1               # image y-down -> north-up
    p *= scale
    if anticlockwise:
        p = p[::-1]
    p = smooth_closed(p, smooth_it)
    q, L = resample_closed(p, step)
    return q, L


def curvature(q):
    d1 = (np.roll(q, -1, 0) - np.roll(q, 1, 0)) / 2
    d2 = np.roll(q, -1, 0) - 2 * q + np.roll(q, 1, 0)
    num = d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]
    den = np.maximum(np.linalg.norm(d1, axis=1) ** 3, 1e-9)
    return num / den   # signed, + = left
