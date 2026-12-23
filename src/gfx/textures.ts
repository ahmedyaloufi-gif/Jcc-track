import * as THREE from 'three';
import { fbm, makeRng, noise2, smooth } from '../util';

export function canvas(w: number, h: number, draw: (c: CanvasRenderingContext2D, w: number, h: number) => void) {
  const el = document.createElement('canvas'); el.width = w; el.height = h;
  draw(el.getContext('2d')!, w, h);
  return el;
}

export function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D, w: number, h: number) => void, repeat = false) {
  const t = new THREE.CanvasTexture(canvas(w, h, draw));
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function data(size: number, fill: (x: number, y: number, o: number, d: Uint8Array) => void, repeat = true) {
  const d = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) fill(x, y, (y * size + x) * 4, d);
  const t = new THREE.DataTexture(d, size, size);
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

/** r: large soft noise, g: medium, b: fine, a: streaky. All tile. */
export const noiseTexture = () => data(256, (x, y, o, d) => {
  const u = x / 256, v = y / 256;
  d[o] = fbm(u * 6, v * 6, 6, 5) * 255;
  d[o + 1] = fbm(u * 14 + 3, v * 14 + 7, 14, 4) * 255;
  d[o + 2] = fbm(u * 48, v * 48, 48, 2) * 255;
  d[o + 3] = noise2(u * 64, v * 5, 64 * 5) * 255;
});

/** Asphalt: xy = surface slope, b = stone brightness, a = height. */
export function asphaltTexture() {
  const S = 512, rng = makeRng(4), h = new Float32Array(S * S);
  for (let i = 0; i < 15000; i++) {
    const cx = rng() * S, cy = rng() * S, r = 1.6 + rng() * 3.4, top = 0.35 + rng() * 0.65;
    for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      const q = 1 - ((x - cx) ** 2 + (y - cy) ** 2) / (r * r);
      if (q <= 0) continue;
      const i2 = ((y + S) % S) * S + ((x + S) % S);
      h[i2] = Math.max(h[i2], top * Math.sqrt(q));
    }
  }
  return data(S, (x, y, o, d) => {
    const at = (a: number, b: number) => h[((b + S) % S) * S + ((a + S) % S)];
    d[o] = 128 + (at(x - 1, y) - at(x + 1, y)) * 110;
    d[o + 1] = 128 + (at(x, y - 1) - at(x, y + 1)) * 110;
    d[o + 2] = 110 + at(x, y) * 100 + noise2(x * 0.7, y * 0.7) * 45;
    d[o + 3] = at(x, y) * 255;
  });
}

/** 2x2 sheet of soft puffs. rg = fake surface direction, b = fine droplets, a = density. */
export function puffTexture() {
  const S = 512, C = S / 2, den = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const cell = (x >= C ? 1 : 0) + (y >= C ? 2 : 0), u = ((x % C) + 0.5) / C * 2 - 1, v = ((y % C) + 0.5) / C * 2 - 1;
    const warp = fbm(u * 2.2 + cell * 19, v * 2.2 + 5, 4096, 4) - 0.5, r = Math.hypot(u, v) + warp * 0.75;
    const body = smooth(0.92, 0.05, r), lumps = fbm(u * 3.6 + cell * 31 + 50, v * 3.6 + 90, 4096, 5);
    den[y * S + x] = body * smooth(0.22, 0.75, lumps + body * 0.28) * smooth(1, 0.8, Math.hypot(u, v));
  }
  const at = (x: number, y: number) => den[Math.min(S - 1, Math.max(0, y)) * S + Math.min(S - 1, Math.max(0, x))];
  const t = data(S, (x, y, o, d) => {
    const u = ((x % C) + 0.5) / C * 2 - 1, v = ((y % C) + 0.5) / C * 2 - 1;
    const gx = (at(x - 5, y) - at(x + 5, y)) * 1.5 + u * 0.55, gy = (at(x, y - 5) - at(x, y + 5)) * 1.5 + v * 0.55;
    d[o] = 128 + Math.max(-1, Math.min(1, gx)) * 127; d[o + 1] = 128 + Math.max(-1, Math.min(1, gy)) * 127;
    d[o + 2] = noise2(x * 0.55, y * 0.55) ** 3 * 255; d[o + 3] = at(x, y) * 255;
  }, false);
  t.anisotropy = 1;
  return t;
}

export const carbonTexture = () => {
  const t = canvasTexture(64, 64, (c, w) => {
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const on = ((x + y) >> 1) % 2 === 0, g = c.createLinearGradient(x * 8, y * 8, x * 8 + (on ? 8 : 0), y * 8 + (on ? 0 : 8));
      g.addColorStop(0, on ? '#15161a' : '#0a0b0d'); g.addColorStop(0.5, on ? '#2b2d33' : '#141519'); g.addColorStop(1, on ? '#15161a' : '#0a0b0d');
      c.fillStyle = g; c.fillRect(x * 8, y * 8, w / 8, w / 8);
    }
  }, true);
  return t;
};

/** Water beads for the car bodies, as a normal map. */
export function beadTexture() {
  const S = 256, rng = makeRng(8), h = new Float32Array(S * S);
  for (let i = 0; i < 620; i++) {
    const cx = rng() * S, cy = rng() * S, r = 1.2 + rng() ** 3 * 5;
    for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      const q = 1 - ((x - cx) ** 2 + (y - cy) ** 2) / (r * r);
      if (q > 0) { const k = ((y + S) % S) * S + ((x + S) % S); h[k] = Math.max(h[k], Math.sqrt(q) * r); }
    }
  }
  return data(S, (x, y, o, d) => {
    const at = (a: number, b: number) => h[((b + S) % S) * S + ((a + S) % S)];
    const nx = (at(x - 1, y) - at(x + 1, y)) * 0.35, ny = (at(x, y - 1) - at(x, y + 1)) * 0.35, l = Math.hypot(nx, ny, 1);
    d[o] = (nx / l * 0.5 + 0.5) * 255; d[o + 1] = (ny / l * 0.5 + 0.5) * 255; d[o + 2] = (1 / l * 0.5 + 0.5) * 255; d[o + 3] = 255;
  });
}

/** Night sky with rows of floodlights, only used for glints on paint and visors. */
export function buildEnvironment(renderer: THREE.WebGLRenderer) {
  const s = new THREE.Scene(), box = new THREE.BoxGeometry(1, 1, 1);
  const add = (x: number, y: number, z: number, w: number, h: number, d: number, c: number, k = 1) => {
    const m = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.scale.set(w, h, d); s.add(m);
  };
  s.background = new THREE.Color(0x05070b);
  add(0, -3, 0, 60, 0.5, 60, 0x0b0d10);
  for (let i = -3; i <= 3; i++) { add(-9, 7 + (i % 2), i * 6, 1.6, 0.6, 1.2, 0xdfeeff, 26); add(10, 8, i * 6 + 3, 1.6, 0.6, 1.2, 0xdfeeff, 22); }
  add(-22, 1, 0, 0.5, 5, 40, 0x28303c); add(22, 1.5, 0, 0.5, 4, 40, 0x3a3527);
  const p = new THREE.PMREMGenerator(renderer), rt = p.fromScene(s, 0.02);
  p.dispose();
  return rt.texture;
}
