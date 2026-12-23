import { clamp, damp, lerp, smooth, wobble, wrapAngle } from '../util';
import { CAR, GEAR_TOP, RPM_MAX, TYRE } from './constants';
import { HALF_WIDTH, KERB_WIDTH, place, project, sample, type Track } from './track';

export interface Controls { throttle: number; brake: number; steer: number; }

/** Everything the renderer needs, so it can be interpolated and replayed. */
export interface Pose {
  x: number; z: number; yaw: number;
  pitch: number; roll: number; heave: number;
  steer: number; spinF: number; spinR: number;
  susp: number[];
  heat: number; brake: number; throttle: number;
  speed: number; rpm: number; gear: number; slip: number; kerb: number;
}

const tyreCurve = (a: number) => Math.sin(1.38 * Math.atan(14 * a));

export class Car {
  x = 0; z = 0; yaw = 0;
  u = 0; v = 0; r = 0;           // forward, leftward and yaw velocity in the car frame
  ax = 0; ay = 0;
  steer = 0;
  gear = 1; rpm = 5000; shiftCut = 0; shifted = 0;
  throttle = 0; brake = 0;
  pitch = 0; roll = 0; heave = 0;
  private pitchV = 0; private rollV = 0;
  spinF = 0; spinR = 0; susp = [0, 0, 0, 0];
  heat = 0; slip = 0; kerb = 0; offTrack = 0; hit = 0;
  tow = 0;
  s = 0; n = 0; dist = 0;
  assist = 0;                    // steering help for the player

  constructor(readonly track: Track, readonly index: number) {}

  put(dist: number, n: number, speed: number) {
    const L = this.track.length, s = ((dist % L) + L) % L, p = place(this.track, s, n);
    Object.assign(this, { x: p.x, z: p.z, yaw: Math.atan2(p.tx, p.tz), u: speed, v: 0, r: speed * sample(this.track, this.track.k, s), ax: 0, ay: 0,
      steer: 0, pitch: 0, roll: 0, heave: 0, pitchV: 0, rollV: 0, heat: 0, slip: 0, kerb: 0, offTrack: 0, hit: 0, tow: 0, shiftCut: 0, throttle: 0, brake: 0, s, n, dist });
    this.gear = 1;
    while (this.gear < 8 && speed > GEAR_TOP[this.gear - 1] * 0.96) this.gear++;
    this.rpm = clamp((speed / GEAR_TOP[this.gear - 1]) * RPM_MAX, 4200, RPM_MAX);
  }

  get speed() { return Math.hypot(this.u, this.v); }

  step(dt: number, c: Controls) {
    const t = this.track;
    this.throttle += (c.throttle - this.throttle) * damp(18, dt);
    this.brake += (c.brake - this.brake) * damp(22, dt);
    this.gearbox(dt);
    const surf = this.surface();
    const SUB = 3, h = dt / SUB;
    for (let i = 0; i < SUB; i++) this.integrate(h, c.steer, surf.grip, surf.drag);

    const before = this.s, p = project(t, this.x, this.z, this.s);
    this.s = p.s; this.n = p.n;
    let d = this.s - before;
    if (d < -t.length / 2) d += t.length; else if (d > t.length / 2) d -= t.length;
    this.dist += d;
    this.barriers();
    this.visuals(dt, surf.kerb);
  }

  private surface() {
    const over = Math.abs(this.n) + 0.8 - HALF_WIDTH, t = this.track, left = this.n > 0;
    if (over <= 0) { this.offTrack = 0; return { grip: 1, drag: 0, kerb: 0 }; }
    const kerb = sample(t, left ? t.kerbL : t.kerbR, this.s);
    if (over < KERB_WIDTH && kerb > 0.5) { this.offTrack = 0; return { grip: 0.95, drag: 0, kerb: smooth(0, 0.4, over) }; }
    const green = sample(t, left ? t.greenL : t.greenR, this.s), gravel = sample(t, left ? t.gravelL : t.gravelR, this.s);
    this.offTrack = smooth(0, 2, over);
    if (green > 0.5 && over < 5 || t.pit[Math.floor(this.s) % t.count] > 0.5) return { grip: 0.9, drag: 0, kerb: 0 };
    return { grip: lerp(1, 0.58, this.offTrack), drag: this.offTrack * (gravel > 0.5 ? 5 : 1.6), kerb: this.offTrack * 0.5 };
  }

  private gearbox(dt: number) {
    this.shiftCut = Math.max(0, this.shiftCut - dt);
    this.shifted = Math.max(0, this.shifted - dt);
    const want = (this.u / GEAR_TOP[this.gear - 1]) * RPM_MAX;
    if (want > RPM_MAX * 0.975 && this.gear < 8 && this.shiftCut === 0) { this.gear++; this.shiftCut = 0.05; this.shifted = 0.12; }
    else if (this.gear > 1 && this.shiftCut === 0 && this.u < GEAR_TOP[this.gear - 2] * 0.86) { this.gear--; this.shiftCut = 0.07; }
    const spin = 1 + Math.min(0.25, this.slip * 0.25) * this.throttle;
    const target = clamp((this.u / GEAR_TOP[this.gear - 1]) * RPM_MAX * spin, 4200 + this.throttle * 2500, RPM_MAX);
    this.rpm += (target - this.rpm) * damp(30, dt);
  }

  private integrate(h: number, input: number, grip: number, extraDrag: number) {
    const { mass, mu, cl, cd, power } = TYRE;
    const speed2 = this.u * this.u, forward = Math.max(this.u, 0);
    const down = cl * speed2 * (1 - this.tow * 0.12);
    const shift = (mass * this.ax * CAR.cgHeight) / CAR.base;
    const fzF = Math.max(500, (mass * 9.81 * CAR.rear) / CAR.base + down * 0.44 - shift);
    const fzR = Math.max(500, (mass * 9.81 * CAR.front) / CAR.base + down * 0.56 + shift);

    // Steering: angle needed for the available grip plus a margin, so full lock is always usable.
    const cap = mu * (9.81 + (cl * speed2) / mass);
    const lock = Math.min(0.36, (CAR.base * cap) / Math.max(speed2, 30) + 0.075);
    const beta = Math.atan2(this.v - CAR.rear * this.r, Math.max(this.u, 4));
    let want = this.assist ? input * lock + clamp(beta, -0.35, 0.35) * this.assist : input;
    want = clamp(want, -0.4, 0.4);
    this.steer += clamp(want - this.steer, -3.2 * h, 3.2 * h);

    const aF = Math.atan2(this.v + CAR.front * this.r, Math.max(this.u, 3)) - this.steer, aR = beta;
    const capF = mu * grip * fzF, capR = mu * grip * 1.1 * fzR;
    const engine = this.shiftCut > 0 ? 0 : Math.min(power / Math.max(this.u, 8), 14500) * this.throttle;
    const coast = this.throttle < 0.05 ? 900 : 0;
    const dir = this.u > 0.3 ? 1 : 0, brakes = this.brake * mu * grip * (fzF + fzR) * 0.92 * dir;
    const fxF = -Math.min(brakes * 0.64, capF * 0.93);
    let fxR = engine - brakes * 0.36 - coast * dir;
    // Mild traction control: a slide on the throttle is possible, a pirouette is rare.
    const limitR = capR * (this.assist ? 0.88 : 0.78);
    this.slip = clamp(Math.abs(fxR) / capR - 0.8, 0, 1) + clamp(Math.abs(aR) * 5 - 0.35, 0, 1);
    fxR = clamp(fxR, -limitR, limitR);
    const low = smooth(1, 6, this.u);
    const fyF = -capF * tyreCurve(aF) * Math.sqrt(1 - Math.min(0.88, (fxF / capF) ** 2)) * low;
    const fyR = -capR * tyreCurve(aR) * Math.sqrt(1 - Math.min(0.86, (fxR / capR) ** 2)) * low;

    const drag = (cd * (1 - this.tow * 0.34) * speed2 + 140) * dir + extraDrag * mass * smooth(0, 8, forward);
    const fx = fxF * Math.cos(this.steer) - fyF * Math.sin(this.steer) + fxR - drag;
    const fy = fyF * Math.cos(this.steer) + fyR;
    const mz = CAR.front * fyF * Math.cos(this.steer) - CAR.rear * fyR;
    const ax = fx / mass, ay = fy / mass;
    this.u += (ax + this.v * this.r) * h;
    this.v += (ay - this.u * this.r) * h;
    this.r += (mz / CAR.inertia) * h;
    this.r *= 1 - 1.4 * h;
    if (this.u < 6) { // walking pace: follow the steered wheels
      const b = damp(12 * (1 - low), h);
      this.v += (0 - this.v) * b;
      this.r += ((this.u * Math.tan(this.steer)) / CAR.base - this.r) * b;
      if (this.brake > 0.1 && this.u < 0.4) this.u = Math.max(0, this.u);
    }
    this.ax += (ax - this.ax) * damp(25, h);
    this.ay += (ay - this.ay) * damp(25, h);
    const sn = Math.sin(this.yaw), cs = Math.cos(this.yaw);
    this.x += (this.u * sn + this.v * cs) * h;
    this.z += (this.u * cs - this.v * sn) * h;
    this.yaw = wrapAngle(this.yaw + this.r * h);
  }

  /** No corner of the car may pass the barrier: push back, scrub speed and straighten up. */
  private barriers() {
    const t = this.track, i = Math.floor((this.s / t.length) * t.count) % t.count;
    const rel = wrapAngle(this.yaw - Math.atan2(t.tx[i], t.tz[i]));
    const reach = Math.abs(Math.sin(rel)) * CAR.halfLen + Math.abs(Math.cos(rel)) * CAR.halfWid + 0.12;
    const over = this.n > 0 ? this.n + reach - sample(t, t.barL, this.s) : -(this.n - reach) - sample(t, t.barR, this.s);
    this.hit *= 0.9;
    if (over <= 0) return;
    const side = this.n > 0 ? 1 : -1, lx = t.tz[i], lz = -t.tx[i];
    this.x -= lx * over * side; this.z -= lz * over * side; this.n -= over * side;
    const sn = Math.sin(this.yaw), cs = Math.cos(this.yaw);
    let wx = this.u * sn + this.v * cs, wz = this.u * cs - this.v * sn;
    const out = (wx * lx + wz * lz) * side;
    if (out > 0) {
      wx -= lx * side * out * 1.25; wz -= lz * side * out * 1.25;
      const scrub = 1 - Math.min(0.5, out * 0.025 + 0.004);
      wx *= scrub; wz *= scrub;
      this.hit = Math.max(this.hit, Math.min(1, out / 8));
      this.r = this.r * 0.6 - rel * 1.6;
    }
    this.u = wx * sn + wz * cs; this.v = wx * cs - wz * sn;
  }

  private visuals(dt: number, kerb: number) {
    this.pitchV += ((-this.ax * 0.00085 - this.pitch) * 260 - this.pitchV * 20) * dt; this.pitch += this.pitchV * dt;
    this.rollV += ((this.ay * 0.00105 - this.roll) * 260 - this.rollV * 20) * dt; this.roll += this.rollV * dt;
    const squat = (TYRE.cl * this.u * this.u) / 20000 * 0.014;
    this.heave += (-squat - this.heave) * damp(10, dt);
    this.kerb += (kerb - this.kerb) * damp(20, dt);
    const road = 0.0035 * smooth(5, 50, this.u);
    for (let i = 0; i < 4; i++) {
      const z = i < 2 ? CAR.front : -CAR.rear, side = i % 2 ? -1 : 1, onKerb = side * this.n > 0 ? this.kerb : 0;
      const at = this.dist + z;
      this.susp[i] = wobble(at * 0.45, i + 1) * road + onKerb * (0.03 + 0.018 * Math.abs(Math.sin(at * 3.1)));
    }
    const locked = this.brake > 0.96 && this.u > 8 ? 0.93 : 1;
    this.spinF += (this.u / CAR.wheelR) * locked * dt;
    this.spinR += (this.u / CAR.wheelR) * (1 + this.throttle * Math.min(0.3, this.slip * 0.3)) * dt;
    const heating = this.brake * smooth(12, 60, this.u);
    this.heat += (heating - this.heat) * damp(heating > this.heat ? 3.2 : 0.9, dt);
  }

  pose(): Pose {
    return { x: this.x, z: this.z, yaw: this.yaw, pitch: this.pitch, roll: this.roll, heave: this.heave, steer: this.steer,
      spinF: this.spinF, spinR: this.spinR, susp: this.susp.slice(), heat: this.heat, brake: this.brake, throttle: this.throttle,
      speed: this.speed, rpm: this.rpm, gear: this.gear, slip: this.slip, kerb: this.kerb };
  }
}

export function mixPose(a: Pose, b: Pose, t: number): Pose {
  const o = { ...b, susp: b.susp.map((v, i) => lerp(a.susp[i], v, t)) };
  for (const k of ['x', 'z', 'pitch', 'roll', 'heave', 'steer', 'spinF', 'spinR', 'heat', 'brake', 'throttle', 'speed', 'rpm', 'slip', 'kerb'] as const) o[k] = lerp(a[k], b[k], t);
  o.yaw = a.yaw + wrapAngle(b.yaw - a.yaw) * t;
  return o;
}
