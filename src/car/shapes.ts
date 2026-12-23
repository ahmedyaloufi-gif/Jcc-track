import * as THREE from 'three';
import { clamp } from '../util';

/** Cross-section of a body part: [z, centreX, centreY, width, height, squareness]. */
export type Section = [number, number, number, number, number, number];

const catmull = (a: number, b: number, c: number, d: number, t: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

/** Point on a lofted body. u runs around the section (0 = left, .25 = top), v from the first section to the last. */
export function surf(S: Section[], u: number, v: number) {
  const f = clamp(v, 0, 1) * (S.length - 1), i = Math.min(S.length - 2, Math.floor(f)), t = f - i;
  const at = (k: number) => S[clamp(k, 0, S.length - 1)], q = [0, 1, 2, 3, 4, 5].map(j => catmull(at(i - 1)[j], at(i)[j], at(i + 1)[j], at(i + 2)[j], t));
  q[0] = at(i)[0] + (at(i + 1)[0] - at(i)[0]) * t;
  const a = u * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), e = 2 / Math.max(1.6, q[5]);
  return new THREE.Vector3(q[1] + (Math.max(0.005, q[3]) / 2) * Math.sign(c) * Math.abs(c) ** e, q[2] + (Math.max(0.005, q[4]) / 2) * Math.sign(s) * Math.abs(s) ** e, q[0]);
}
export function surfNormal(S: Section[], u: number, v: number) {
  const d = 0.004, a = surf(S, u + d, v).sub(surf(S, u - d, v)), b = surf(S, u, Math.min(1, v + d)).sub(surf(S, u, Math.max(0, v - d)));
  const n = a.cross(b).normalize(), mid = surf(S, 0, v).add(surf(S, 0.5, v)).multiplyScalar(0.5);
  return n.dot(surf(S, u, v).sub(mid)) < 0 ? n.negate() : n;
}

function grid(nu: number, nv: number, at: (u: number, v: number) => THREE.Vector3, normal: (u: number, v: number) => THREE.Vector3) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const p = at(i / nu, j / nv), n = normal(i / nu, j / nv); pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); uv.push(i / nu, j / nv);
  }
  const P = (k: number) => new THREE.Vector3(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]), w = nu + 1;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
    const fn = P(b).sub(P(a)).cross(P(c).sub(P(a))), n = new THREE.Vector3(nor[a * 3], nor[a * 3 + 1], nor[a * 3 + 2]);
    const fn2 = fn.lengthSq() < 1e-14 ? P(d).sub(P(b)).cross(P(c).sub(P(b))) : fn;
    if (fn2.dot(n) >= 0) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  return g;
}

export const loft = (S: Section[], nu = 40, nv = 48) => grid(nu, nv, (u, v) => surf(S, u, v), (u, v) => surfNormal(S, u, v));
/** Patch lying just above a loft; `map` turns picture coordinates into loft coordinates. */
export const decal = (S: Section[], map: (a: number, b: number) => [number, number], lift = 0.004, nu = 16, nv = 10) =>
  grid(nu, nv, (a, b) => { const [u, v] = map(a, b); return surf(S, u, v).addScaledVector(surfNormal(S, u, v), lift); }, (a, b) => surfNormal(S, ...map(a, b)));
/** Flat end cap for a loft. */
export function cap(S: Section[], v: number, facing: 1 | -1, scale = 1, push = 0) {
  const N = 28, pos: number[] = [], c = surf(S, 0, v).add(surf(S, 0.5, v)).multiplyScalar(0.5);
  for (let i = 0; i < N; i++) {
    const a = surf(S, i / N, v).sub(c).multiplyScalar(scale).add(c), b = surf(S, (i + 1) / N, v).sub(c).multiplyScalar(scale).add(c);
    for (const p of facing > 0 ? [c, a, b] : [c, b, a]) pos.push(p.x, p.y, p.z + push * facing);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2)); g.computeVertexNormals();
  return g;
}

export interface WingAt { z: number; y: number; chord: number; angle: number; }
/** Wing element: an aerofoil swept from -half to +half. `angle` lifts the trailing edge. */
export function wing(half: number, at: (k: number) => WingAt, thick = 0.12, camber = 0.08, nx = 28) {
  const foil: [number, number][] = [];
  const M = 9;
  for (let i = 0; i <= M; i++) { const c = 1 - i / M, x = c * c; foil.push([x, -thick * 1.2 * Math.sqrt(x) * (1 - x) - camber * 4 * x * (1 - x)]); }
  for (let i = 1; i <= M; i++) { const c = i / M, x = c * c; foil.push([x, thick * 1.2 * Math.sqrt(x) * (1 - x) - camber * 4 * x * (1 - x) + 0.012 * x]); }
  const F = foil.length, pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nx; j++) {
    const x = -half + (2 * half * j) / nx, w = at(Math.abs(x) / half), s = Math.sin(w.angle), c = Math.cos(w.angle);
    foil.forEach(([a, b], i) => { pos.push(x, w.y + (a * s + b * c) * w.chord, w.z - (a * c - b * s) * w.chord); uv.push(j / nx * 6, i / F * 2); });
  }
  for (let j = 0; j < nx; j++) for (let i = 0; i < F; i++) { const a = j * F + i, b = j * F + ((i + 1) % F), c = a + F, d = b + F; idx.push(a, b, c, b, d, c); }
  for (const j of [0, nx]) for (let i = 1; i < F - 1; i++) { const o = j * F; if (j) idx.push(o, o + i, o + i + 1); else idx.push(o, o + i + 1, o + i); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** Plate standing in the (z, y) plane at x. */
export function plate(points: [number, number][], x: number, t: number) {
  const s = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(-z, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 1, curveSegments: 6 });
  g.translate(0, 0, -t / 2); g.rotateY(Math.PI / 2); g.translate(x, 0, 0); return g;
}
/** Plate lying flat: points are [x, z]. */
export function slab(points: [number, number][], y: number, t: number) {
  const s = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 1 });
  g.rotateX(-Math.PI / 2); g.translate(0, y, 0); return g;
}
/** Flattened strut between two points (suspension arms, stalks). */
export function strut(a: THREE.Vector3, b: THREE.Vector3, r: number, flat = 0.45) {
  const d = b.clone().sub(a), g = new THREE.CylinderGeometry(r, r, d.length(), 10, 1); g.scale(1, 1, 1);
  const y = d.clone().normalize(), z = new THREE.Vector3(0, 0, 1).addScaledVector(y, -y.z).normalize(), x = y.clone().cross(z);
  g.scale(flat, 1, 1); g.applyMatrix4(new THREE.Matrix4().makeBasis(x, y, z)); const m = a.clone().add(b).multiplyScalar(0.5); g.translate(m.x, m.y, m.z); return g;
}
