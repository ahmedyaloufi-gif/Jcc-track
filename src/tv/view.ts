import * as THREE from 'three';
import type { Pose } from '../sim/car';
import type { View } from '../gfx/pipeline';
import { clamp, damp, lerp, smooth, wobble, wrapAngle } from '../util';
import type { Mix } from '../audio';

export interface Shot extends View { mix: Mix; own: [number, number]; subject: number; }
export const newShot = (): Shot => ({ camera: new THREE.PerspectiveCamera(50, 1.78, 0.2, 2600), focus: 20, aperture: 0, lens: 0, shutter: 0.011, exposure: 1, velocity: new THREE.Vector3(), cut: true, mix: 'chase', own: [1, 1], subject: 0 });

const E = new THREE.Euler(), M = new THREE.Matrix4(), Q = new THREE.Quaternion();
/** World position of a point fixed to a car's body. */
export function onCar(p: Pose, x: number, y: number, z: number, out = new THREE.Vector3()) {
  M.makeRotationY(p.yaw).multiply(new THREE.Matrix4().makeRotationFromEuler(E.set(p.pitch, 0, p.roll))).setPosition(p.x, p.heave, p.z);
  return out.set(x, y, z).applyMatrix4(M);
}

/** Rigidly mounted on-car camera with engine buzz and kerb knocks. */
export function mounted(v: Shot, p: Pose, at: [number, number, number], look: [number, number, number], fov: number, time: number) {
  const c = v.camera, buzz = 0.0012 + 0.0022 * (p.rpm / 12000) * p.throttle + p.kerb * 0.012;
  onCar(p, ...at, c.position);
  c.up.set(0, 1, 0).applyQuaternion(Q.setFromEuler(E.set(0, p.yaw, 0))).applyAxisAngle(new THREE.Vector3(Math.sin(p.yaw), 0, Math.cos(p.yaw)), p.roll * 0.9);
  const t = onCar(p, ...look);
  const d = c.position.distanceTo(t);
  t.x += wobble(time * 31, 1) * buzz * d; t.y += wobble(time * 37, 2) * buzz * d; t.z += wobble(time * 29, 3) * buzz * d;
  c.lookAt(t); c.fov = fov; c.near = 0.06; v.aperture = 0; v.focus = 10; v.shutter = 0.012;
}

export const PLAY_CAMS = ['chase', 'onboard', 'rear'] as const;
export type PlayCam = (typeof PLAY_CAMS)[number];

/** The three cameras the player can drive from. */
export class PlayCamera {
  mode: PlayCam = 'chase';
  private yaw = 0; private pull = 0; private last = 0;
  update(v: Shot, poses: [Pose, Pose], me: number, time: number, dt: number) {
    const p = poses[me], k = smooth(20, 85, p.speed);
    v.own = [1, 1]; v.exposure = 1; v.lens = 0; v.subject = me;
    if (this.mode === 'onboard') {
      mounted(v, p, [0, 1.085, -0.5], [clamp(p.steer * 5, -1.2, 1.2), 0.62, 6], 68 + k * 8, time); v.lens = 0.9; v.mix = 'onboard'; v.own[me] = 0.5; return;
    }
    if (this.mode === 'rear') { mounted(v, p, [0, 1.2, -1.3], [0, 0.95, -8], 64, time); v.lens = 0.35; v.mix = 'rear'; v.own[me] = 0.4; return; }
    if (v.cut) { this.yaw = p.yaw; this.pull = 0; this.last = p.speed; }
    this.yaw += wrapAngle(p.yaw - this.yaw) * damp(7.5, dt);
    const acc = dt > 0 ? (p.speed - this.last) / dt : 0; this.last = p.speed;
    this.pull += (clamp(acc * 0.022, -0.8, 0.35) - this.pull) * damp(4, dt);
    const c = v.camera, d = 5.9 + this.pull + k * 0.5, s = Math.sin(this.yaw), q = Math.cos(this.yaw), sh = 0.012 * k + p.kerb * 0.03;
    c.position.set(p.x - s * d + wobble(time * 9, 1) * sh, 1.72 + wobble(time * 11, 2) * sh, p.z - q * d);
    c.up.set(0, 1, 0); c.lookAt(p.x + Math.sin(p.yaw) * 5, 0.72, p.z + Math.cos(p.yaw) * 5);
    c.fov = 56 + k * 12; c.near = 0.2; v.aperture = 0; v.shutter = 0.012; v.mix = 'chase'; v.own[me] = 0.3; v.lens = 0.12 * k;
  }
}

/** A camera operator: pans late, drifts, and hunts for focus after each cut. */
export class Operator {
  private aim = new THREE.Vector3(); private vel = new THREE.Vector3(); private fov = 30; private fresh = false;
  frame(v: Shot, pos: THREE.Vector3, target: THREE.Vector3, o: { t: number; dt: number; fov: number; lag?: number; shake?: number; aperture?: number; roll?: number; lead?: THREE.Vector3; focusOn?: THREE.Vector3 }) {
    const c = v.camera, lag = o.lag ?? 9;
    const goal = target.clone(); if (o.lead) goal.add(o.lead);
    if (v.cut) { this.aim.copy(goal); this.vel.set(0, 0, 0); this.fov = o.fov * 1.04; this.fresh = true; }
    else if (this.fresh && o.dt > 0) { this.fresh = false; this.vel.copy(goal).sub(this.aim).multiplyScalar(0.96 / o.dt); this.aim.copy(goal); }
    else {
      // Critically damped spring that already knows the target's speed, so the pan is late but does not trail off.
      const before = this.aim.clone(), k = damp(lag, o.dt); this.aim.add(this.vel.clone().multiplyScalar(o.dt)).lerp(goal, k);
      if (o.dt > 0) this.vel.lerp(this.aim.clone().sub(before).divideScalar(o.dt), damp(lag * 0.8, o.dt));
    }
    this.fov = lerp(this.fov, o.fov, damp(4, o.dt));
    const d = pos.distanceTo(this.aim), a = (o.shake ?? 1) * 0.0009 * Math.sqrt(this.fov / 12) * d, T = o.t + 40;
    const look = this.aim.clone(); look.x += wobble(T * 2.3, 5) * a; look.z += wobble(T * 2.1, 6) * a; look.y += (wobble(T * 2.9, 7) + 0.35 * wobble(T * 11, 8)) * a;
    c.position.copy(pos); c.position.y += wobble(T * 1.7, 9) * 0.01;
    c.up.set(0, 1, 0); c.lookAt(look); if (o.roll) c.rotateZ(o.roll);
    c.fov = this.fov; c.near = 0.15;
    const f = pos.distanceTo(o.focusOn ?? target); v.focus = f * (1 + 0.3 * Math.exp(-o.t * 3.4) * Math.cos(o.t * 9));
    v.aperture = o.aperture ?? 0;
  }
}
