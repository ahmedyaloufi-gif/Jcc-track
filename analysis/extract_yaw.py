import cv2, numpy as np, sys, json
path, out, x0, x1, y0, y1 = sys.argv[1], sys.argv[2], *map(int, sys.argv[3:7])
cap = cv2.VideoCapture(path)
prev = None; res = []
i = 0
while True:
    ok, f = cap.read()
    if not ok: break
    g = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)[y0:y1, x0:x1]
    if prev is not None:
        p = cv2.goodFeaturesToTrack(prev, 300, 0.01, 6)
        dx = 0.0; dy = 0.0; n = 0
        if p is not None:
            q, st, err = cv2.calcOpticalFlowPyrLK(prev, g, p, None, winSize=(21, 21), maxLevel=3)
            d = (q - p)[st[:, 0] == 1][:, 0]
            if len(d) > 5:
                dx = float(np.median(d[:, 0])); dy = float(np.median(d[:, 1])); n = len(d)
        res.append((i, dx, dy, n))
    prev = g; i += 1
json.dump(res, open(out, 'w'))
print(len(res))
