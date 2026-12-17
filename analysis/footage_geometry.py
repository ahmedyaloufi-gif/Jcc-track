"""Re-shape the centreline so each corner group turns by the angle measured in the footage.

The dusk IAME X30 onboard (camera fixed to the kart, good light) is the reference: its heading
trace, calibrated so the lap is 360 deg, gives the angle of every corner group (lobe_angles.py).
The sketch-derived centreline only supplies the shape *within* each corner and the spacing,
which the timing checks confirmed. Each group's curvature is scaled to hit the footage angle,
the path is re-integrated and the loop closed."""
import json, os
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
# corner groups in driving order (turn names as numbered from the start/finish line)
GROUPS = [('T1', 'T2'), ('T3',), ('T4',), ('T5', 'T6'), ('T7', 'T8'), ('T9', 'T10'), ('T11',),
          ('T12', 'T13'), ('T14',), ('T15',)]
# heading change per group from the dusk X30 lap (lobe_angles.py data/motion_x30_dusk.json 2.5 51.8);
# the -18 deg lobe at the start of that lap is the tail of T14 and is added to it.
FOOTAGE_DEG = [183, 202, -201, 34, -88, 124, -22, 235, -168, 67]


def heading_closure(target):
    t = np.array(target, float)
    err = t.sum() - 360.0                          # spread the small residual over all groups by size
    return t - err * np.abs(t) / np.abs(t).sum()


def apply(q, turns, ids_of):
    """q: (N,2) centreline from S/F, 1 m spacing; turns: list with 'name'; ids_of[name] -> indices."""
    n = len(q)
    d = np.diff(np.vstack([q, q[:1]]), axis=0)
    ds = np.linalg.norm(d, axis=1)
    psi = np.unwrap(np.arctan2(d[:, 1], d[:, 0]))
    dpsi = np.diff(np.r_[psi, psi[0] + 2 * np.pi])
    target = heading_closure(FOOTAGE_DEG)
    factors = {}
    new = dpsi.copy()
    for g, tdeg in zip(GROUPS, target):
        idx = sorted(set(i for nm in g for i in ids_of[nm]))
        cur = np.degrees(dpsi[idx].sum())
        f = tdeg / cur
        new[idx] = dpsi[idx] * f
        factors['+'.join(g)] = dict(sketch=round(float(cur)), footage=round(float(tdeg)), factor=round(float(f), 3))
    # any heading residual outside the groups (straights) keeps the total at exactly 360
    rest = np.setdiff1d(np.arange(n), [i for g in GROUPS for nm in g for i in ids_of[nm]])
    resid = 2 * np.pi - new.sum()
    new[rest] += resid / max(1, len(rest))
    psi2 = psi[0] + np.r_[0, np.cumsum(new)[:-1]]
    p = np.cumsum(np.c_[ds * np.cos(psi2), ds * np.sin(psi2)], axis=0)
    p = np.vstack([[0, 0], p[:-1]])
    end = p[-1] + ds[-1] * np.array([np.cos(psi2[-1]), np.sin(psi2[-1])])
    err = end - p[0]
    s = np.r_[0, np.cumsum(ds)[:-1]] / ds.sum()
    p = p - s[:, None] * err[None]               # close the loop
    p += q[0] - p[0]
    return p, factors, float(np.linalg.norm(err))


# --------------------------------------------------------------------------------------------
# Joint fit: corner angles (footage) + straight lengths (timing) + closure + no overlaps.
SIGMA_ANGLE = 0.12      # relative; night vs dusk laps disagree by ~25 %, dusk is the better one
SIGMA_LEN = 0.08        # straight lengths: corner timing matched to +-0.25 s in two full laps
MIN_SEP = 12.0          # m, centre-to-centre between sections that are not neighbours


def _segments(n, groups_idx):
    lab = -np.ones(n, int)
    for g, idx in enumerate(groups_idx): lab[idx] = g
    seg = -np.ones(n, int); j = -1
    start = int(np.flatnonzero(lab >= 0)[0])
    for k in range(n):
        i = (start + k) % n
        if lab[i] < 0:
            if lab[(i - 1) % n] >= 0: j += 1
            seg[i] = j
    return lab, seg, j + 1


def _build(q0, dpsi, ds, lab, seg, af, lf):
    new = dpsi.copy(); dd = ds.copy()
    m = lab >= 0; new[m] = dpsi[m] * af[lab[m]]
    s_ = seg >= 0; dd[s_] = ds[s_] * lf[seg[s_]]
    psi = np.r_[0, np.cumsum(new)[:-1]]
    p = np.cumsum(np.c_[dd * np.cos(psi), dd * np.sin(psi)], axis=0)
    p = np.vstack([[0, 0], p[:-1]])
    end = p[-1] + dd[-1] * np.array([np.cos(psi[-1]), np.sin(psi[-1])])
    return p, end - p[0], new.sum()


def solve(q, ids_of):
    from scipy.optimize import minimize
    n = len(q)
    d = np.diff(np.vstack([q, q[:1]]), axis=0); ds = np.linalg.norm(d, axis=1)
    psi = np.unwrap(np.arctan2(d[:, 1], d[:, 0])); dpsi = np.diff(np.r_[psi, psi[0] + 2 * np.pi])
    groups_idx = [np.array(sorted(set(i for nm in g for i in ids_of[nm]))) for g in GROUPS]
    lab, seg, nseg = _segments(n, groups_idx)
    sk = np.array([np.degrees(dpsi[idx].sum()) for idx in groups_idx])
    tgt = heading_closure(FOOTAGE_DEG)
    sub = np.arange(0, n, 4); ii = np.arange(len(sub))
    sep = np.abs(ii[:, None] - ii[None]); sep = np.minimum(sep, len(sub) - sep) * 4
    far = sep > 45

    lam = [0.0]

    def cost(x, detail=False):
        af, lf = x[:len(GROUPS)], x[len(GROUPS):]
        p, err, tot = _build(q, dpsi, ds, lab, seg, af, lf)
        ang = sk * af
        tg = sk + lam[0] * (tgt - sk)
        ca = (((ang - tg) / (SIGMA_ANGLE * np.abs(tg) + 5)) ** 2).sum()
        cl = ((lf - 1) / SIGMA_LEN) ** 2
        cp = ((af - 1) / 0.6) ** 2                                    # weak pull to the sketch
        cc = (np.linalg.norm(err) / 1.5) ** 2 + (np.degrees(tot - 2 * np.pi) / 1.0) ** 2
        P = p[sub]; D = np.linalg.norm(P[:, None] - P[None], axis=2)
        ov = np.clip(MIN_SEP - D[far], 0, None); co = (ov ** 2).sum() * 200
        if detail: return dict(angle=ca, length=cl.sum(), prior=cp.sum(), closure=cc, overlap=co,
                               closure_m=float(np.linalg.norm(err)), min_sep=float(D[far].min()))
        return ca + cl.sum() + cp.sum() + cc + co

    # continuation: start from the sketch (valid, no overlaps) and walk the corner targets to the
    # footage values, so the shape can never pass through itself on the way
    x = np.r_[np.ones(len(GROUPS)), np.ones(nseg)]
    bounds = [(0.2, 1.6)] * len(GROUPS) + [(0.6, 1.5)] * nseg
    for l in (0.25, 0.5, 0.75, 1.0):
        lam[0] = l
        best = minimize(cost, x, method='L-BFGS-B', bounds=bounds, options=dict(maxiter=400, maxfun=20000))
        x = best.x
        d_ = cost(x, True)
        print(f'  lambda {l:.2f}: angle {d_["angle"]:.1f} len {d_["length"]:.1f} overlap {d_["overlap"]:.2f} min_sep {d_["min_sep"]:.1f} m closure {d_["closure_m"]:.1f} m')
    af, lf = best.x[:len(GROUPS)], best.x[len(GROUPS):]
    p, err, _ = _build(q, dpsi, ds, lab, seg, af, lf)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]; s /= s[-1] + np.linalg.norm(err) * 0 + 1e-9
    p = p - s[:, None] * err[None]
    # rigid best-fit (rotation + translation, no scaling) back onto the original site orientation,
    # so landmarks seen in the footage keep their bearings
    m = min(len(p), len(q)); A, Bm = q[:m], p[:m]
    ca, cb = A.mean(0), Bm.mean(0); U, _, Vt = np.linalg.svd((Bm - cb).T @ (A - ca)); Rm = U @ Vt
    if np.linalg.det(Rm) < 0: U[:, -1] *= -1; Rm = U @ Vt
    p = (p - cb) @ Rm + ca
    report = dict(groups={'+'.join(g): dict(sketch=round(float(a)), footage=round(float(t)), fitted=round(float(a * f)))
                          for g, a, t, f in zip(GROUPS, sk, tgt, af)},
                  straight_length_factors=[round(float(v), 3) for v in lf], terms=cost(best.x, True))
    return p, report
