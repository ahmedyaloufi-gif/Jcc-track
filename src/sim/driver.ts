import { clamp, damp, smooth, wrapAngle } from '../util';
import type { Car, Controls } from './car';
import { CAR, TYRE } from './constants';
import { HALF_WIDTH, place, sample } from './track';

export interface Script {
  /** Sideways offset to hold; `blend` 1 = hold it exactly, 0 = racing line. */
  n: (s: number) => number;
  blend: number;
  /** Metres this car should be ahead of the other one (negative = behind). */
  ahead?: number;
  /** Share of full throttle this car may use (a driver nursing worn tyres). */
  power?: number;
}

const LIMIT = HALF_WIDTH - 1.15;

/** Computer driver: racing line, sensible braking, slipstream attacks, one defensive move, small mistakes. */
export class Driver {
  pace = 0.975;
  script: Script | null = null;
  mood: 'line' | 'attack' | 'defend' = 'line';
  private side = 0;
  private offset = 0;          // current deviation from the racing line
  private lane = 0;            // the same, after making room for the other car
  private late = 0;            // metres of late braking (a mistake)
  private nextMistake = 6;
  private hold = 0;

  constructor(private rng: () => number) {}

  reset(offset = 0) { this.offset = this.lane = offset; this.mood = 'line'; this.late = 0; this.nextMistake = 5 + this.rng() * 8; this.hold = 0; this.side = 0; }

  drive(me: Car, other: Car, dt: number): Controls {
    const t = me.track, u = Math.max(me.u, 4);
    const look = 7 + u * 0.26, s2 = me.s + look;
    const line = sample(t, t.line, s2);
    const gap = other.dist - me.dist; // > 0: the other car is ahead
    let vmax = sample(t, t.speed, me.s + u * 0.07 - this.late) * this.pace;

    let want: number;
    if (this.script) want = (this.script.n(s2) - line) * this.script.blend;
    else {
      want = this.tactics(me, other, gap, line, dt);
      const bend = Math.abs(sample(t, t.k, me.s + u * 0.3)) > 0.003;
      if (Math.abs(gap) < 8) {
        // Leave room when alongside. In a corner, whoever is behind lifts instead of barging.
        const side = Math.sign(me.n - other.n) || 1, need = 2.6;
        if ((line + want - other.n) * side < need) want = clamp(other.n + side * need, -LIMIT, LIMIT) - line;
        const overlap = Math.abs(me.n - other.n) < 2.3;
        if (gap > 0 && (overlap || (bend && gap > 1.2))) vmax = Math.min(vmax, other.u + (gap - (overlap ? 7.5 : 6)) * 0.8);
      } else if (gap > 0 && gap < 18 && Math.abs(me.n - other.n) < 1.9) {
        vmax = Math.min(vmax, other.u + (gap - 7.5) * 0.9);
      }
    }
    // Change lanes smoothly, and hardly at all when the tyres are already busy cornering.
    const busy = smooth(0.5, 0.95, Math.abs(me.ay) / (TYRE.mu * (9.81 + (TYRE.cl * u * u) / TYRE.mass)));
    this.lane += clamp((want - this.lane) * 3 * dt, -dt * (5 - 3.4 * busy), dt * (5 - 3.4 * busy));
    const target = clamp(line + this.lane, -LIMIT, LIMIT);

    // Off the ideal line there is less road to use.
    const straight = 1 - smooth(0.003, 0.012, Math.abs(sample(t, t.k, me.s + u * 0.4)));
    vmax *= 1 - 0.018 * Math.abs(target - line) * (1 - straight);
    if (this.script?.ahead !== undefined) vmax = Math.min(vmax * 1.03, other.u + clamp((this.script.ahead + gap) * 1.1, -10, 10));

    // Slow, sideways or off the road: ignore the race and get going again.
    if (me.offTrack > 0.5) vmax = Math.min(vmax, 22 + 10 * (1 - me.offTrack));

    // Pure pursuit with a yaw-rate correction.
    const p = place(t, s2, target), dx = p.x - me.x, dz = p.z - me.z;
    const bearing = wrapAngle(Math.atan2(dx, dz) - me.yaw), d = Math.hypot(dx, dz);
    const course = Math.atan2(me.v, u);
    const k = (2 * Math.sin(bearing - course * 0.6)) / d;
    let steer = k * CAR.base * 1.05 + (k * u - me.r) * 0.055 + clamp(course, -0.3, 0.3) * 0.5;
    const rear = Math.atan2(me.v - CAR.rear * me.r, u);
    steer += Math.sign(rear) * clamp(Math.abs(rear) - 0.05, 0, 0.35) * 2.2; // catch a slide
    steer = clamp(steer, -0.36, 0.36);
    if (Math.abs(bearing) > 1.2 && me.u < 12) return { throttle: 0.35, brake: 0, steer: 0.36 * Math.sign(bearing) };

    const dv = vmax - me.u;
    const throttle = clamp(dv * 0.45 + 0.35, 0, 1) * (dv > -0.8 ? 1 : 0) * clamp(1.25 - me.slip * 0.9, 0.15, 1) * (this.script?.power ?? 1);
    const lateral = Math.abs(me.ay) / (TYRE.mu * (9.81 + (TYRE.cl * u * u) / TYRE.mass));
    const brake = dv < -0.8 ? clamp((-dv - 0.4) * 0.3, 0, Math.sqrt(Math.max(0.04, 1 - Math.min(1, lateral) ** 2))) : 0;
    return { throttle, brake, steer };
  }

  private tactics(me: Car, other: Car, gap: number, line: number, dt: number) {
    const t = me.track;
    const kNow = Math.abs(sample(t, t.k, me.s)), straight = kNow < 0.003;
    let inside = 0, far = 0;
    for (let d = 20; d < 420; d += 12) { const k = sample(t, t.k, me.s + d); if (Math.abs(k) > 0.006) { inside = Math.sign(k); far = d; break; } }

    this.hold = Math.max(0, this.hold - dt);
    if (gap > 0.5 && gap < 26 && straight && me.u > other.u - 2 && this.mood !== 'attack') {
      this.mood = 'attack';
      this.side = Math.abs(other.n) > 1.4 ? -Math.sign(other.n) : inside || (this.rng() < 0.5 ? 1 : -1);
      this.hold = 1.6;
    } else if (gap < -3 && gap > -20 && straight && far > 60 && other.u > me.u + 0.6 && this.mood === 'line') {
      this.mood = 'defend'; this.side = inside || 1; this.hold = 2.5; // one move, then stick to it
    } else if (this.hold === 0 && (!straight || Math.abs(gap) > 28 || gap < -9 && this.mood === 'attack')) this.mood = 'line';

    let want = 0;
    if (this.mood === 'attack' && gap > -6) want = (gap > 13 && me.tow > 0.2 ? other.n : clamp(other.n + this.side * 2.9, -LIMIT, LIMIT)) - line;
    if (this.mood === 'defend') want = this.side * 3.1 - line;
    if (!straight && Math.abs(gap) > 7) want = 0;
    this.offset += clamp((want - this.offset) * damp(2.4, dt), -4.2 * dt, 4.2 * dt);

    // Now and then brake a touch late and run a little wide.
    this.nextMistake -= dt;
    if (this.nextMistake < 0) { this.late = 3 + this.rng() * 6; this.nextMistake = 9 + this.rng() * 12; }
    this.late *= 1 - dt * 0.35;
    return this.offset;
  }
}
