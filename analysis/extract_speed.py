"""NOTE: tried on the X30 night onboard and found unreliable (motion blur on straights, rotation
in corners); kept for daylight footage. Relative forward speed from road-surface optical flow (fixed onboard camera).
Tracks features in two road patches either side of the kart; the median downward image
speed of road texture is proportional to forward speed on a flat track.
Usage: python extract_speed.py VIDEO out.json"""
import cv2, numpy as np, sys, json
path, out = sys.argv[1], sys.argv[2]
PATCHES = [(10, 230, 610, 720), (490, 710, 610, 720)]   # x0,x1,y0,y1 (720x1280 letterboxed frame)
cap = cv2.VideoCapture(path); prev = None; res = []; i = 0
while True:
    ok, f = cap.read()
    if not ok: break
    g = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)
    g = cv2.createCLAHE(3.0, (8, 8)).apply(g)
    if prev is not None:
        mags = []
        for x0, x1, y0, y1 in PATCHES:
            a, b = prev[y0:y1, x0:x1], g[y0:y1, x0:x1]
            p = cv2.goodFeaturesToTrack(a, 150, 0.005, 4)
            if p is None: continue
            q, st, _ = cv2.calcOpticalFlowPyrLK(a, b, p, None, winSize=(25, 25), maxLevel=4)
            d = (q - p)[st[:, 0] == 1][:, 0]
            if len(d) > 4: mags.append(float(np.median(np.hypot(d[:, 0], d[:, 1]))))
        res.append((i, float(np.mean(mags)) if mags else float('nan')))
    prev = g; i += 1
json.dump(res, open(out, 'w')); print(len(res))
