"""Per-frame heading rate and ground speed proxy for a camera fixed to the kart.
  yaw: median horizontal flow of a horizon band (distant features)  -> px/frame
  gnd: median vertical flow of road-texture patches (daylight only)   -> px/frame, proportional to speed
Half resolution, deep pyramid, forward-backward checked LK.
Usage: python extract_motion.py VIDEO out.json "x0,x1,y0,y1" ["x0,x1,y0,y1;x0,x1,y0,y1"]"""
import cv2, numpy as np, sys, json
path, out = sys.argv[1], sys.argv[2]
yb = list(map(int, sys.argv[3].split(',')))
gb = [list(map(int, p.split(','))) for p in sys.argv[4].split(';')] if len(sys.argv) > 4 else []
S = 0.5
lk = dict(winSize=(31, 31), maxLevel=5, criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 40, 0.01))
clahe = cv2.createCLAHE(2.0, (8, 8))


def flow(a, b, n=300):
    p = cv2.goodFeaturesToTrack(a, n, 0.005, 4)
    if p is None: return None
    q, st, _ = cv2.calcOpticalFlowPyrLK(a, b, p, None, **lk)
    pb, st2, _ = cv2.calcOpticalFlowPyrLK(b, a, q, None, **lk)
    ok = (st[:, 0] == 1) & (st2[:, 0] == 1) & (np.linalg.norm((pb - p)[:, 0], axis=1) < 1.0)
    d = (q - p)[ok][:, 0]
    return d / S if len(d) > 6 else None


cap = cv2.VideoCapture(path); prev = None; res = []; i = 0
while True:
    okf, f = cap.read()
    if not okf: break
    g = clahe.apply(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY))
    g = cv2.resize(g, None, fx=S, fy=S, interpolation=cv2.INTER_AREA)
    if prev is not None:
        x0, x1, y0, y1 = [int(v * S) for v in yb]
        d = flow(prev[y0:y1, x0:x1], g[y0:y1, x0:x1])
        yaw = float(np.median(d[:, 0])) if d is not None else float('nan')
        gs = []
        for x0, x1, y0, y1 in gb:
            x0, x1, y0, y1 = [int(v * S) for v in (x0, x1, y0, y1)]
            d = flow(prev[y0:y1, x0:x1], g[y0:y1, x0:x1], 200)
            if d is not None: gs.append(float(np.median(d[:, 1])))
        res.append((i, yaw, float(np.mean(gs)) if gs else float('nan')))
    prev = g; i += 1
r = np.array(res, float)
for c in (1, 2):
    bad = np.isnan(r[:, c])
    if bad.all(): continue
    r[bad, c] = np.interp(np.flatnonzero(bad), np.flatnonzero(~bad), r[~bad, c])
json.dump(r.tolist(), open(out, 'w')); print(path.split('/')[-1], len(r), 'frames')
