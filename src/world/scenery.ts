import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { distanceToTrack, place, sample, type Track } from '../sim/track';
import { fbm, makeRng } from '../util';
import { G, Glows, worldMaterial } from '../gfx/shared';
import { NO_MIRROR } from '../gfx/pipeline';
import { canvasTexture, noiseTexture } from '../gfx/textures';
import { buildRoad } from './road';

export interface Mast { x: number; z: number; aimX: number; aimZ: number; y: number; }

const SPONSORS: [string, string, string][] = [
  ['HALVEN', '#f2f2ee', '#b3122a'], ['KROSTA TYRES', '#111318', '#ffcf1a'], ['ZEPHYR-9', '#0d3f8f', '#ffffff'], ['OMBRA', '#0a0a0c', '#e8e4da'],
  ['LUMENAUT', '#ff5a12', '#ffffff'], ['PELL & IVO', '#e9ecef', '#12304a'], ['TARN ENERGY', '#0f6b4a', '#eafff4'], ['NOCTIS FUEL', '#5b1a8c', '#ffffff'],
];
export const FONT = '"Arial Narrow", "Helvetica Neue", Arial, sans-serif';

const flat = (g: THREE.BufferGeometry) => { const n = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv'].includes(k)) n.deleteAttribute(k); return n; };
const merge = (list: THREE.BufferGeometry[]) => mergeGeometries(list.map(flat))!;
const box = (w: number, h: number, d: number, x: number, y: number, z: number, ry = 0) => { const g = new THREE.BoxGeometry(w, h, d); if (ry) g.rotateY(ry); g.translate(x, y, z); return g; };
const bar = (a: THREE.Vector3, b: THREE.Vector3, r: number) => {
  const d = b.clone().sub(a), g = new THREE.CylinderGeometry(r, r, d.length(), 5, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  const m = a.clone().add(b).multiplyScalar(0.5); g.translate(m.x, m.y, m.z); return g;
};

function mastPositions(t: Track) {
  const out: Mast[] = [];
  const put = (s: number, side: number, extra = 5, y = 24) => {
    const n = side > 0 ? sample(t, t.barL, s) + extra : -sample(t, t.barR, s) - extra, p = place(t, s, n);
    if (distanceToTrack(t, p.x, p.z) < 12) return;
    out.push({ x: p.x, z: p.z, aimX: -Math.sign(n) * p.tz, aimZ: Math.sign(n) * p.tx, y });
  };
  let side = 1;
  for (let s = 20; s < t.length - 20; s += 62) {
    const x = sample(t, t.x, s), straight = Math.abs(sample(t, t.z, s)) < 3;
    if (straight && x > -320 && x < 340) put(s, side, side > 0 ? 42 : 36, 32); else put(s, side);
    side = -side;
  }
  return out;
}

/** Bakes floodlight strength and direction over the whole site into one small float texture. */
function bakeLight(t: Track, masts: Mast[]) {
  // Lamps under the grandstand roof and along the pit building; they light the map but are not separate masts.
  const lamps = masts.map(m => ({ ...m, k: 2000 }));
  for (let x = -140; x <= 240; x += 38) { lamps.push({ x, z: -13, y: 15, aimX: 0, aimZ: -1, k: 430 }); lamps.push({ x, z: 17, y: 11, aimX: 0, aimZ: 1, k: 300 }); }
  const pad = 140; let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < t.count; i++) { x0 = Math.min(x0, t.x[i]); x1 = Math.max(x1, t.x[i]); z0 = Math.min(z0, t.z[i]); z1 = Math.max(z1, t.z[i]); }
  x0 -= pad; x1 += pad; z0 -= pad; z1 += pad;
  const W = 512, H = 256, d = new Uint16Array(W * H * 4), half = THREE.DataUtils.toHalfFloat;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = x0 + ((i + 0.5) / W) * (x1 - x0), z = z0 + ((j + 0.5) / H) * (z1 - z0);
    let e = 0, dx = 0, dz = 0;
    for (const m of lamps) {
      const ax = m.x - x, az = m.z - z, r2 = ax * ax + az * az + m.y * m.y;
      if (r2 > 160 * 160) continue;
      const r = Math.sqrt(r2), facing = Math.max(0, -(ax * m.aimX + az * m.aimZ) / Math.max(1, Math.hypot(ax, az)));
      const k = (m.k * (0.18 + 0.82 * facing) * (m.y / r)) / r2;
      e += k; dx += (ax / r) * k; dz += (az / r) * k;
    }
    const o = (j * W + i) * 4;
    d[o] = half(e); d[o + 1] = half(e ? dx / e : 0); d[o + 2] = half(e ? dz / e : 0); d[o + 3] = half(1);
  }
  const tex = new THREE.DataTexture(d, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
  G.uLight.value = tex; G.uLightBox.value.set(x0, z0, 1 / (x1 - x0), 1 / (z1 - z0));
}

/** Strip along the lap at a sideways offset. Profile points are [extra offset outwards, height, v]. */
function strip(t: Track, side: 1 | -1, off: Float64Array, profile: [number, number, number][], step: number, uScale: number, keep: (i: number) => boolean = () => true) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [], P = profile.length, N = t.count;
  let row = 0, prev = false;
  for (let q = 0; q <= Math.ceil(N / step); q++) {
    const i = Math.min(N, q * step), j = i % N, on = keep(j);
    if (on) {
      for (const [o, y, v] of profile) {
        const n = (off[j] + o) * side; pos.push(t.x[j] + t.tz[j] * n, y, t.z[j] - t.tx[j] * n);
        uv.push((side > 0 ? 1 : -1) * (i / N) * t.length * uScale, v);
      }
      if (prev) for (let k = 0; k < P - 1; k++) {
        const a = (row - 1) * P + k, b = a + 1, c = a + P, d = c + 1;
        if (side > 0) idx.push(a, c, b, c, d, b); else idx.push(a, b, c, c, b, d);
      }
      row++;
    }
    prev = on;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  const n = g.toNonIndexed(); n.computeVertexNormals(); return n;
}

export interface Scenery { group: THREE.Group; masts: Mast[]; setCrowd(k: number): void; }

export function buildScenery(t: Track): Scenery {
  const group = new THREE.Group(), rng = makeRng(12), masts = mastPositions(t);
  G.uNoise.value = noiseTexture();
  bakeLight(t, masts);
  const add = (g: THREE.BufferGeometry, m: THREE.Material, mirror = true) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; if (!mirror) o.layers.set(NO_MIRROR); group.add(o); return o; };
  const instances = (g: THREE.BufferGeometry, m: THREE.Material, list: THREE.Matrix4[], mirror = true) => {
    const o = new THREE.InstancedMesh(g, m, list.length); list.forEach((x, i) => o.setMatrixAt(i, x)); o.frustumCulled = false; if (!mirror) o.layers.set(NO_MIRROR); group.add(o); return o;
  };
  const straight = (i: number) => Math.abs(t.z[i]) < 3 && t.x[i] > -300 && t.x[i] < 330;

  const ground = new THREE.Group(); ground.name = 'ground'; group.add(ground);
  ground.add(buildRoad(t));
  const field = new THREE.Mesh(new THREE.PlaneGeometry(4200, 3600).rotateX(-Math.PI / 2).translate(0, -0.12, 150), worldMaterial({ color: '#141d0c', sheen: 0 }));
  ground.add(field);

  // --- barriers with sponsor boards
  const boards = canvasTexture(4096, 256, (c, w, h) => {
    SPONSORS.forEach(([name, bg, fg], i) => {
      const bw = w / SPONSORS.length, x = i * bw;
      c.fillStyle = bg; c.fillRect(x, 0, bw, h); c.fillStyle = fg; c.fillRect(x + 6, h - 30, bw - 12, 10);
      c.font = `italic 900 150px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.save(); c.translate(x + bw / 2, h * 0.46); const m = c.measureText(name).width; c.scale(Math.min(1.15, (bw * 0.88) / m), 1); c.fillText(name, 0, 0); c.restore();
      c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(x, 0, 5, h);
    });
    c.globalAlpha = 0.16; c.fillStyle = '#15110c';
    for (let i = 0; i < 900; i++) c.fillRect(rng() * w, h * (0.55 + rng() * 0.45), 2 + rng() * 22, 1 + rng() * 5);
    c.globalAlpha = 1;
  }, true);
  const boardMat = worldMaterial({ map: boards, sheen: 0.5 }), capMat = worldMaterial({ color: '#8d9299', sheen: 0.8 });
  for (const side of [1, -1] as const) {
    const off = side > 0 ? t.barL : t.barR;
    add(strip(t, side, off, [[0.0, 0.0, 0.0], [0.0, 1.05, 1]], 3, 1 / 40), boardMat);
    add(strip(t, side, off, [[-0.02, 1.05, 0], [-0.02, 1.13, 0.2], [0.42, 1.13, 1], [0.42, 0, 1]], 3, 0.2), capMat);
  }

  // --- catch fence: mesh, cables and posts
  const mesh = canvasTexture(128, 128, (c, w) => {
    c.clearRect(0, 0, w, w); c.strokeStyle = 'rgba(190,200,210,.75)'; c.lineWidth = 2.4;
    for (let i = -8; i < 16; i++) { c.beginPath(); c.moveTo(i * 16, 0); c.lineTo(i * 16 + 128, 128); c.moveTo(i * 16, 128); c.lineTo(i * 16 + 128, 0); c.stroke(); }
    c.fillStyle = 'rgba(210,216,222,.95)'; c.fillRect(0, 0, w, 4);
  }, true);
  const wire = worldMaterial({ map: mesh, alpha: true, doubleSide: true, opacity: 0.45, sheen: 0.5 });
  const fenced = (side: number) => (i: number) => side > 0 || !straight(i) ? Math.max(t.greenL[i], t.greenR[i]) > 0.02 || straight(i) || i % 900 < 420 : false;
  const posts: THREE.Matrix4[] = [];
  for (const side of [1, -1] as const) {
    const off = side > 0 ? t.barL : t.barR, keep = fenced(side);
    const f = add(strip(t, side, off, [[0.3, 1.1, 0], [0.3, 3.6, 2.5], [-0.35, 4.3, 3.3]], 3, 1, keep), wire, false); f.renderOrder = 2;
    for (let i = 0; i < t.count; i += 4) if (keep(i)) {
      const n = (off[i] + 0.36) * side;
      posts.push(new THREE.Matrix4().makeRotationY(Math.atan2(t.tx[i], t.tz[i])).setPosition(t.x[i] + t.tz[i] * n, 0, t.z[i] - t.tx[i] * n));
    }
  }
  instances(merge([box(0.09, 3.7, 0.09, 0, 1.85, 0)]), worldMaterial({ color: '#7f868e', sheen: 0.7 }), posts, false);

  // --- floodlight masts
  const head = new THREE.Vector3(), lamps: THREE.Matrix4[] = [], poles: THREE.Matrix4[] = [], glow = new Glows(masts.length, () => 17, 6);
  masts.forEach((m, i) => {
    const ry = Math.atan2(m.aimX, m.aimZ), M = new THREE.Matrix4().makeRotationY(ry).setPosition(m.x, 0, m.z);
    poles.push(M.clone().multiply(new THREE.Matrix4().makeScale(1, m.y / 24, 1)));
    lamps.push(M.clone().multiply(new THREE.Matrix4().makeTranslation(0, m.y, 0)));
    head.set(0, 0.2, 0.5).applyMatrix4(lamps[i]); glow.set(i, head.x, head.y, head.z, 4.2, 4.7, 5.2);
  });
  glow.commit(); group.add(glow.mesh);
  const pole = merge([new THREE.CylinderGeometry(0.17, 0.42, 24, 8).translate(0, 12, 0), box(5.2, 0.18, 0.25, 0, 23.4, 0), box(5.2, 0.18, 0.25, 0, 24.6, 0), box(1.4, 0.5, 1.4, 0, 0.25, 0)]);
  instances(pole, worldMaterial({ color: '#596068', sheen: 0.8 }), poles);
  const cans: THREE.BufferGeometry[] = [], faces: THREE.BufferGeometry[] = [];
  for (let r = 0; r < 2; r++) for (let k = 0; k < 5; k++) {
    const can = new THREE.BoxGeometry(0.82, 0.82, 0.35), face = new THREE.PlaneGeometry(0.68, 0.68);
    for (const g of [can, face]) { if (g === face) g.translate(0, 0, 0.18); g.rotateX(0.62); g.translate((k - 2) * 1.02, r * 1.05 - 0.4, 0.3); }
    cans.push(can); faces.push(face);
  }
  instances(merge(cans), worldMaterial({ color: '#2a2e33' }), lamps);
  instances(merge(faces), worldMaterial({ color: '#ffffff', emissive: 48, emissiveColor: '#dcebff', doubleSide: true }), lamps);

  grandstand(add, instances, rng);
  pits(add, rng);
  gantry(add, t);

  // --- pines: layered cones with ragged skirts
  const cones: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.16, 0.26, 2, 5).translate(0, 1, 0)];
  for (let k = 0; k < 5; k++) {
    const g = new THREE.ConeGeometry(2.3 - k * 0.42, 3.4 - k * 0.25, 9, 1, true), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) { const a = 0.78 + 0.3 * ((i * 7 + k * 3) % 5) / 4; p.setX(i, p.getX(i) * a); p.setZ(i, p.getZ(i) * a); p.setY(i, p.getY(i) - 0.3 * (i % 2)); }
    g.rotateY(k * 0.7); g.translate(0, 3 + k * 1.75, 0); g.computeVertexNormals(); cones.push(g);
  }
  const near: THREE.Matrix4[] = [], q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const tree = (x: number, z: number, s: number) => near.push(new THREE.Matrix4().compose(new THREE.Vector3(x, -0.2, z), q.setFromAxisAngle(up, rng() * 6.3).clone(), new THREE.Vector3(s * (0.8 + rng() * 0.35), s * (0.95 + rng() * 0.6), s * (0.8 + rng() * 0.35))));
  for (let i = 0; i < 5200 && near.length < 1500; i++) {
    const x = -820 + rng() * 1720, z = -330 + rng() * 1000;
    if (x > -330 && x < 360 && z > -95 && z < 75) continue;
    if (fbm(x * 0.012 + 40, z * 0.012 + 40, 4096, 3) < 0.5) continue;
    if (distanceToTrack(t, x, z) < 46) continue;
    if (masts.some(m => (m.x - x) ** 2 + (m.z - z) ** 2 < 60)) continue;
    tree(x, z, 1.3 + rng() * 0.8);
  }
  const forest = instances(merge(cones), worldMaterial({ color: '#17301b', sheen: 0.1, doubleSide: true }), near, false);
  forest.name = 'forest';
  // Horizon tree line: a ragged silhouette ring.
  const ring = canvasTexture(4096, 256, (c, w, h) => {
    c.clearRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      const x = (i / 900) * w + rng() * 6, th = 70 + rng() * 110 + 40 * Math.sin(i * 0.03), tw = 12 + rng() * 14;
      c.fillStyle = `rgb(${8 + rng() * 6},${14 + rng() * 8},${12 + rng() * 6})`; c.beginPath(); c.moveTo(x, h - th);
      for (let k = 1; k <= 7; k++) { c.lineTo(x + tw * k / 7, h - th + (th * k) / 7); c.lineTo(x + tw * (k - 0.55) / 7, h - th + (th * k) / 7); }
      c.lineTo(x - tw, h); for (let k = 7; k > 0; k--) { c.lineTo(x - tw * (k - 0.55) / 7, h - th + (th * k) / 7); c.lineTo(x - tw * k / 7, h - th + (th * k) / 7); }
      c.fill();
    }
    c.fillStyle = '#0a110e'; c.fillRect(0, h - 40, w, 40);
  }, true);
  ring.repeat.set(5, 1);
  const far = new THREE.Mesh(new THREE.CylinderGeometry(1150, 1150, 60, 96, 1, true).translate(60, 26, 150), new THREE.MeshBasicMaterial({ map: ring, transparent: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  far.material.color.setScalar(1.3); far.renderOrder = -2; group.add(far);

  // Sky: almost black, lifted slightly where the circuit lights the cloud base.
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1700, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { uNoise: G.uNoise },
    vertexShader: 'varying vec3 vD; void main() { vD = normalize(position); gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); }',
    fragmentShader: `varying vec3 vD; uniform sampler2D uNoise; void main() { vec3 d = normalize(vD); float h = max(d.y, 0.0);
      float c = texture2D(uNoise, d.xz / (h + 0.18) * 0.09).r; vec3 k = mix(vec3(0.021, 0.025, 0.034), vec3(0.003, 0.004, 0.007), smoothstep(0.0, 0.5, h)); gl_FragColor = vec4(k * (0.55 + 0.9 * c), 1.0); }` }));
  sky.frustumCulled = false; sky.renderOrder = -3; group.add(sky);

  const crowd = group.getObjectByName('crowd') as THREE.InstancedMesh, full = crowd.count;
  return { group, masts, setCrowd: k => { crowd.count = Math.floor(full * k); } };
}

type Add = (g: THREE.BufferGeometry, m: THREE.Material, mirror?: boolean) => THREE.Mesh;
type Inst = (g: THREE.BufferGeometry, m: THREE.Material, list: THREE.Matrix4[], mirror?: boolean) => THREE.InstancedMesh;

function grandstand(add: Add, instances: Inst, rng: () => number) {
  const X0 = -150, X1 = 250, len = X1 - X0, cx = (X0 + X1) / 2, rows = 16, rowD = 1.05, rowH = 0.68, front = -17;
  const steps: THREE.BufferGeometry[] = [], steel: THREE.BufferGeometry[] = [], glass: THREE.BufferGeometry[] = [];
  for (let r = 0; r < rows; r++) steps.push(box(len, rowH, rowD, cx, 2 + r * rowH, front - r * rowD - rowD / 2));
  steps.push(box(len, 2.4, 0.5, cx, 1.2, front + 0.1), box(len, 13.2, 0.4, cx, 6.6, front - rows * rowD - 0.2));
  for (let x = X0; x <= X1; x += 50) steps.push(box(1.1, 2.2, rows * rowD, x, 7.6, front - rows * rowD / 2, 0));
  add(merge(steps), worldMaterial({ color: '#7b8088' }));
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z), backZ = front - rows * rowD;
  for (let x = X0; x <= X1; x += 25) {
    steel.push(bar(V(x, 0, backZ - 1), V(x, 19, backZ - 1), 0.26), bar(V(x, 19, backZ - 1), V(x, 17.6, front + 1.5), 0.17), bar(V(x, 14.5, backZ - 1), V(x, 17.9, front - 7), 0.12), bar(V(x, 19.4, backZ - 5), V(x, 0, backZ - 6), 0.17));
  }
  add(merge(steel), worldMaterial({ color: '#c9ced4', sheen: 0.8 }));
  const roof = new THREE.BoxGeometry(len + 6, 0.25, 21).rotateX(0.075).translate(cx, 18.9, backZ + 7.5);
  add(roof, worldMaterial({ color: '#39414b', sheen: 0.7 }));
  const strips: THREE.BufferGeometry[] = [];
  for (let x = X0 + 6; x < X1; x += 12.5) strips.push(box(5, 0.08, 0.3, x, 17.9, front - 1), box(5, 0.08, 0.3, x, 18.4, front - 9));
  add(merge(strips), worldMaterial({ emissive: 7, emissiveColor: '#e6f1ff' }));
  const fascia = canvasTexture(2048, 64, (c, w, h) => {
    c.fillStyle = '#0c1a3a'; c.fillRect(0, 0, w, h); c.fillStyle = '#ffffff'; c.font = `italic 900 46px ${FONT}`; c.textBaseline = 'middle';
    ['VALMORE RING', 'LAST LAP', 'NIGHT GRAND PRIX', 'VALMORE RING'].forEach((s, i) => c.fillText(s, 40 + i * 520, h / 2 + 2));
  });
  add(new THREE.PlaneGeometry(len, 1.5).translate(cx, 17.4, front + 2.6), worldMaterial({ map: fascia, emissiveMap: fascia, emissive: 1.1 }));
  add(new THREE.PlaneGeometry(len, 1.6).translate(cx, 1.35, front + 0.37), worldMaterial({ map: fascia, emissiveMap: fascia, emissive: 0.35 }));
  void glass;

  // One spectator: shoulders, head, a hint of arms. Bodies are tinted, heads get a skin tone in the shader.
  const torso = new THREE.CylinderGeometry(0.15, 0.24, 0.62, 6, 1).translate(0, 0.31, 0);
  const headG = new THREE.IcosahedronGeometry(0.125, 0).translate(0, 0.77, 0.02);
  const arm = (s: number) => new THREE.BoxGeometry(0.09, 0.36, 0.1).rotateZ(s * 0.35).translate(s * 0.23, 0.36, 0.06);
  const geo = merge([torso, headG, arm(1), arm(-1)]);
  const list: THREE.Matrix4[] = [], q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  for (let r = 0; r < rows; r++) for (let x = X0 + 0.5; x < X1; x += 0.6) {
    if (rng() < 0.09 || Math.abs(((x - X0 + 25) % 50) - 25) < 1.1) continue;
    const s = 0.9 + rng() * 0.25;
    list.push(new THREE.Matrix4().compose(new THREE.Vector3(x + rng() * 0.16, 2.34 + r * rowH, front - r * rowD - 0.45 - rng() * 0.2), q.setFromAxisAngle(up, (rng() - 0.5) * 0.9).clone(), new THREE.Vector3(s, s * (rng() < 0.3 ? 1.25 : 1), s)));
  }
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  const people = instances(geo, worldMaterial({ crowd: true, sheen: 0.3 }), list, false); people.name = 'crowd'; people.computeBoundingSphere(); people.frustumCulled = true;
  const colours = /* wet-weather coats, with some team colours */ ['#d9ab18', '#1f47b8', '#c85a22', '#b9bdc0', '#8f979d', '#8a2a30', '#23272d', '#23272d', '#3b434c', '#3b434c', '#56606a', '#2f5a48', '#16213a', '#16213a', '#6d6258'].map(c => new THREE.Color(c));
  const c = new THREE.Color();
  list.forEach((_, i) => people.setColorAt(i, c.copy(colours[Math.floor(rng() * colours.length)]).multiplyScalar(0.35 + rng() * 0.5)));
}

function pits(add: Add, rng: () => number) {
  const X0 = -170, X1 = 230, len = X1 - X0, cx = (X0 + X1) / 2, Z = 27, bays = 25;
  const paint = (lit: boolean) => (c: CanvasRenderingContext2D, w: number, h: number) => {
    c.fillStyle = lit ? '#000' : '#8b9096'; c.fillRect(0, 0, w, h);
    const bw = w / bays;
    for (let i = 0; i < bays; i++) {
      const x = i * bw, hue = [48, 222, 0, 150, 18, 200, 280][i % 7];
      const g = c.createLinearGradient(0, h * 0.56, 0, h);
      g.addColorStop(0, `hsl(${hue},45%,${lit ? 58 : 60}%)`); g.addColorStop(0.25, '#dfe7ee'); g.addColorStop(1, '#7d868f');
      c.fillStyle = g; c.fillRect(x + bw * 0.08, h * 0.56, bw * 0.84, h * 0.44);
      c.fillStyle = '#20252b'; // benches and people inside
      for (let k = 0; k < 5; k++) c.fillRect(x + bw * (0.12 + rng() * 0.68), h * (0.76 + rng() * 0.06), bw * 0.05, h * 0.24);
      c.fillStyle = `hsl(${hue},70%,45%)`; c.fillRect(x + bw * 0.08, h * 0.49, bw * 0.84, h * 0.055);
      c.fillStyle = lit ? '#d8c79a' : '#262d35';
      for (let k = 0; k < 4; k++) { if (lit && rng() < 0.3) continue; c.globalAlpha = lit ? 0.35 + rng() * 0.5 : 1; c.fillRect(x + bw * (0.05 + k * 0.235), h * 0.14, bw * 0.2, h * 0.25); c.globalAlpha = 1; }
    }
    if (!lit) { c.fillStyle = '#c9ced3'; c.fillRect(0, h * 0.42, w, h * 0.05); c.fillRect(0, 0, w, h * 0.08); }
  };
  const seed = rng; void seed;
  const day = canvasTexture(4096, 256, paint(false)), lit = canvasTexture(4096, 256, paint(true));
  add(new THREE.PlaneGeometry(len, 10).rotateY(Math.PI).translate(cx, 5, Z), worldMaterial({ map: day, emissiveMap: lit, emissive: 1.5, sheen: 0.4 }));
  const shell = [box(len, 10, 16, cx, 5, Z + 8.05), box(len + 4, 0.5, 20, cx, 10.2, Z + 6), box(len, 0.35, 2.6, cx, 5.5, Z - 1.3), box(len, 0.1, 0.1, cx, 6.7, Z - 2.5), box(18, 6, 12, X0 + 14, 13.2, Z + 8)];
  for (let i = 0; i <= bays; i++) shell.push(box(0.5, 5.4, 0.6, X0 + (i / bays) * len, 2.7, Z - 0.3));
  for (let x = X0; x <= X1; x += 2) shell.push(box(0.06, 1.1, 0.06, x, 6.2, Z - 2.5));
  add(merge(shell), worldMaterial({ color: '#8f959c', sheen: 0.5 }));
  const sign = canvasTexture(1024, 128, (c, w, h) => { c.fillStyle = '#04070d'; c.fillRect(0, 0, w, h); c.fillStyle = '#ffffff'; c.font = `italic 900 104px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('VALMORE RING', w / 2, h / 2 + 6); });
  add(new THREE.PlaneGeometry(34, 4.2).rotateY(Math.PI).translate(cx + 20, 12.7, Z - 1), worldMaterial({ map: sign, emissiveMap: sign, emissive: 2.4 }));
  const tubes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < bays; i++) tubes.push(box(6, 0.08, 0.25, X0 + ((i + 0.5) / bays) * len, 5.28, Z - 1.8));
  add(merge(tubes), worldMaterial({ emissive: 9, emissiveColor: '#e8f2ff' }));
  // Pit wall stands: canopy, desk, screens.
  const frames: THREE.BufferGeometry[] = [], screens: THREE.BufferGeometry[] = [];
  for (let x = X0 + 20; x < X1; x += 24) {
    frames.push(box(6.5, 0.14, 2.2, x, 3.15, 12.4), box(6, 0.9, 0.5, x, 1.6, 11.9));
    for (const s of [-3, 3]) frames.push(box(0.1, 3.1, 0.1, x + s, 1.55, 13.3), box(0.1, 3.1, 0.1, x + s, 1.55, 11.6));
    for (let k = -2; k <= 2; k++) screens.push(new THREE.PlaneGeometry(0.85, 0.45).translate(x + k * 1.05, 2.45, 12.05));
  }
  add(merge(frames), worldMaterial({ color: '#30363d', sheen: 0.7 }));
  add(merge(screens), worldMaterial({ emissive: 2.2, emissiveColor: '#7fb4ff', doubleSide: true }));
}

function gantry(add: Add, t: Track) {
  const X = t.x[0], V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z), parts: THREE.BufferGeometry[] = [];
  const zs = [-13, 13];
  for (const z of zs) for (const dx of [-0.6, 0.6]) for (const dz of [-0.6, 0.6]) {
    parts.push(bar(V(X + dx, 0, z + dz), V(X + dx, 9.6, z + dz), 0.075));
    for (let y = 0; y < 9; y += 1.5) parts.push(bar(V(X + dx, y, z + dz), V(X - dx, y + 1.5, z + dz), 0.035), bar(V(X + dx, y, z + dz), V(X + dx, y + 1.5, z - dz), 0.035));
  }
  for (const dx of [-0.6, 0.6]) for (const y of [7.1, 9.6]) parts.push(bar(V(X + dx, y, -13.6), V(X + dx, y, 13.6), 0.085));
  for (let z = -13; z < 13; z += 2) for (const dx of [-0.6, 0.6]) parts.push(bar(V(X + dx, 7.1, z), V(X + dx, 9.6, z + 2), 0.04));
  add(merge(parts), worldMaterial({ color: '#b9bfc6', sheen: 0.9 }));
  const board = canvasTexture(2048, 200, (c, w, h) => {
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h); c.fillStyle = '#0a0a0c'; const q = h / 4;
    for (let y = 0; y < 4; y++) for (let x = 0; x < w / q; x++) if ((x + y) % 2) c.fillRect(x * q, y * q, q, q);
    c.fillStyle = '#0a0a0c'; c.fillRect(w * 0.31, 0, w * 0.38, h); c.fillStyle = '#ffffff'; c.font = `italic 900 170px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('FINISH', w / 2, h / 2 + 10);
  });
  const m = worldMaterial({ map: board, emissiveMap: board, emissive: 0.55, sheen: 0.4 });
  add(new THREE.PlaneGeometry(25, 2.45).rotateY(-Math.PI / 2).translate(X - 0.75, 8.35, 0), m);
  add(new THREE.PlaneGeometry(25, 2.45).rotateY(Math.PI / 2).translate(X + 0.75, 8.35, 0), m);
  const lights: THREE.BufferGeometry[] = [];
  for (let z = -10; z <= 10; z += 4) lights.push(box(0.5, 0.1, 1.6, X, 7.0, z));
  add(merge(lights), worldMaterial({ emissive: 10, emissiveColor: '#eef5ff' }));
}

/** Braking boards before the hairpin. */
export function brakeBoards(t: Track) {
  const g = new THREE.Group();
  let apex = 0; for (let i = 0; i < t.count; i++) if (Math.abs(t.k[i]) > Math.abs(t.k[apex])) apex = i;
  const s0 = (apex / t.count) * t.length - 32;
  for (const d of [150, 100, 50]) {
    const tex = canvasTexture(128, 160, (c, w, h) => { c.fillStyle = '#f4f4f0'; c.fillRect(0, 0, w, h); c.fillStyle = '#b8101c'; c.fillRect(0, 0, w, 16); c.fillRect(0, h - 16, w, 16); c.fillStyle = '#111'; c.font = `900 72px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(d), w / 2, h / 2 + 4); });
    const p = place(t, s0 - d, sample(t, t.barL, s0 - d) - 0.7), m = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.4), worldMaterial({ map: tex, doubleSide: true, emissiveMap: tex, emissive: 0.12 }));
    m.position.set(p.x, 1.9, p.z); m.rotation.y = Math.atan2(-p.tx, -p.tz); g.add(m);
  }
  return g;
}
