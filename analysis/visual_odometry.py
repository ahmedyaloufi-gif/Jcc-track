"""Monocular visual odometry for a kart-fixed camera: per-step camera rotation from the
essential matrix (RANSAC), so translation parallax (walls passing close by) is separated from
turning. Focal length is self-calibrated so that one lap integrates to exactly 360 deg.
Usage: python visual_odometry.py VIDEO out.json STEP "mask_x0,x1,y0,y1;..." [f_px_fullres]"""
import cv2, numpy as np, sys, json
path, out, step = sys.argv[1], sys.argv[2], int(sys.argv[3])
masks = [list(map(int, m.split(','))) for m in sys.argv[4].split(';')] if len(sys.argv) > 4 and sys.argv[4] else []
F = float(sys.argv[5]) if len(sys.argv) > 5 else None
S = 0.5
cap = cv2.VideoCapture(path)
W = int(cap.get(3) * S); H = int(cap.get(4) * S)
mask = np.full((H, W), 255, np.uint8)
for x0, x1, y0, y1 in masks: mask[int(y0 * S):int(y1 * S), int(x0 * S):int(x1 * S)] = 0
frames = []; i = 0
while True:
    ok, f = cap.read()
    if not ok: break
    if i % step == 0:
        frames.append((i, cv2.resize(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY), (W, H), interpolation=cv2.INTER_AREA)))
    i += 1
lk = dict(winSize=(25, 25), maxLevel=4, criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 30, 0.01))
tracks = []
for (ia, a), (ib, b) in zip(frames, frames[1:]):
    p = cv2.goodFeaturesToTrack(a, 600, 0.004, 5, mask=mask)
    rec = dict(i=ia, p0=None, p1=None)
    if p is not None:
        q, st, _ = cv2.calcOpticalFlowPyrLK(a, b, p, None, **lk)
        pb, st2, _ = cv2.calcOpticalFlowPyrLK(b, a, q, None, **lk)
        ok = (st[:, 0] == 1) & (st2[:, 0] == 1) & (np.linalg.norm((pb - p)[:, 0], axis=1) < 0.8)
        rec['p0'] = p[ok][:, 0]; rec['p1'] = q[ok][:, 0]
    tracks.append(rec)


def run(f):
    pp = (W / 2, H / 2); yaws = []; ninl = []
    for r in tracks:
        y = 0.0; n = 0
        if r['p0'] is not None and len(r['p0']) > 12:
            E, inl = cv2.findEssentialMat(r['p0'], r['p1'], focal=f, pp=pp, method=cv2.RANSAC, prob=0.999, threshold=0.8)
            if E is not None and E.shape == (3, 3):
                _, R, t, inl2 = cv2.recoverPose(E, r['p0'], r['p1'], focal=f, pp=pp, mask=inl)
                y = float(np.arctan2(R[0, 2], R[2, 2])); n = int(inl2.sum() / 255) if inl2.max() > 1 else int(inl2.sum())
        yaws.append(y); ninl.append(n)
    return np.array(yaws), np.array(ninl)


cands = [F * S] if F else [W * x for x in (0.35, 0.45, 0.55, 0.7)]
res = {}
for f in cands:
    y, n = run(f)
    res[f] = y
    print(f'f={f / S:.0f}px(full)  total yaw {np.degrees(y.sum()):7.1f} deg over video  median inliers {int(np.median(n))}')
f = cands[0] if F else cands[len(cands) // 2]
json.dump(dict(step=step, frames=[r['i'] for r in tracks], f_full={str(k / S): v.tolist() for k, v in res.items()}), open(out, 'w'))
