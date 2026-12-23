import { clamp, makeRng, smooth } from '../util';
import { STEP } from '../loop';
import { Car, mixPose, type Controls, type Pose } from './car';
import { Driver } from './driver';
import type { Track } from './track';

export interface Frame { time: number; poses: [Pose, Pose]; }
export const TEAMS = [
  { number: 71, team: 'BRUNO VEKK', color: '#ffd400' },
  { number: 36, team: 'DRAXEL', color: '#1f49d8' },
] as const;

const KEEP = Math.ceil(6 / STEP);

/** Two cars, one lap. Index 0 is car 71, index 1 is car 36. */
export class Race {
  time = 0;
  cars: [Car, Car];
  drivers: [Driver, Driver];
  player = -1;
  controls: Controls = { throttle: 0, brake: 0, steer: 0 };
  /** Exact time each car crossed the line at the end of the lap. */
  finish: [number, number] = [0, 0];
  finishDist: number;
  frames: Frame[] = [];
  contact = 0;
  /** Above 1 the drivers stop saving the car and run flat out (used for the sprint to the flag). */
  boost = 1;
  /** Called every step: used to throw spray. */
  onStep: ((race: Race, dt: number) => void) | null = null;
  private trail: { d: number; t: number }[][] = [[], []];

  constructor(readonly track: Track, seed = 52) {
    this.cars = [new Car(track, 0), new Car(track, 1)];
    this.drivers = [new Driver(makeRng(seed)), new Driver(makeRng(seed + 9))];
    this.finishDist = track.length;
  }

  setup(d0: number, n0: number, v0: number, d1: number, n1: number, v1: number) {
    this.cars[0].put(d0, n0, v0); this.cars[1].put(d1, n1, v1);
    this.drivers.forEach((d, i) => { d.reset(this.cars[i].n - this.track.line[Math.floor(this.cars[i].s) % this.track.count]); d.script = null; });
    this.finish = [0, 0]; this.frames = []; this.trail = [[], []]; this.contact = 0; this.boost = 1;
    this.cars.forEach((c, i) => { c.assist = i === this.player ? 0.75 : 0; });
    this.record();
  }

  step(dt = STEP) {
    const [a, b] = this.cars;
    this.time += dt;
    const before = [a.dist, b.dist];
    // The leader spends time covering lines, the chaser gets a clear target: a few tenths a lap, never more grip or power.
    const lead = clamp((a.dist - b.dist) / 60, -1, 1);
    this.drivers[0].pace = 0.975 - 0.02 * lead; this.drivers[1].pace = 0.975 + 0.02 * lead;
    if (this.boost !== 1) this.drivers.forEach(d => { d.pace = this.boost; });
    if (this.player >= 0) this.drivers[1 - this.player].pace -= 0.012;
    this.cars.forEach((c, i) => { c.tow = this.towFor(c, this.cars[1 - i]); });
    const inputs = this.cars.map((c, i) => i === this.player && !this.finish[i] ? this.controls : this.drivers[i].drive(c, this.cars[1 - i], dt));
    this.cars.forEach((c, i) => c.step(dt, inputs[i]));
    this.collide();
    this.cars.forEach((c, i) => {
      if (!this.finish[i] && before[i] < this.finishDist && c.dist >= this.finishDist) {
        this.finish[i] = this.time - dt * ((c.dist - this.finishDist) / Math.max(1e-6, c.dist - before[i]));
      }
      const tr = this.trail[i];
      if (!tr.length || c.dist > tr[tr.length - 1].d) tr.push({ d: c.dist, t: this.time });
      if (tr.length > 1500) tr.splice(0, 500);
    });
    this.onStep?.(this, dt);
    this.record();
  }

  private record() {
    this.frames.push({ time: this.time, poses: [this.cars[0].pose(), this.cars[1].pose()] });
    if (this.frames.length > KEEP * 2) this.frames.splice(0, KEEP);
  }

  /** Slipstream: strongest just behind the other car, gone when out of line. */
  private towFor(c: Car, o: Car) {
    const gap = o.dist - c.dist;
    if (gap < 3 || gap > 48) return 0;
    return smooth(48, 14, gap) * smooth(3, 6, gap) * smooth(2.6, 0.8, Math.abs(o.n - c.n)) * smooth(35, 60, c.u);
  }

  private collide() {
    const [a, b] = this.cars;
    this.contact *= 0.93;
    const dx = b.x - a.x, dz = b.z - a.z;
    if (dx * dx + dz * dz > 36) return;
    const sn = Math.sin(a.yaw), cs = Math.cos(a.yaw);
    const lon = dx * sn + dz * cs, lat = dx * cs - dz * sn;
    const rel = Math.abs(Math.sin(b.yaw - a.yaw));
    const px = 5.3 + rel - Math.abs(lon), py = 2.02 + rel * 2.4 - Math.abs(lat);
    if (px <= 0 || py <= 0) return;
    const sideways = py < px;
    const nx = sideways ? cs * Math.sign(lat || 1) : sn * Math.sign(lon || 1), nz = sideways ? -sn * Math.sign(lat || 1) : cs * Math.sign(lon || 1);
    const push = Math.min(sideways ? py : px, 0.25) / 2;
    a.x -= nx * push; a.z -= nz * push; b.x += nx * push; b.z += nz * push;
    const vel = (c: Car) => [c.u * Math.sin(c.yaw) + c.v * Math.cos(c.yaw), c.u * Math.cos(c.yaw) - c.v * Math.sin(c.yaw)];
    const va = vel(a), vb = vel(b), closing = (va[0] - vb[0]) * nx + (va[1] - vb[1]) * nz;
    if (closing <= 0) return;
    const j = closing * 0.6;
    this.contact = Math.max(this.contact, clamp(closing / 4, 0.15, 1));
    ([[a, va, -1], [b, vb, 1]] as const).forEach(([c, w, sgn]) => {
      const wx = w[0] + nx * j * sgn, wz = w[1] + nz * j * sgn, s = Math.sin(c.yaw), k = Math.cos(c.yaw);
      c.u = wx * s + wz * k; c.v = wx * k - wz * s;
    });
  }

  leader() { return this.cars[0].dist >= this.cars[1].dist ? 0 : 1; }

  /**
   * Gap in seconds, measured the way timing loops do it: how long ago the
   * leader was where the follower is now. After the flag it is the finishing margin.
   */
  gap() {
    if (this.finish[0] && this.finish[1]) return Math.abs(this.finish[0] - this.finish[1]);
    const l = this.leader(), lead = this.cars[l], other = this.cars[1 - l], tr = this.trail[l];
    for (let i = tr.length - 1; i > 0; i--) if (tr[i - 1].d <= other.dist) {
      const a = tr[i - 1], b = tr[i];
      return Math.max(0, this.time - (a.t + (b.t - a.t) * clamp((other.dist - a.d) / Math.max(1e-6, b.d - a.d), 0, 1)));
    }
    return (lead.dist - other.dist) / Math.max(10, other.u);
  }

  /** Interpolated state at any recorded moment. */
  at(time: number): [Pose, Pose] {
    const f = this.frames;
    let hi = f.length - 1;
    while (hi > 1 && f[hi - 1].time > time) hi--;
    if (hi < 1) return f[0].poses;
    const a = f[hi - 1], b = f[hi], t = clamp((time - a.time) / (b.time - a.time), 0, 1);
    return [mixPose(a.poses[0], b.poses[0], t), mixPose(a.poses[1], b.poses[1], t)];
  }
}
