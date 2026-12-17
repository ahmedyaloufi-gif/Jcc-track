"""Build the JCC karting track replica data (track/jcc_track.json + track/jcc_track.js).

Inputs
  * analysis/layout_trace.py      - centreline traced from the official layout outline
  * analysis/data/yaw_onboard_lap.json - horizon optical flow of the 1:05.915 onboard lap

Everything is in metres: x = east, y = north, z = up. s = distance from the start/finish
line along the centreline in the driving direction (anticlockwise).
"""
import json, math, os, sys
sys.path.insert(0, os.path.dirname(__file__))
import numpy as np
from geometry import centerline, curvature
from align_video import align, LAP
from geometry import resample_closed
from lapsim import KART, lap_on
import footage_geometry

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

# ---- tunables (the evidence for each is in analysis/REPORT.md) -------------------------
TARGET_LENGTH = 1115.0     # m. From the X30 onboard: dash speeds x apex-to-apex times (footage_scale.py)
BASE_WIDTH = 9.0           # m. typical outdoor kart track
WIDE_WIDTH = 11.0          # m. top straight / top-right straight / V exit (grid & ladder markings)
MIN_WIDTH = 7.5
WALL_GAP_MIN = 0.6         # m between edge and wall when two sections share a wall
RUNOFF_STRAIGHT = 1.6      # m asphalt/kerb margin to the barrier
RUNOFF_CORNER_OUT = 3.5    # m on the outside of corners
STEP = 1.0                 # m sample spacing

# video timestamps (onboard lap, seconds) of features read off the footage
YELLOW_PAINT_T = [15.7, 27.8, 29.0, 59.5]   # painted yellow track-limit blocks
LADDER_T = [(45.6, 47.6, 'left'), (55.8, 57.6, 'left'), (62.0, 65.5, 'right')]  # grid-box ladders
DASH_T = [(8.8, 12.0, 0.0), (62.0, 65.5, -1.0)]  # dashed lane lines (bottom straight, main straight); offset m, left +


def rnd(a, n=2):
    return [round(float(x), n) for x in a]


def detect_turns(q, k, ks, v, tt, STEP, min_deg=25):
    n = len(q); s = np.arange(n) * STEP
    video_t_at_s = lambda x: float(tt[int(round(x / STEP)) % n])
    thr = 1 / 55.0
    sign = np.where(ks > thr, 1, np.where(ks < -thr, -1, 0))
    segs = []; i = 0
    start = int(np.argmin(np.abs(ks)))                    # begin scanning on a straight
    order = [(start + j) % n for j in range(n)]
    cur = None
    for j in order:
        sg = sign[j]
        if cur and sg == cur['sg']:
            cur['idx'].append(j); continue
        if cur and sg == 0:
            cur['gap'] = cur.get('gap', 0) + 1
            if cur['gap'] <= 6:
                cur['idx'].append(j); continue
        if cur:
            segs.append(cur)
        cur = {'sg': sg, 'idx': [j]} if sg else None
    if cur: segs.append(cur)
    turns = []
    for sgm in segs:
        ids = [j for j in sgm['idx'] if sign[j] == sgm['sg']]
        ang = math.degrees(sum(k[j] * STEP for j in sgm['idx']))
        if abs(ang) < min_deg: continue
        apex = max(ids, key=lambda j: abs(ks[j]))
        turns.append(dict(dir='L' if sgm['sg'] > 0 else 'R', s_in=s[sgm['idx'][0]], s_out=s[sgm['idx'][-1]],
                          s_apex=s[apex], angle=round(abs(ang)), r_min=round(1 / abs(ks[apex]), 1),
                          v_apex_kmh=round(float(v[apex]) * 3.6), t_video=round(video_t_at_s(s[apex]), 1), _ids=sgm['idx']))
    turns.sort(key=lambda t: t['s_apex'])
    for nr, t in enumerate(turns, 1):
        t['name'] = f'T{nr}'

    return turns


def main():
    _, L1 = centerline(1.0, STEP)
    scale = TARGET_LENGTH / L1
    al = align(os.path.join(HERE, 'data/yaw_onboard_lap.json'), scale, step=STEP)
    q, L, v, tt = al['q'], al['L'], al['v'], al['tt']
    n = len(q)
    i0 = int(round(al['s_start'] / STEP)) % n          # start/finish = where the lap video starts
    roll = lambda a: np.roll(a, -i0, axis=0)
    q, v = roll(q), roll(v)
    tt = (roll(tt) - tt[i0]) % LAP

    # ---- footage-first reshaping: every corner group turns by the angle measured on video ----
    k0 = curvature(q)
    k0s = np.convolve(np.r_[k0[-6:], k0, k0[:6]], np.ones(7) / 7, 'same')[6:-6]
    raw_turns = detect_turns(q, k0, k0s, v, tt, STEP)
    ids_of = {t['name']: t['_ids'] for t in raw_turns}
    q, geo_factors = footage_geometry.solve(q, ids_of); closure = geo_factors['terms']['closure_m']
    print('footage fit:', json.dumps(geo_factors['groups']), geo_factors['terms'])
    q, _ = resample_closed(q, STEP); q *= TARGET_LENGTH / len(q) / STEP
    q, _ = resample_closed(q, STEP)
    n = len(q)
    tsim, v = lap_on(q, STEP)
    tt = np.r_[0, np.cumsum(STEP / v)][:-1] * (LAP / tsim); v = v * (tsim / LAP)
    L = n * STEP
    s = np.arange(n) * STEP

    def s_at_video_t(t):
        return float(np.interp(t % LAP, tt, s, period=LAP))

    def video_t_at_s(x):
        i = int(round(x / STEP)) % n
        return float(tt[i])

    # ---- tangents, normals, curvature ----------------------------------------------------
    d = (np.roll(q, -1, 0) - np.roll(q, 1, 0)); d /= np.linalg.norm(d, axis=1)[:, None]
    nrm = np.c_[-d[:, 1], d[:, 0]]                      # left normal
    k = curvature(q)
    ks = np.convolve(np.r_[k[-6:], k, k[:6]], np.ones(7) / 7, 'same')[6:-6]

    # ---- clearance to other sections of the track --------------------------------------
    idx = np.arange(n)
    sep = np.abs(idx[:, None] - idx[None]); sep = np.minimum(sep, n - sep)
    D = np.linalg.norm(q[:, None] - q[None], axis=2)
    D[sep < 35] = 1e9
    near = D.argmin(1); clear = D.min(1)

    # ---- widths ---------------------------------------------------------------------------
    w = np.full(n, BASE_WIDTH)
    wide_ranges = []
    for (ta, tb, _) in LADDER_T:
        wide_ranges.append((s_at_video_t(ta) - 25, s_at_video_t(tb) + 15))
    wide_ranges.append((s_at_video_t(61.8), s_at_video_t(65.9) + 40))   # top straight + S/F
    for a, b in wide_ranges:
        for i in range(n):
            if (s[i] - a) % L <= (b - a) % L:
                w[i] = WIDE_WIDTH
    for _ in range(4):                                    # make room for shared walls
        lim = clear - w[near] / 2 - 2 * WALL_GAP_MIN - 0.6
        w = np.clip(np.minimum(w, 2 * lim), MIN_WIDTH, None)
        w = np.convolve(np.r_[w[-8:], w, w[:8]], np.ones(17) / 17, 'same')[8:-8]

    turns = detect_turns(q, k, ks, v, tt, STEP, min_deg=12)

    # ---- kerbs (green/white, inside of every corner; outside exit kerb on the big ones) ---
    kerbs = []
    for t in turns:
        ids = t['_ids']; side = 'left' if t['dir'] == 'L' else 'right'
        peak = max(abs(ks[j]) for j in ids)
        core = [j for j in ids if abs(ks[j]) > 0.45 * peak]
        a, b = s[core[0]] - 3, s[core[-1]] + 3
        kerbs.append(dict(side=side, s0=round(a, 1), s1=round(b, 1), turn=t['name'], kind='apex'))
        if t['angle'] >= 80:
            ex = s[core[-1]]
            kerbs.append(dict(side='right' if side == 'left' else 'left', s0=round(ex - 4, 1), s1=round(ex + 14, 1),
                              turn=t['name'], kind='exit'))

    # ---- walls ----------------------------------------------------------------------------
    walls = {}
    for side, sg in (('left', 1), ('right', -1)):
        outside = (np.sign(ks) == -sg) & (np.abs(ks) > 1 / 70)
        run = np.where(outside, RUNOFF_CORNER_OUT, RUNOFF_STRAIGHT)
        run = np.convolve(np.r_[run[-10:], run, run[:10]], np.ones(21) / 21, 'same')[10:-10]
        off = w / 2 + run
        pts = q + sg * nrm * off[:, None]
        # pull walls back so two neighbouring sections share one wall in the middle
        for it in range(40):
            dd = np.linalg.norm(pts[:, None] - q[None], axis=2)
            dd[sep < 35] = 1e9
            jn = dd.argmin(1)
            other_edge = dd.min(1) - w[jn] / 2
            own = off - w / 2
            bad = other_edge < own - 0.05
            if not bad.any(): break
            off = np.where(bad, np.maximum(w / 2 + WALL_GAP_MIN, off - 0.25), off)
            pts = q + sg * nrm * off[:, None]
        off = np.convolve(np.r_[off[-3:], off, off[:3]], np.ones(7) / 7, 'same')[3:-3]
        pts = q + sg * nrm * off[:, None]
        # perimeter (outer fence) = nothing but open ground behind the wall for 35 m
        perim = np.ones(n, bool)
        for dist in range(2, 36, 2):
            probe = pts + sg * nrm * dist
            dd = np.linalg.norm(probe[:, None] - q[None], axis=2)
            dd[sep < 20] = 1e9
            perim &= dd.min(1) > (w[dd.argmin(1)] / 2 + 1.0)
        walls[side] = dict(off=off, pts=pts, perim=perim)
    # hide duplicated shared walls (keep the first one encountered)
    vis = {sd: np.ones(n, bool) for sd in walls}
    allp = np.vstack([walls['left']['pts'], walls['right']['pts']])
    owner = np.r_[idx, idx]
    for si, sd in enumerate(('left', 'right')):
        P = walls[sd]['pts']
        dd = np.linalg.norm(P[:, None] - allp[None], axis=2)
        sp = np.abs(idx[:, None] - owner[None]); sp = np.minimum(sp, n - sp)
        dd[sp < 35] = 1e9
        selfrank = si * n + idx
        earlier = np.arange(2 * n)[None] < selfrank[:, None]
        vis[sd] = ~((dd < 1.2) & earlier).any(1)

    # ---- tyre barriers on the outside of corners -----------------------------------------
    tyres = []
    for t in turns:
        side = 'right' if t['dir'] == 'L' else 'left'
        sg = 1 if side == 'left' else -1
        a = t['s_apex'] - 8; b = t['s_out'] + 12
        x = a
        while x < b:
            i = int(round(x / STEP)) % n
            o = walls[side]['off'][i] - 0.45
            if o - w[i] / 2 > 1.0:
                p = q[i] + sg * nrm[i] * o
                tyres.append(rnd(p, 2) + [1 if (len(tyres) % 9 == 0 and t['angle'] > 120) else 0])
            x += 0.62

    # ---- painted markings --------------------------------------------------------------
    yellow = []
    for tv in YELLOW_PAINT_T:
        sx = s_at_video_t(tv)
        tn = min(turns, key=lambda t: min(abs(t['s_apex'] - sx), L - abs(t['s_apex'] - sx)))
        yellow.append(dict(s=round(sx, 1), side='left' if tn['dir'] == 'L' else 'right', t_video=tv))
    ladders = [dict(s0=round(s_at_video_t(a), 1), s1=round(s_at_video_t(b), 1), side=sd, t_video=[a, b])
               for a, b, sd in LADDER_T]
    dashes = [dict(s0=round(s_at_video_t(a), 1), s1=round(s_at_video_t(b), 1), offset=o, t_video=[a, b]) for a, b, o in DASH_T]

    # ---- bumps: camera pitch jolts confirmed by 2+ independent laps (bumps_multi.py) ----
    bumps = []
    for bb in json.load(open(os.path.join(HERE, 'data/bumps_footage.json')))['bumps']:
        sx = bb['frac'] * L
        on_kerb = any((sx - k_['s0']) % L <= (k_['s1'] - k_['s0']) % L + 2 for k_ in kerbs)
        bumps.append(dict(s=round(sx, 1), height=round(float(np.clip(0.012 * bb['strength'], 0.008, 0.04)), 3),
                          kind='kerb strike' if on_kerb else 'surface bump', seen_in=bb['seen_in']))
    # ---- light poles, landmarks -----------------------------------------------------------
    poles = []
    for sd, sg in (('left', 1), ('right', -1)):
        P = walls[sd]
        last = -1e9
        for i in range(n):
            if P['perim'][i] and vis[sd][i] and s[i] - last > 42:
                p = P['pts'][i] + sg * nrm[i] * 3.0
                poles.append(rnd(p, 1)); last = s[i]
    xmin, ymin = q.min(0); xmax, ymax = q.max(0)
    top_y = float(q[0, 1])
    landmarks = [
        dict(kind='tower', name='Race control building', x=round(xmin - 140, 1), y=round(top_y - 5, 1), w=34, d=18, h=26),
        dict(kind='sculpture', name='Orange landmark sculpture', x=round(xmin - 60, 1), y=round(ymin - 95, 1), h=22),
        dict(kind='caravan', name='Paddock trailers', x=round(xmin - 35, 1), y=round(top_y + 22, 1)),
        dict(kind='beacon', name='Magenta light tower (X30 onboard)', x=round(xmin - 85, 1), y=round(top_y - 45, 1), h=16),
        dict(kind='sign', name='Green lit sign (X30 onboard)', x=round(xmin - 70, 1), y=round(top_y + 8, 1), h=7),
        dict(kind='caravan', name='Paddock trailers', x=round(xmin - 50, 1), y=round(top_y + 26, 1)),
    ]

    track = dict(
        name='JCC Karting - Jeddah Corniche Circuit (replica)',
        units='metres; x east, y north, z up; s from start/finish in driving direction',
        direction='anticlockwise',
        length=round(L, 1),
        reference_lap=dict(time=LAP, source='onboard video #1 (1:05.915 fastest lap)'),
        evidence=dict(scale_m_per_layout_px=round(scale, 4), yaw_corr_anticlockwise=round(al['corr'], 3),
                      footage_corner_groups=geo_factors, sketch_reshape_closure_m=round(closure, 1),
                      camera_yaw_smoothing_s=al['smooth_s']),
        centerline=dict(step=STEP, x=rnd(q[:, 0]), y=rnd(q[:, 1]), width=rnd(w), ref_speed=rnd(v, 2),
                        ref_time=rnd(tt, 3), wall_left=rnd(walls['left']['off']), wall_right=rnd(walls['right']['off']),
                        wall_left_vis=[int(b) for b in vis['left']], wall_right_vis=[int(b) for b in vis['right']],
                        perim_left=[int(b) for b in walls['left']['perim']], perim_right=[int(b) for b in walls['right']['perim']]),
        turns=[{kk: (round(vv, 1) if isinstance(vv, float) else vv) for kk, vv in t.items() if kk != '_ids'} for t in turns],
        kerbs=kerbs, yellow_paint=yellow, ladders=ladders, dashes=dashes, bumps=bumps,
        tyres=tyres, light_poles=poles, landmarks=landmarks,
    )
    os.makedirs(os.path.join(ROOT, 'track'), exist_ok=True)
    js = json.dumps(track, separators=(',', ':'))
    open(os.path.join(ROOT, 'track/jcc_track.json'), 'w').write(js)
    open(os.path.join(ROOT, 'track/jcc_track.js'), 'w').write('window.JCC_TRACK=' + js + ';\n')
    print(f"length {L:.0f} m, scale {scale:.3f} m/px, corr {al['corr']:.3f}, width {w.min():.1f}-{w.max():.1f} m")
    for t in turns:
        print(f"  {t['name']:>4} {t['dir']} {t['angle']:4d} deg  s={t['s_apex']:6.0f}  Rmin {t['r_min']:5.1f} m  "
              f"~{t['v_apex_kmh']} km/h  video {t['t_video']:5.1f}s")
    print('kerbs', len(kerbs), 'tyres', len(tyres), 'poles', len(poles), 'bumps', [(b['s'], b['kind']) for b in bumps])
    print('ladders', ladders); print('yellow', yellow)


if __name__ == '__main__':
    main()
