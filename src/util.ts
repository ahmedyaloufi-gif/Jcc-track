export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent approach factor. */
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
export const wrapAngle = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

export function makeRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hash = (x: number, y: number) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Value noise in [0,1] that tiles every `period` cells. */
export function noise2(x: number, y: number, period = 4096) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const m = (a: number) => ((a % period) + period) % period;
  const a = hash(m(xi), m(yi)), b = hash(m(xi + 1), m(yi));
  const c = hash(m(xi), m(yi + 1)), d = hash(m(xi + 1), m(yi + 1));
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

export function fbm(x: number, y: number, period: number, octaves: number) {
  let sum = 0, amp = 0.5, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise2(x, y, period) * amp;
    norm += amp;
    amp *= 0.5; x *= 2; y *= 2; period *= 2;
  }
  return sum / norm;
}

/** Smooth signed 1D noise, used for camera shake and bumps. */
export const wobble = (t: number, seed: number) => noise2(t, seed * 17.31) * 2 - 1;
