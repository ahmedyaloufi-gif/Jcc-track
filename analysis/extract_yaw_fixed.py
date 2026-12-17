"""Heading-rate extraction for a camera rigidly fixed to the kart (e.g. the X30 onboard).
Half-resolution, deep pyramid and a forward-backward consistency check, so fast rotation in
hairpins is not under-read. Output: per-frame horizontal shift (px at full res) of the
horizon band. Usage: python extract_yaw_fixed.py VIDEO out.json X0 X1 Y0 Y1"""
import cv2, numpy as np, sys, json
path, out, x0, x1, y0, y1 = sys.argv[1], sys.argv[2], *map(int, sys.argv[3:7])
S = 0.5
cap = cv2.VideoCapture(path); prev = None; res = []; i = 0
lk = dict(winSize=(31, 31), maxLevel=5, criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 40, 0.01))
while True:
    ok, f = cap.read()
    if not ok: break
    g = cv2.cvtColor(f[y0:y1, x0:x1], cv2.COLOR_BGR2GRAY)
    g = cv2.resize(g, None, fx=S, fy=S, interpolation=cv2.INTER_AREA)
    if prev is not None:
        p = cv2.goodFeaturesToTrack(prev, 400, 0.005, 4)
        dx = float('nan'); n = 0
        if p is not None:
            q, st, _ = cv2.calcOpticalFlowPyrLK(prev, g, p, None, **lk)
            pb, st2, _ = cv2.calcOpticalFlowPyrLK(g, prev, q, None, **lk)
            good = (st[:, 0] == 1) & (st2[:, 0] == 1) & (np.linalg.norm((pb - p)[:, 0], axis=1) < 1.0)
            d = (q - p)[good][:, 0]
            if len(d) > 6:
                med = np.median(d[:, 0]); keep = np.abs(d[:, 0] - med) < 3
                dx = float(np.mean(d[keep, 0])) / S; n = int(keep.sum())
        res.append((i, dx, n))
    prev = g; i += 1
r = np.array(res); bad = np.isnan(r[:, 1]); r[bad, 1] = np.interp(np.flatnonzero(bad), np.flatnonzero(~bad), r[~bad, 1])
json.dump(r.tolist(), open(out, 'w')); print(len(r), 'frames,', int(bad.sum()), 'interpolated')
