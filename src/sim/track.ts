import { clamp, smooth } from '../util';
import { TYRE } from './constants';

/**
 * The circuit. Everything is flat (y = 0), which lets one mirrored render serve
 * as the reflection for the whole lap. Conventions: s runs along the lap from
 * the finish line, n is the sideways offset and is positive to the LEFT,
 * curvature is positive in left-hand corners.
 */
export const HALF_WIDTH = 6.5;
export const KERB_WIDTH = 1.3;

// Corner points (x, z) with the fillet radius of each corner.
const CORNERS: [number, number, number][] = [
  [500, 0, 170],    // fast sweep
  [600, 380, 24],   // hairpin
  [330, 190, 55],   // left
  [60, 330, 70],    // right
  [-200, 230, 160], // kink
  [-480, 250, 60],
  [-540, 0, 50],    // on to the pit straight
];
const FINISH_X = 100;

export interface Track {
  count: number;
  length: number;
  x: Float64Array; z: Float64Array;
  tx: Float64Array; tz: Float64Array;
  k: Float64Array;
  barL: Float64Array; barR: Float64Array;
  kerbL: Float64Array; kerbR: Float64Array;
  greenL: Float64Array; greenR: Float64Array;
  gravelL: Float64Array; gravelR: Float64Array;
  pit: Float64Array;
  line: Float64Array;
  speed: Float64Array;
}

const wrapIndex = (i: number, n: number) => ((i % n) + n) % n;

function centreline() {
  const n = CORNERS.length;
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const [px, pz] = CORNERS[(i + n - 1) % n], [cx, cz, r] = CORNERS[i], [qx, qz] = CORNERS[(i + 1) % n];
    const la = Math.hypot(cx - px, cz - pz), lb = Math.hypot(qx - cx, qz - cz);
    const ax = (cx - px) / la, az = (cz - pz) / la, bx = (qx - cx) / lb, bz = (qz - cz) / lb;
    const cross = ax * bz - az * bx;
    const turn = Math.atan2(cross, ax * bx + az * bz);
    const cut = r * Math.tan(Math.abs(turn) / 2), side = Math.sign(turn);
    const sx = cx - ax * cut, sz = cz - az * cut;
    const ox = sx - az * r * side, oz = sz + ax * r * side; // arc centre
    const steps = Math.ceil((Math.abs(turn) * r) / 0.5);
    for (let j = 0; j <= steps; j++) {
      const t = (turn * j) / steps, c = Math.cos(t), s = Math.sin(t);
      const dx = sx - ox, dz = sz - oz;
      pts.push([ox + dx * c - dz * s, oz + dx * s + dz * c]);
    }
  }
  return pts;
}

function resample(pts: [number, number][], count: number) {
  const n = pts.length, acc = [0];
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    acc.push(acc[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = acc[n], out: [number, number][] = [];
  let j = 0;
  for (let i = 0; i < count; i++) {
    const d = (total * i) / count;
    while (acc[j + 1] < d) j++;
    const f = (d - acc[j]) / Math.max(1e-9, acc[j + 1] - acc[j]), a = pts[j], b = pts[(j + 1) % n];
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }
  return { pts: out, total };
}

function blur(a: Float64Array, radius: number) {
  const n = a.length, out = new Float64Array(n);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) sum += a[wrapIndex(i, n)];
  for (let i = 0; i < n; i++) {
    out[i] = sum / (radius * 2 + 1);
    sum += a[wrapIndex(i + radius + 1, n)] - a[wrapIndex(i - radius, n)];
  }
  return out;
}

export function buildTrack(): Track {
  const raw = resample(centreline(), 3000);
  // Gaussian-ish smoothing (three box blurs) turns line/arc joins into easy transitions.
  let bx = Float64Array.from(raw.pts, p => p[0]), bz = Float64Array.from(raw.pts, p => p[1]);
  for (let i = 0; i < 3; i++) { bx = blur(bx, 6); bz = blur(bz, 6); }
  let pts = Array.from(bx, (x, i) => [x, bz[i]] as [number, number]);
  const count = Math.round(resample(pts, 100).total);
  let { pts: even, total } = resample(pts, count);
  let start = 0, best = Infinity;
  even.forEach(([x, z], i) => { const d = Math.abs(x - FINISH_X) + Math.abs(z) * 5; if (d < best) { best = d; start = i; } });
  even = [...even.slice(start), ...even.slice(0, start)];
  pts = even;

  const arr = () => new Float64Array(count);
  const t: Track = {
    count, length: total, x: arr(), z: arr(), tx: arr(), tz: arr(), k: arr(),
    barL: arr(), barR: arr(), kerbL: arr(), kerbR: arr(), greenL: arr(), greenR: arr(),
    gravelL: arr(), gravelR: arr(), pit: arr(), line: arr(), speed: arr(),
  };
  const ds = total / count;
  for (let i = 0; i < count; i++) {
    const a = pts[wrapIndex(i - 1, count)], b = pts[wrapIndex(i + 1, count)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    t.x[i] = pts[i][0]; t.z[i] = pts[i][1];
    t.tx[i] = (b[0] - a[0]) / l; t.tz[i] = (b[1] - a[1]) / l;
  }
  for (let i = 0; i < count; i++) {
    const a = wrapIndex(i - 2, count), b = wrapIndex(i + 2, count);
    // Left turn = heading swings from +z towards +x.
    t.k[i] = (t.tz[a] * t.tx[b] - t.tx[a] * t.tz[b]) / (4 * ds);
  }
  dressing(t);
  racingLine(t);
  return t;
}

function dressing(t: Track) {
  const n = t.count;
  const mark = (a: Float64Array, from: number, to: number, v = 1) => {
    for (let i = from; i <= to; i++) a[wrapIndex(i, n)] = Math.max(a[wrapIndex(i, n)], v);
  };
  t.barL.fill(14.5); t.barR.fill(14.5);
  const corner = (i: number) => Math.abs(t.k[wrapIndex(i, n)]) > 0.0042;
  for (let i = 0; i < n; i++) {
    if (!corner(i) || corner(i - 1)) continue;
    let e = i, peak = 0;
    while (corner(e)) { peak = Math.max(peak, Math.abs(t.k[wrapIndex(e, n)])); e++; }
    const left = t.k[wrapIndex((i + e) >> 1, n)] > 0;
    const inK = left ? t.kerbL : t.kerbR, outK = left ? t.kerbR : t.kerbL;
    const inG = left ? t.greenL : t.greenR, outG = left ? t.greenR : t.greenL;
    const outV = left ? t.gravelR : t.gravelL, outB = left ? t.barR : t.barL;
    const mid = (i + e) >> 1;
    mark(inK, i + 2, e - 2);
    mark(outK, i - 45, i - 8);
    mark(outK, Math.max(mid, e - 30), e + 38);
    mark(inG, i - 12, e + 12);
    mark(outG, mid - 10, e + 75);
    if (peak > 0.012) { mark(outV, i - 40, e + 20); mark(outB, i - 45, e + 30, peak > 0.03 ? 32 : 25); }
    else mark(outB, i, e + 40, 19);
  }
  for (let i = 0; i < n; i++) {
    if (Math.abs(t.z[i]) < 3 && t.x[i] > -300 && t.x[i] < 330) {
      t.barL[i] = 11; t.barR[i] = 10.5;
      t.pit[i] = smooth(-300, -270, t.x[i]) * smooth(330, 300, t.x[i]);
    }
  }
  t.barL = blur(t.barL, 14); t.barR = blur(t.barR, 14);
  for (const a of ['greenL', 'greenR', 'gravelL', 'gravelR', 'kerbL', 'kerbR'] as const) t[a] = blur(t[a], 2);
  for (let i = 0; i < n; i++) {
    const room = 0.68 / Math.max(1e-6, Math.abs(t.k[i]));
    if (t.k[i] > 0) t.barL[i] = Math.min(t.barL[i], room); else t.barR[i] = Math.min(t.barR[i], room);
  }
}

/** Minimum-curvature line inside the track limits, then a grip-limited speed profile over it. */
function racingLine(t: Track) {
  const limit = HALF_WIDTH - 1.35;
  let off: number[] = [], step = 0;
  for (step of [16, 8, 4]) {
    const m = Math.floor(t.count / step), prev = off;
    off = Array.from({ length: m }, (_, i) => {
      if (!prev.length) return 0;
      const p = (i / m) * prev.length, a = Math.floor(p), f = p - a;
      return prev[a] * (1 - f) + prev[(a + 1) % prev.length] * f;
    });
    const at = (i: number) => {
      const j = Math.round((wrapIndex(i, m) * t.count) / m) % t.count, o = off[wrapIndex(i, m)];
      return [t.x[j] + t.tz[j] * o, t.z[j] - t.tx[j] * o, t.tz[j], -t.tx[j]];
    };
    for (let it = 0; it < 1500; it++) for (let i = 0; i < m; i++) {
      const a = at(i - 2), b = at(i - 1), c = at(i), d = at(i + 1), e = at(i + 2);
      const gx = a[0] - 4 * b[0] + 6 * c[0] - 4 * d[0] + e[0], gz = a[1] - 4 * b[1] + 6 * c[1] - 4 * d[1] + e[1];
      off[i] = clamp(off[i] - ((gx * c[2] + gz * c[3]) / 6) * 1.5, -limit, limit);
    }
  }
  const m = off.length;
  for (let i = 0; i < t.count; i++) {
    const p = (i / t.count) * m, a = Math.floor(p) % m, f = p - Math.floor(p);
    t.line[i] = off[a] * (1 - f) + off[(a + 1) % m] * f;
  }
  t.line = blur(blur(t.line, 4), 4);

  const n = t.count, px = new Float64Array(n), pz = new Float64Array(n), k = new Float64Array(n);
  for (let i = 0; i < n; i++) { px[i] = t.x[i] + t.tz[i] * t.line[i]; pz[i] = t.z[i] - t.tx[i] * t.line[i]; }
  for (let i = 0; i < n; i++) {
    const a = wrapIndex(i - 5, n), b = wrapIndex(i + 5, n);
    const ux = px[i] - px[a], uz = pz[i] - pz[a], vx = px[b] - px[i], vz = pz[b] - pz[i];
    const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
    k[i] = Math.abs(Math.atan2(uz * vx - ux * vz, ux * vx + uz * vz)) / ((lu + lv) / 2);
  }
  const curv = blur(k, 3), { mu, cl, cd, mass, power } = TYRE, use = 0.88;
  for (let i = 0; i < n; i++) {
    const den = curv[i] - (mu * use * cl) / mass;
    t.speed[i] = den > 0 ? Math.min(92, Math.sqrt((mu * use * 9.81) / den)) : 92;
  }
  const ds = t.length / n;
  const spare = (i: number, v: number) => {
    const cap = mu * use * (9.81 + (cl * v * v) / mass);
    return Math.sqrt(Math.max(0, 1 - Math.min(1, (v * v * curv[i]) / cap) ** 2)) * cap;
  };
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 2 * n; j > 0; j--) {
      const i = wrapIndex(j - 1, n), v = t.speed[wrapIndex(j, n)];
      t.speed[i] = Math.min(t.speed[i], Math.sqrt(v * v + 2 * ds * (spare(i, v) * 0.86 + (cd * v * v) / mass)));
    }
    for (let j = 0; j < 2 * n; j++) {
      const i = wrapIndex(j + 1, n), v = t.speed[wrapIndex(j, n)];
      const a = Math.min(power / (mass * Math.max(v, 5)), spare(i, v) * 0.55) - (cd * v * v) / mass;
      t.speed[i] = Math.min(t.speed[i], Math.sqrt(Math.max(25, v * v + 2 * ds * a)));
    }
  }
}

/** Linear lookup of any per-metre array at distance s. */
export function sample(t: Track, a: Float64Array, s: number) {
  const p = (s / t.length) * t.count, i = Math.floor(p), f = p - i;
  return a[wrapIndex(i, t.count)] * (1 - f) + a[wrapIndex(i + 1, t.count)] * f;
}

export interface Place { x: number; z: number; tx: number; tz: number; }

/** World position and heading at (s, n). */
export function place(t: Track, s: number, n = 0): Place {
  let tx = sample(t, t.tx, s), tz = sample(t, t.tz, s);
  const l = Math.hypot(tx, tz); tx /= l; tz /= l;
  return { x: sample(t, t.x, s) + tz * n, z: sample(t, t.z, s) - tx * n, tx, tz };
}

/** Projects a world point to (s, n), searching near the previous s. */
export function project(t: Track, x: number, z: number, hint: number, range = 24) {
  const n = t.count, c = Math.round((hint / t.length) * n);
  let best = Infinity, bi = 0;
  for (let j = c - range; j <= c + range; j++) {
    const i = wrapIndex(j, n), d = (t.x[i] - x) ** 2 + (t.z[i] - z) ** 2;
    if (d < best) { best = d; bi = i; }
  }
  const dx = x - t.x[bi], dz = z - t.z[bi], ds = t.length / n;
  const along = dx * t.tx[bi] + dz * t.tz[bi], n0 = dx * t.tz[bi] - dz * t.tx[bi];
  const s = bi * ds + clamp(along / Math.max(0.3, 1 - t.k[bi] * n0), -2, 2);
  return { s: ((s % t.length) + t.length) % t.length, n: n0 };
}

/** Distance from any world point to the centreline (slow, for set dressing). */
export function distanceToTrack(t: Track, x: number, z: number) {
  let best = Infinity;
  for (let i = 0; i < t.count; i += 4) best = Math.min(best, (t.x[i] - x) ** 2 + (t.z[i] - z) ** 2);
  return Math.sqrt(best);
}
