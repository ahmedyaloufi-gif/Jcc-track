import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CAR } from '../sim/constants';
import type { Pose } from '../sim/car';
import { beadTexture, canvasTexture, carbonTexture } from '../gfx/textures';
import { velocityMaterial } from '../gfx/pipeline';
import { G, Glows } from '../gfx/shared';
import { FONT } from '../world/scenery';
import { clamp, makeRng, smooth } from '../util';
import { cap, decal, loft, plate, slab, strut, wing, type Section } from './shapes';

export interface Livery {
  number: number; team: string;
  main: string; second: string; accent: string; ink: string; numberInk: string;
  nose: string; rearWing: string; wingInk: string; halo: string; cockpit: string; cockpitTrim: string; helmet: string; helmet2: string;
}
export const LIVERIES: Livery[] = [
  { number: 71, team: 'BRUNO VEKK', main: '#ffc400', second: '#08080a', accent: '#08080a', ink: '#08080a', numberInk: '#08080a', nose: '#ffc400', rearWing: '#08080a', wingInk: '#ffcc00', halo: '#0b0b0d', cockpit: '#0b0b0d', cockpitTrim: '#ffc400', helmet: '#d2d2cc', helmet2: '#ffc400' },
  { number: 36, team: 'DRAXEL', main: '#03279c', second: '#020d38', accent: '#ff5200', ink: '#ffffff', numberInk: '#ffffff', nose: '#ff5200', rearWing: '#ff5200', wingInk: '#ffffff', halo: '#ff5200', cockpit: '#f1f1ee', cockpitTrim: '#ff5200', helmet: '#ff5200', helmet2: '#ffffff' },
];

const ZF = CAR.front, ZR = -CAR.rear;
// Nose and survival cell, front to back.
const TUB: Section[] = [
  [ZF + 0.99, 0, 0.215, 0.13, 0.045, 2.2], [ZF + 0.9, 0, 0.235, 0.2, 0.09, 2.3], [ZF + 0.6, 0, 0.29, 0.25, 0.155, 2.5], [ZF + 0.2, 0, 0.365, 0.32, 0.235, 2.8],
  [ZF - 0.3, 0, 0.42, 0.4, 0.31, 3.0], [ZF - 0.85, 0, 0.445, 0.5, 0.365, 3.2], [ZF - 1.35, 0, 0.44, 0.6, 0.38, 3.4], [ZF - 1.9, 0, 0.42, 0.68, 0.37, 3.4], [ZF - 2.4, 0, 0.42, 0.66, 0.4, 3.2],
];
const COVER: Section[] = [
  [-0.36, 0, 0.77, 0.25, 0.35, 2.7], [-0.5, 0, 0.745, 0.31, 0.45, 2.5], [-0.8, 0, 0.66, 0.42, 0.59, 2.3], [-1.15, 0, 0.56, 0.42, 0.63, 2.2], [-1.55, 0, 0.47, 0.32, 0.52, 2.2], [-1.95, 0, 0.405, 0.2, 0.34, 2.2], [-2.2, 0, 0.37, 0.13, 0.18, 2.2],
];
const POD: Section[] = [
  [0.56, 0.52, 0.47, 0.4, 0.23, 4], [0.45, 0.525, 0.455, 0.45, 0.285, 4], [0.15, 0.52, 0.425, 0.52, 0.33, 3.8], [-0.3, 0.48, 0.385, 0.53, 0.34, 3.5], [-0.75, 0.4, 0.34, 0.46, 0.32, 3.1], [-1.15, 0.29, 0.29, 0.34, 0.26, 2.7], [-1.5, 0.19, 0.255, 0.2, 0.19, 2.4], [-1.8, 0.12, 0.24, 0.1, 0.13, 2.2],
];
const mirrorX = (S: Section[]) => S.map(s => [s[0], -s[1], s[2], s[3], s[4], s[5]] as Section);
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

const clean = (g: THREE.BufferGeometry) => { const n = g.index ? g.toNonIndexed() : g; n.clearGroups(); for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv'].includes(k)) n.deleteAttribute(k); return n; };
const merge = (l: THREE.BufferGeometry[]) => mergeGeometries(l.map(clean))!;
const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

let shared: { carbon: THREE.Texture; beads: THREE.Texture } | null = null;
const kit = () => shared ??= { carbon: carbonTexture(), beads: beadTexture() };

function paint(o: THREE.MeshPhysicalMaterialParameters, beadScale = 6) {
  const beads = kit().beads.clone(); beads.repeat.set(beadScale, beadScale * 1.4);
  return new THREE.MeshPhysicalMaterial({ roughness: 0.38, metalness: 0.0, clearcoat: 1, clearcoatRoughness: 0.07, clearcoatNormalMap: beads, clearcoatNormalScale: new THREE.Vector2(0.55, 0.55), envMapIntensity: 1.25, ...o });
}

const writing = (text: string, ink: string, w: number, h: number, back?: string, weight = 'italic 900') => canvasTexture(w, h, c => {
  c.clearRect(0, 0, w, h); if (back) { c.fillStyle = back; c.fillRect(0, 0, w, h); }
  c.fillStyle = ink; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `${weight} ${h * 0.92}px ${FONT}`;
  const m = c.measureText(text).width; c.translate(w / 2, h * 0.54); c.scale(Math.min(1.5, (w * 0.94) / m), 1); c.fillText(text, 0, 0);
});

/** Picture facing outwards on a flat surface, given its lower-left corner and edges. */
function panel(o: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3) {
  const g = new THREE.BufferGeometry(), a = o, b = o.clone().add(right), c = b.clone().add(up), d = o.clone().add(up), n = right.clone().cross(up).normalize();
  g.setAttribute('position', new THREE.Float32BufferAttribute([a, b, c, d].flatMap(p => p.toArray()), 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute([n, n, n, n].flatMap(p => p.toArray()), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2)); g.setIndex([0, 1, 2, 0, 2, 3]); return g;
}

function tubTexture(L: Livery) {
  return canvasTexture(1024, 1024, (c, w, h) => {
    // x: 0 left, .25 top, .5 right, .75 underside. y: 0 at the nose tip.
    c.fillStyle = L.main; c.fillRect(0, 0, w, h);
    if (L.number === 36) {
      c.fillStyle = L.nose; c.fillRect(0, 0, w, h * 0.36);
      c.fillStyle = '#ffffff'; for (const x of [0, 0.5, 1]) { c.beginPath(); c.moveTo((x - 0.16) * w, h * 0.36); c.lineTo(x * w, h * 0.5); c.lineTo((x + 0.16) * w, h * 0.36); c.lineTo((x + 0.16) * w, h * 0.33); c.lineTo(x * w, h * 0.46); c.lineTo((x - 0.16) * w, h * 0.33); c.fill(); }
    } else {
      c.fillStyle = L.second; c.fillRect(0, 0, w, h * 0.055);
      for (const x of [0, 0.5, 1]) { c.beginPath(); c.moveTo((x - 0.1) * w, h); c.lineTo((x + 0.1) * w, h); c.lineTo((x + 0.075) * w, h * 0.55); c.lineTo(x * w, h * 0.26); c.lineTo((x - 0.075) * w, h * 0.55); c.fill(); }
      c.fillRect(w * 0.235, h * 0.42, w * 0.03, h * 0.3);
    }
    c.fillStyle = L.second; c.fillRect(w * 0.62, 0, w * 0.26, h);
  });
}
function coverTexture(L: Livery) {
  return canvasTexture(1024, 1024, (c, w, h) => {
    c.fillStyle = L.main; c.fillRect(0, 0, w, h);
    c.fillStyle = L.accent;
    if (L.number === 36) { c.beginPath(); c.moveTo(w * 0.1, 0); c.lineTo(w * 0.4, 0); c.lineTo(w * 0.31, h * 0.45); c.lineTo(w * 0.25, h * 0.62); c.lineTo(w * 0.19, h * 0.45); c.fill(); }
    else { for (const x of [0, 0.5, 1]) for (let k = 0; k < 4; k++) { const y = h * (0.44 + k * 0.13); c.beginPath(); c.moveTo((x - 0.16) * w, y); c.lineTo((x + 0.16) * w, y); c.lineTo((x + 0.16) * w, y + h * 0.055); c.lineTo((x - 0.16) * w, y + h * 0.055); c.fill(); } c.fillRect(0, 0, w, h * 0.06); }
  });
}
function podTexture(L: Livery, left: boolean) {
  return canvasTexture(1024, 1024, (c, w, h) => {
    c.fillStyle = L.main; c.fillRect(0, 0, w, h);
    c.fillStyle = L.second; c.fillRect(w * 0.62, 0, w * 0.27, h);
    const x0 = left ? 0 : 0.5; c.fillStyle = L.accent;
    for (const x of [x0 - 0.0, x0 + 1.0]) { c.beginPath(); c.moveTo((x - 0.12) * w, h * 0.72); c.lineTo((x + 0.14) * w, h * 0.8); c.lineTo((x + 0.14) * w, h); c.lineTo((x - 0.12) * w, h); c.fill(); }
    c.fillRect(0, 0, w, h * 0.02);
  });
}

/** Tyre, rim, brake and lettering. Axis of rotation is x, outer face towards +x. */
function buildWheel(width: number, front: boolean, mats: { rubber: THREE.Material; rim: THREE.Material; disc: THREE.MeshStandardMaterial; hub: THREE.Material }) {
  const R = CAR.wheelR, hw = width / 2, spin = new THREE.Group(), still = new THREE.Group(), r0 = 0.232;
  const prof: [number, number][] = [[r0, -hw * 0.86], [r0 + 0.03, -hw * 0.97], [R - 0.055, -hw * 1.0], [R - 0.02, -hw * 0.93], [R - 0.004, -hw * 0.78], [R, -hw * 0.4], [R, hw * 0.4], [R - 0.004, hw * 0.78], [R - 0.02, hw * 0.93], [R - 0.055, hw * 1.0], [r0 + 0.03, hw * 0.97], [r0, hw * 0.86]];
  const tyre = new THREE.LatheGeometry(prof.map(p => new THREE.Vector2(p[0], p[1])), 56).rotateZ(-Math.PI / 2);
  spin.add(new THREE.Mesh(tyre, mats.rubber));
  // Lettering ring: sharp when slow, a soft band when spinning fast.
  const letters = (blur: boolean) => canvasTexture(1024, 1024, (c, w) => {
    c.clearRect(0, 0, w, w); c.translate(w / 2, w / 2);
    if (blur) { c.globalAlpha = 0.3; c.strokeStyle = '#eef2f4'; c.lineWidth = w * 0.062; c.beginPath(); c.arc(0, 0, w * 0.412, 0, 7); c.stroke(); c.globalAlpha = 0.6; c.strokeStyle = '#2f7dff'; c.lineWidth = w * 0.014; c.beginPath(); c.arc(0, 0, w * 0.462, 0, 7); c.stroke(); return; }
    c.strokeStyle = '#2f7dff'; c.lineWidth = w * 0.017; for (const a of [0.55, 3.69]) { c.beginPath(); c.arc(0, 0, w * 0.462, a, a + 2.05); c.stroke(); }
    c.fillStyle = '#eef2f4'; c.font = `900 ${w * 0.078}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    const ring = (s: string, mid: number, gap: number) => [...s].forEach((ch, i) => { c.save(); c.rotate(mid + (i - (s.length - 1) / 2) * gap); c.translate(0, -w * 0.41); c.fillText(ch, 0, 0); c.restore(); });
    ring('KROSTA', 0, 0.15); ring('KROSTA', Math.PI, 0.15); c.font = `700 ${w * 0.045}px ${FONT}`; ring('FULL WET', Math.PI / 2, 0.085); ring('FULL WET', -Math.PI / 2, 0.085);
  });
  const ringGeo = new THREE.RingGeometry(r0 + 0.02, R - 0.024, 64, 1).rotateY(Math.PI / 2).translate(hw * 1.0 + 0.003, 0, 0), rp = ringGeo.attributes.position, ruv = ringGeo.attributes.uv;
  for (let i = 0; i < rp.count; i++) { ruv.setXY(i, 0.5 - rp.getZ(i) / (2 * R), 0.5 + rp.getY(i) / (2 * R)); const rr = Math.hypot(rp.getY(i), rp.getZ(i)); if (rr < R - 0.05) rp.setX(i, hw * 0.975 + 0.004); else rp.setX(i, hw * 0.94 + 0.004); }
  const lm = (blur: boolean) => new THREE.MeshStandardMaterial({ map: letters(blur), transparent: true, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2, depthWrite: false });
  const sharp = new THREE.Mesh(ringGeo, lm(false)), soft = new THREE.Mesh(ringGeo, lm(true)); sharp.name = 'sharp'; soft.name = 'soft'; spin.add(sharp, soft);
  // Rim: barrel, spokes, nut.
  const rim: THREE.BufferGeometry[] = [new THREE.LatheGeometry([[r0, -hw * 0.88], [r0 - 0.012, -hw * 0.4], [r0 - 0.03, hw * 0.3], [r0 - 0.012, hw * 0.78], [r0 + 0.008, hw * 0.9], [r0 + 0.004, hw * 0.8]].map(p => new THREE.Vector2(p[0], p[1])), 48).rotateZ(-Math.PI / 2)];
  for (let i = 0; i < 10; i++) for (const d of [-0.13, 0.13]) { const a = (i / 10) * Math.PI * 2; rim.push(strut(V(hw * 0.62, Math.cos(a) * 0.045, Math.sin(a) * 0.045), V(hw * 0.76, Math.cos(a + d) * (r0 - 0.012), Math.sin(a + d) * (r0 - 0.012)), 0.013, 0.8)); }
  rim.push(new THREE.CylinderGeometry(0.055, 0.065, 0.05, 20).rotateZ(-Math.PI / 2).translate(hw * 0.64, 0, 0));
  spin.add(new THREE.Mesh(merge(rim), mats.rim));
  spin.add(new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.06, 6).rotateZ(-Math.PI / 2).translate(hw * 0.78, 0, 0), mats.hub));
  spin.add(new THREE.Mesh(new THREE.CircleGeometry(r0 - 0.004, 32).rotateY(Math.PI / 2).translate(-hw * 0.2, 0, 0), mats.hub));
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.032, 40).rotateZ(-Math.PI / 2).translate(hw * 0.08, 0, 0), mats.disc); spin.add(disc);
  // Not spinning: brake duct and caliper on the inside.
  still.add(new THREE.Mesh(merge([new THREE.CylinderGeometry(0.2, 0.215, 0.1, 28).rotateZ(-Math.PI / 2).translate(-hw * 0.95, 0, 0), box(0.06, 0.2, front ? 0.16 : 0.12, -hw * 1.1, 0.02, front ? 0.17 : 0.15)]), mats.hub));
  return { spin, still, tyre };
}

interface Corner { root: THREE.Group; spin: THREE.Group; arms: THREE.Group; inner: THREE.Vector3; len: number; side: number; front: boolean; sharp: THREE.Material; soft: THREE.Material; }

export class CarModel {
  root = new THREE.Group();
  body = new THREE.Group();
  velocity = new THREE.Group();
  helmet = new THREE.Group();
  private corners: Corner[] = [];
  private disc: THREE.MeshStandardMaterial[] = [];
  private rain: THREE.MeshBasicMaterial;
  private wheelTop = V(0, 0, 0);
  private proxies: { mesh: THREE.Mesh; of: THREE.Object3D }[] = [];
  private steering = new THREE.Group();

  constructor(readonly livery: Livery, readonly index: number, private glows: Glows, env: THREE.Texture) {
    const L = livery, { carbon, beads } = kit();
    this.root.add(this.body); this.body.position.y = 0;
    const cb = carbon.clone(); cb.repeat.set(7, 7);
    const mats = {
      main: paint({ color: L.main }), accent: paint({ color: L.accent }), wing: paint({ color: L.rearWing }), nose: paint({ color: L.nose }),
      cockpit: paint({ color: L.cockpit }), trim: paint({ color: L.cockpitTrim }), halo: paint({ color: L.halo, map: L.number === 71 ? cb : null }, 3),
      carbon: new THREE.MeshPhysicalMaterial({ map: cb, color: '#c8ccd4', roughness: 0.55, metalness: 0.1, clearcoat: 0.35, clearcoatRoughness: 0.2, specularIntensity: 0.5, clearcoatNormalMap: beads, clearcoatNormalScale: new THREE.Vector2(0.4, 0.4) }),
      dark: new THREE.MeshStandardMaterial({ color: '#08090a', roughness: 0.75 }), metal: new THREE.MeshStandardMaterial({ color: '#8b9097', roughness: 0.3, metalness: 0.9 }),
      rubber: new THREE.MeshPhysicalMaterial({ map: this.tread(), roughness: 0.5, clearcoat: 0.5, clearcoatRoughness: 0.32 }),
      rim: new THREE.MeshPhysicalMaterial({ color: L.number === 71 ? '#1a1b1e' : '#16181d', roughness: 0.28, metalness: 0.75, clearcoat: 0.6 }),
    };
    for (const m of Object.values(mats)) { (m as THREE.MeshStandardMaterial).envMap = env; }
    const solid: Record<string, THREE.BufferGeometry[]> = {};
    const put = (k: keyof typeof mats, ...g: THREE.BufferGeometry[]) => (solid[k] ??= []).push(...g);
    const skin = (g: THREE.BufferGeometry, map: THREE.Texture) => { map.flipY = false; /* pictures start at the front of the car */ const m = paint({ map }); m.envMap = env; const o = new THREE.Mesh(g, m); this.body.add(o); return g; };
    const label = (g: THREE.BufferGeometry, map: THREE.Texture) => { map.anisotropy = 16; const m = paint({ map, transparent: true, polygonOffset: true, polygonOffsetFactor: -3, depthWrite: false }); m.envMap = env; const o = new THREE.Mesh(g, m); o.renderOrder = 1; this.body.add(o); };

    // --- body shells
    const shells = [skin(merge([loft(TUB, 44, 70), cap(TUB, 0, 1)]), tubTexture(L)), skin(loft(COVER, 40, 50), coverTexture(L))];
    for (const s of [1, -1]) {
      const S = s > 0 ? POD : mirrorX(POD); shells.push(skin(loft(S, 40, 50), podTexture(L, s > 0)));
      put('dark', cap(S, 0, 1, 0.9, 0.004)); put('trim', loft([[0.575, s * 0.52, 0.47, 0.43, 0.26, 4], [0.54, s * 0.52, 0.47, 0.44, 0.27, 4]], 40, 2));
      const wide = L.team.length > 7 ? 0.49 : 0.46, v0 = 0.17, mid = s > 0 ? 0.015 : 0.485, half = 0.062;
      label(decal(S, (a, b) => s > 0 ? [mid - half + b * half * 2, v0 + a * wide] : [mid + half - b * half * 2, v0 + (1 - a) * wide], 0.005, 26, 8), writing(L.team, L.ink, 1024, 160));
      // number on the engine cover, behind the airbox
      label(decal(COVER, (a, b) => s > 0 ? [0.03 + b * 0.14, 0.2 + a * 0.17] : [0.47 - b * 0.14, 0.2 + (1 - a) * 0.17], 0.006, 12, 12), writing(String(L.number), L.number === 71 ? '#08080a' : '#ffffff', 256, 200));
      // sponsor strip on the chassis side
      label(decal(TUB, (a, b) => s > 0 ? [0.03 + b * 0.05, 0.5 + a * 0.22] : [0.47 - b * 0.05, 0.5 + (1 - a) * 0.22], 0.005, 14, 4), writing(L.number === 71 ? 'NOCTIS FUEL' : 'LUMENAUT', L.number === 71 ? '#ffc400' : '#ffffff', 512, 72));
    }
    label(decal(TUB, (a, b) => [0.345 - a * 0.19, 0.335 - b * 0.135], 0.004, 14, 14), writing(String(L.number), L.number === 71 ? '#08080a' : '#ffffff', 256, 220));
    put('dark', cap(COVER, 0, 1, 0.84, 0.006));
    put('accent', loft([[-0.34, 0, 0.77, 0.27, 0.37, 2.7], [-0.38, 0, 0.77, 0.28, 0.38, 2.7]], 40, 2));
    const fin: [number, number][] = [[-0.75, 0.88], [-1.1, 0.93], [-1.75, 0.9], [-1.86, 0.62], [-1.75, 0.52], [-1.2, 0.8]];
    put('main', plate(fin, 0, 0.014));
    for (const s of [1, -1]) label(panel(V(s * 0.0125, 0.69, s > 0 ? -1.36 : -1.74), V(0, 0, s > 0 ? -0.38 : 0.38), V(0, 0.19, 0)), writing(String(L.number), L.ink, 256, 128));

    // --- floor, bargeboards, diffuser
    const half: [number, number][] = [[0.2, 1.0], [0.44, 0.92], [0.72, 0.62], [0.79, 0.3], [0.79, -0.75], [0.7, -1.02], [0.5, -1.16], [0.47, -1.5]];
    put('carbon', slab([...half, ...half.slice().reverse().map(([x, z]) => [-x, z] as [number, number])], 0.055, 0.03), box(0.3, 0.02, 2.9, 0, 0.044, -0.25));
    const ramp = grid2([[-0.47, 0.06, -1.48], [0.47, 0.06, -1.48], [-0.5, 0.3, -2.18], [0.5, 0.3, -2.18]]); put('carbon', ramp);
    for (const x of [-0.5, -0.3, -0.12, 0.12, 0.3, 0.5]) put('carbon', plate([[-1.5, 0.05], [-2.18, 0.07], [-2.2, 0.32], [-1.9, 0.22]], x, 0.012));
    for (const s of [1, -1]) {
      put('carbon', plate([[0.62, 0.08], [-0.75, 0.08], [-0.98, 0.15], [-0.7, 0.135], [0.5, 0.12]], s * 0.785, 0.01));
      for (let k = 0; k < 3; k++) put('carbon', plate([[1.0 - k * 0.1, 0.07], [0.6 - k * 0.05, 0.07], [0.62 - k * 0.05, 0.27 - k * 0.03], [0.86 - k * 0.1, 0.24 - k * 0.03]], s * (0.4 + k * 0.12), 0.009));
    }

    // --- front wing: four elements, endplates, nose pylons
    const FZ = ZF + 0.98, els = [[0, 0.075, 0.3, 0.05], [0.2, 0.118, 0.2, 0.2], [0.335, 0.168, 0.165, 0.33], [0.44, 0.225, 0.14, 0.46]];
    els.forEach(([dz, y, chord, ang], i) => {
      const g = wing(0.955, k => ({ z: FZ - dz - 0.2 * k ** 1.6, y: y + (i ? 0.03 * Math.sin(k * 3) : 0) + (k < 0.16 ? 0.012 : 0) - 0.02 * k * (i > 1 ? 1 : 0), chord: chord * (1 - 0.12 * k), angle: ang * (0.55 + 0.6 * smooth(0.1, 0.5, k) - 0.2 * k) }), 0.1, 0.06, 40);
      put(i === 0 ? 'carbon' : i === 3 ? 'nose' : i === 2 && L.number === 36 ? 'main' : i === 2 ? 'accent' : 'carbon', g);
    });
    for (const s of [1, -1]) {
      put(L.number === 71 ? 'main' : 'nose', plate([[FZ - 0.02, 0.045], [FZ - 0.1, 0.16], [FZ - 0.45, 0.31], [FZ - 0.74, 0.315], [FZ - 0.76, 0.045]], s * 0.965, 0.014));
      put('carbon', slab([[s * 0.955, FZ - 0.2], [s * 1.0, FZ - 0.25], [s * 1.0, FZ - 0.76], [s * 0.955, FZ - 0.76]], 0.04, 0.012), plate([[FZ - 0.02, 0.08], [FZ - 0.05, 0.215], [FZ - 0.24, 0.24], [FZ - 0.25, 0.09]], s * 0.085, 0.014));
      label(panel(V(s * 0.977, 0.1, s > 0 ? FZ - 0.42 : FZ - 0.72), V(0, 0, s > 0 ? -0.3 : 0.3), V(0, 0.15, 0)), writing(String(L.number), L.number === 71 ? '#08080a' : '#ffffff', 256, 128));
    }

    // --- rear wing: two planes, endplates, beam wing, swan-neck pylon
    const RZ = -1.98;
    put('wing', wing(0.485, () => ({ z: RZ, y: 0.79, chord: 0.3, angle: 0.2 }), 0.1, 0.09, 12), wing(0.485, () => ({ z: RZ - 0.25, y: 0.845, chord: 0.19, angle: 0.72 }), 0.09, 0.07, 12));
    put('carbon', wing(0.47, () => ({ z: -1.98, y: 0.4, chord: 0.2, angle: 0.35 }), 0.1, 0.08, 10));
    const ep: [number, number][] = [[RZ + 0.05, 0.93], [RZ + 0.07, 0.72], [RZ - 0.06, 0.5], [RZ - 0.12, 0.26], [RZ - 0.24, 0.26], [RZ - 0.34, 0.55], [RZ - 0.44, 0.72], [RZ - 0.45, 0.96], [RZ - 0.1, 0.965]];
    for (const s of [1, -1]) {
      put('wing', plate(ep, s * 0.495, 0.016));
      label(panel(V(s * 0.506, 0.71, s > 0 ? RZ + 0.03 : RZ - 0.41), V(0, 0, s > 0 ? -0.44 : 0.44), V(0, 0.19, 0)), writing(String(L.number), L.wingInk, 256, 128));
      put('carbon', plate([[-1.86, 0.36], [-2.0, 0.36], [-2.09, 0.8], [-2.02, 0.93], [-1.92, 0.9], [-1.93, 0.75]], s * 0.07, 0.014));
    }
    // Team name: on the upper flap seen from behind, and on the main plane seen from the front.
    const fa = 0.72, fz = RZ - 0.25, chord = 0.19, up = V(0, Math.sin(fa), -Math.cos(fa)), nBack = V(0, -Math.cos(fa), -Math.sin(fa));
    label(panel(V(0.46, 0.845, fz).addScaledVector(up, 0.02).addScaledVector(nBack, 0.018), V(-0.92, 0, 0), up.clone().multiplyScalar(chord * 0.92)), writing(L.team, L.wingInk, 1024, 180));
    label(panel(V(-0.46, 0.845, fz).addScaledVector(up, 0.02).addScaledVector(nBack, -0.012), V(0.92, 0, 0), up.clone().multiplyScalar(chord * 0.92)), writing(L.team, L.wingInk, 1024, 180));

    // --- rear crash structure and lights
    put('carbon', loft([[-1.9, 0, 0.33, 0.14, 0.16, 3], [-2.28, 0, 0.33, 0.1, 0.12, 3]], 20, 4));
    this.rain = new THREE.MeshBasicMaterial({ color: '#ff0a05' });
    const led: THREE.BufferGeometry[] = [];
    for (let y = 0; y < 4; y++) for (let x = 0; x < 3; x++) led.push(box(0.024, 0.024, 0.01, (x - 1) * 0.03, 0.285 + y * 0.03, -2.287));
    for (const s of [1, -1]) led.push(box(0.012, 0.2, 0.012, s * 0.495, 0.72, RZ - 0.445));
    this.body.add(new THREE.Mesh(merge(led), this.rain));
    put('dark', new THREE.CylinderGeometry(0.052, 0.058, 0.22, 20, 1, true).rotateX(Math.PI / 2).translate(0, 0.47, -2.15));
    const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(20, 19.7, 19) });
    const lamps: THREE.BufferGeometry[] = [];
    for (const s of [1, -1]) { lamps.push(new THREE.SphereGeometry(0.02, 12, 8).scale(1.3, 0.8, 0.6).translate(s * 0.178, 0.37, ZF + 0.12)); put('carbon', new THREE.SphereGeometry(0.03, 12, 8).scale(1.3, 0.85, 2.4).translate(s * 0.17, 0.37, ZF + 0.05)); }
    this.body.add(new THREE.Mesh(merge(lamps), lamp));

    // --- cockpit: opening, padded surround, wheel, driver, halo, mirrors
    put('dark', slab([[0.18, 0.72], [0.235, 0.5], [0.25, -0.3], [-0.25, -0.3], [-0.235, 0.5], [-0.18, 0.72]], 0.6, 0.022));
    const pad = new THREE.CatmullRomCurve3([V(0.2, 0.6, 0.76), V(0.275, 0.63, 0.5), V(0.295, 0.665, 0.1), V(0.27, 0.7, -0.2), V(0.15, 0.72, -0.36), V(-0.15, 0.72, -0.36), V(-0.27, 0.7, -0.2), V(-0.295, 0.665, 0.1), V(-0.275, 0.63, 0.5), V(-0.2, 0.6, 0.76)]);
    const surround = new THREE.TubeGeometry(pad, 60, 0.062, 12); put('cockpit', surround);
    const trimCurve = new THREE.CatmullRomCurve3(pad.points.slice(1, 9).map(p => V(p.x * 0.985, p.y + 0.062, p.z))); put('trim', new THREE.TubeGeometry(trimCurve, 50, 0.016, 8));
    put('dark', new THREE.SphereGeometry(0.25, 20, 12).scale(0.92, 0.55, 0.8).translate(0, 0.56, -0.08));
    const wheel = [box(0.2, 0.11, 0.025, 0, 0, 0), box(0.045, 0.13, 0.035, 0.115, 0, -0.005), box(0.045, 0.13, 0.035, -0.115, 0, -0.005)];
    const sw = new THREE.Mesh(merge(wheel), mats.carbon), screen = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.055).rotateY(Math.PI).translate(0, 0.012, -0.014), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 0.9, 0.55) }));
    this.steering.add(sw, screen); this.steering.position.set(0, 0.645, 0.4); this.steering.rotation.x = 0.35; this.body.add(this.steering);
    for (const s of [1, -1]) this.steering.add(new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 8).scale(0.9, 1.25, 1).translate(s * 0.115, 0, -0.02), paint({ color: L.helmet2, clearcoat: 0.2 })));
    this.buildHelmet(env); this.helmet.position.set(0, 0.735, -0.06); this.body.add(this.helmet);
    const hoop = new THREE.CatmullRomCurve3([V(0.3, 0.71, -0.42), V(0.335, 0.795, -0.3), V(0.335, 0.86, 0.0), V(0.255, 0.885, 0.3), V(0.1, 0.885, 0.47), V(0, 0.882, 0.5), V(-0.1, 0.885, 0.47), V(-0.255, 0.885, 0.3), V(-0.335, 0.86, 0.0), V(-0.335, 0.795, -0.3), V(-0.3, 0.71, -0.42)]);
    const halo = new THREE.TubeGeometry(hoop, 90, 0.029, 12); put('halo', halo);
    put('halo', loft([[0.0, 0, 0, 0.05, 0.075, 2.2], [0.27, 0, 0, 0.032, 0.05, 2.2]], 16, 4).rotateX(-1.06).translate(0, 0.62, 0.745 - 0.09));
    put('carbon', box(0.12, 0.05, 0.1, 0, 0.965, -0.45));
    for (const s of [1, -1]) {
      put('main', loft([[0.66, s * 0.61, 0.725, 0.13, 0.05, 3], [0.62, s * 0.61, 0.725, 0.19, 0.085, 3.5], [0.52, s * 0.61, 0.725, 0.2, 0.09, 4]], 24, 8));
      put('metal', panel(V(s * 0.61 + 0.085, 0.69, 0.518), V(-0.17, 0, 0), V(0, 0.07, 0)));
      put('carbon', strut(V(s * 0.3, 0.6, 0.62), V(s * 0.54, 0.7, 0.6), 0.02, 0.4), strut(V(s * 0.56, 0.58, 0.46), V(s * 0.62, 0.69, 0.56), 0.016, 0.4));
    }

    for (const k in solid) this.body.add(new THREE.Mesh(merge(solid[k]), mats[k as keyof typeof mats]));

    // --- wheels and suspension
    for (let i = 0; i < 4; i++) {
      const front = i < 2, side = i % 2 ? -1 : 1, width = front ? 0.305 : 0.4, tx = front ? CAR.trackF : CAR.trackR, z = front ? ZF : ZR;
      const disc = new THREE.MeshStandardMaterial({ color: '#23211f', roughness: 0.55, metalness: 0.5, emissive: '#ff4a0a', emissiveIntensity: 0 }); this.disc.push(disc);
      const w = buildWheel(width, front, { rubber: mats.rubber, rim: mats.rim, disc, hub: mats.dark }), root = new THREE.Group();
      root.position.set(side * tx, CAR.wheelR, z); if (side < 0) { w.spin.rotation.y = Math.PI; w.still.rotation.y = Math.PI; }
      const holder = new THREE.Group(); holder.add(w.spin, w.still); root.add(holder); this.root.add(root);
      const inX = front ? 0.15 : 0.14, inner = V(side * inX, 0.36, z), outX = side * (tx - width / 2 - 0.02), arms = new THREE.Group(), rel = (x: number, y: number, dz: number) => V(x - inner.x, y - inner.y, dz);
      const hubL = rel(outX, 0.24, 0), hubU = rel(outX, 0.475, 0), A: THREE.BufferGeometry[] = [
        strut(rel(side * inX, 0.25, 0.32), hubL, 0.021, 0.38), strut(rel(side * inX, 0.25, -0.3), hubL, 0.021, 0.38),
        strut(rel(side * inX, front ? 0.5 : 0.44, 0.3), hubU, 0.019, 0.38), strut(rel(side * inX, front ? 0.5 : 0.44, -0.27), hubU, 0.019, 0.38),
        strut(rel(side * inX, front ? 0.49 : 0.24, 0.03), front ? hubL : hubU, 0.016, 0.7), strut(rel(side * inX, 0.36, front ? 0.17 : -0.17), rel(outX, 0.36, front ? 0.13 : -0.13), 0.014, 0.6),
      ];
      if (!front) A.push(new THREE.CylinderGeometry(0.03, 0.03, Math.abs(outX - inner.x), 12).rotateZ(Math.PI / 2).translate((outX - inner.x) / 2, 0, 0));
      arms.add(new THREE.Mesh(merge(A), mats.carbon)); arms.position.copy(inner); this.body.add(arms);
      this.corners.push({ root, spin: w.spin, arms, inner, len: Math.abs(outX - inner.x), side, front, sharp: (w.spin.getObjectByName('sharp') as THREE.Mesh).material as THREE.Material, soft: (w.spin.getObjectByName('soft') as THREE.Mesh).material as THREE.Material });
      this.proxy(w.tyre, holder);
    }
    this.proxy(merge([...shells, ...Object.values(solid).flat(), new THREE.SphereGeometry(0.139, 24, 16).scale(0.94, 1.02, 1.1).translate(0, 0.735, -0.06), box(0.28, 0.14, 0.05, 0, 0.645, 0.4)]), this.body);
  }

  private tread() {
    const rng = makeRng(this.index + 3);
    return canvasTexture(1024, 256, (c, w, h) => {
      c.fillStyle = '#17181a'; c.fillRect(0, 0, w, h);
      for (let i = 0; i < 2600; i++) { c.fillStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '70,72,76'},${rng() * 0.14})`; c.fillRect(rng() * w, rng() * h, 3, 2); }
      c.strokeStyle = '#030304'; c.lineWidth = 7; // v runs across the tyre; the tread is the middle part
      for (const y of [0.44, 0.5, 0.56]) { c.beginPath(); c.moveTo(0, h * y); c.lineTo(w, h * y); c.stroke(); }
      c.lineWidth = 6; for (let i = 0; i < 48; i++) { const x = (i / 48) * w; c.beginPath(); c.moveTo(x, h * 0.36); c.lineTo(x + 16, h * 0.49); c.moveTo(x + 27, h * 0.64); c.lineTo(x + 11, h * 0.51); c.stroke(); }
    }, true);
  }

  private buildHelmet(env: THREE.Texture) {
    const L = this.livery, tex = canvasTexture(1024, 512, (c, w, h) => {
      c.fillStyle = L.helmet; c.fillRect(0, 0, w, h); c.fillStyle = L.helmet2;
      c.fillRect(0, h * 0.16, w, h * 0.07); c.fillRect(0, h * 0.72, w, h * 0.09);
      for (let i = 0; i < 6; i++) { const x = (i / 6) * w; c.beginPath(); c.moveTo(x, h * 0.72); c.lineTo(x + w * 0.1, h * 0.23); c.lineTo(x + w * 0.125, h * 0.23); c.lineTo(x + w * 0.04, h * 0.72); c.fill(); }
      c.fillStyle = '#101114'; c.font = `900 72px ${FONT}`; c.textAlign = 'center'; for (const x of [0.02, 0.5]) c.fillText(String(L.number), (x + 0.0) * w, h * 0.6);
    });
    const shell = paint({ map: tex }, 3); shell.envMap = env;
    this.helmet.add(new THREE.Mesh(new THREE.SphereGeometry(0.133, 36, 24).scale(0.94, 1.02, 1.1), shell));
    const visor = new THREE.MeshPhysicalMaterial({ color: '#050608', roughness: 0.06, metalness: 0.6, clearcoat: 1, envMap: env, envMapIntensity: 2 });
    this.helmet.add(new THREE.Mesh(new THREE.SphereGeometry(0.1365, 32, 10, Math.PI * 0.5 - 1.15 + 0, 2.3, 1.2, 0.56).scale(0.94, 1.02, 1.1), visor));
    this.helmet.add(new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.1, 20).translate(0, -0.14, -0.01), new THREE.MeshStandardMaterial({ color: '#101114', roughness: 0.8 })));
  }

  private proxy(g: THREE.BufferGeometry, of: THREE.Object3D) {
    const mesh = new THREE.Mesh(g, velocityMaterial()); mesh.matrixAutoUpdate = false; mesh.frustumCulled = false;
    this.velocity.add(mesh); this.proxies.push({ mesh, of });
  }

  apply(p: Pose, time: number, cut: boolean) {
    this.root.position.set(p.x, 0, p.z); this.root.rotation.y = p.yaw;
    const rumble = p.kerb * 0.006 * Math.sin(time * 190);
    this.body.position.y = p.heave + rumble + 0.004 * Math.sin(p.spinF * 0.21); this.body.rotation.set(p.pitch, 0, p.roll);
    this.corners.forEach((c, i) => {
      const lift = p.susp[i]; c.root.position.y = CAR.wheelR + lift;
      c.root.rotation.y = c.front ? p.steer * 1.25 : 0;
      c.spin.rotation.x = c.front ? p.spinF : p.spinR;
      // Suspension arms pivot at the chassis so they always meet the wheel.
      this.wheelTop.set(c.inner.x, c.inner.y, c.inner.z).applyEuler(this.body.rotation);
      const dy = CAR.wheelR + lift - (this.wheelTop.y + this.body.position.y) - (CAR.wheelR - c.inner.y);
      c.arms.rotation.z = c.side * Math.atan2(dy, c.len) - p.roll;
      const fast = smooth(9, 26, p.speed); c.sharp.opacity = 1 - fast; c.soft.opacity = fast; c.sharp.visible = fast < 0.99; c.soft.visible = fast > 0.01;
      const heat = clamp(p.heat * (c.front ? 1.1 : 0.8), 0, 1);
      this.disc[i].emissive.setRGB(1, 0.12 + 0.3 * heat * heat, 0.015 + 0.06 * heat ** 3); this.disc[i].emissiveIntensity = heat ** 1.7 * 9;
    });
    this.steering.rotation.z = -p.steer * 4.5;
    this.helmet.rotation.set(0.03 + p.pitch * 1.5, clamp(p.steer * 2, -0.3, 0.3), clamp(p.steer * 1.4, -0.14, 0.14));

    const flash = (time * 4) % 1 < 0.55 ? 1 : 0.07;
    this.rain.color.setRGB(13 * flash + 0.4, 0.3 * flash, 0.16 * flash);
    this.root.updateMatrixWorld(true);
    const i = this.index, m = this.body.matrixWorld, w = this.root.matrixWorld;
    G.uHeadPos.value[i].set(0, 0.37, ZF + 0.2).applyMatrix4(m); G.uTailPos.value[i].set(0, 0.36, -2.4).applyMatrix4(m);
    G.uHeadDir.value[i].set(0, -0.012, 1).transformDirection(w); G.uCarSide.value[i].set(1, 0, 0).transformDirection(w);
    if (i) G.uTailOn.value.y = flash; else G.uTailOn.value.x = flash;
    const q = V(0, 0, 0), b = i * 4;
    for (const s of [0, 1]) { q.set(s ? 0.178 : -0.178, 0.37, ZF + 0.14).applyMatrix4(m); const face = this.facing(q, 1); this.glows.set(b + s, q.x, q.y, q.z, 1.7 * face, 1.67 * face, 1.6 * face); }
    q.set(0, 0.33, -2.3).applyMatrix4(m); const back = this.facing(q, -1) * flash; this.glows.set(b + 2, q.x, q.y, q.z, 3.6 * back, 0.08 * back, 0.04 * back);
    q.set(0, 0.75, RZ_GLOW).applyMatrix4(m); this.glows.set(b + 3, q.x, q.y, q.z, 0.6 * back, 0.015 * back, 0.01 * back);

    for (const { mesh, of } of this.proxies) {
      const prev = (mesh.material as THREE.ShaderMaterial).uniforms.uPrevModel.value as THREE.Matrix4;
      prev.copy(mesh.matrix); mesh.matrix.copy(of.matrixWorld); if (cut) prev.copy(mesh.matrix); mesh.matrixWorldNeedsUpdate = true;
    }
  }

  eye = V(0, 0, 0);
  /** 1 when the light at p points at the viewer. */
  private facing(p: THREE.Vector3, dir: 1 | -1) {
    const d = this.eye.clone().sub(p).normalize(); return smooth(0.25, 0.85, d.dot(G.uHeadDir.value[this.index]) * dir);
  }
}
const RZ_GLOW = -2.45;

function grid2(p: number[][]) {
  const g = new THREE.BufferGeometry(), [a, b, c, d] = p, top = (q: number[]) => [q[0], q[1] + 0.02, q[2]];
  const tris = [a, b, c, b, d, c, ...[a, c, b, b, c, d].map(top)];
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(tris.flatMap(q => [q[0], q[2]]), 2)); g.computeVertexNormals(); return g;
}
