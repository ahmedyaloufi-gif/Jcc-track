import * as THREE from 'three';
import type { Pose } from '../sim/car';
import { STEP } from '../loop';
import { place, sample } from '../sim/track';
import { Race } from '../sim/race';
import { lerp, smooth } from '../util';
import { Operator, mounted, type Shot } from './view';

interface Cut {
  from: number; to: number; name: string;
  /** Where the leader is when the shot starts, how far back car 36 is (metres), and both lanes. */
  s: number; back: number; ease?: boolean; n71: number; n36: number; blend: number;
  live?: (race: Race, t: number) => void;
  film: (v: Shot, f: { t: number; dt: number; p: [Pose, Pose]; time: number }) => void;
}
export const LENGTH = 30;
const PREROLL = 2.8;   // seconds simulated before each cut, so spray and suspension are already alive
const SLOW = 0.16;     // replay speed
const MARGIN = 0.003;  // car 36 wins by this much

/** The 30-second TV cut. Both cars are driven by the normal physics; only their lanes and spacing are scripted. */
export class Broadcast {
  t = 0; index = -1; replay = false; replayTime = 0;
  private op = new Operator();
  private cuts: Cut[];

  constructor(private race: Race, private onReset: () => void) {
    const T = race.track, at = (s: number, n: number, y: number) => { const p = place(T, s, n); return new THREE.Vector3(p.x, y, p.z); };
    const mid = (p: [Pose, Pose], y = 0.5, w = 0.5) => new THREE.Vector3(lerp(p[0].x, p[1].x, w), y, lerp(p[0].z, p[1].z, w));
    const car = (p: Pose, y = 0.5) => new THREE.Vector3(p.x, y, p.z);
    const { op } = this;
    this.cuts = [
      { from: 0, to: 3, name: 'head-on', s: 1548, back: 13, ease: true, n71: 0.6, n36: -1.6, blend: 0.7, film: (v, f) => {
        const e = place(T, 1795), pos = new THREE.Vector3(e.x + e.tx * 40 + e.tz * 2, 0.62, e.z + e.tz * 40 - e.tx * 2), d = pos.distanceTo(car(f.p[0]));
        op.frame(v, pos, car(f.p[0], 0.75), { ...f, fov: THREE.MathUtils.clamp(2 * Math.atan(2.5 / d) * 57.3, 1.7, 16), lag: 9, aperture: 5, shake: 0.4 }); v.mix = 'trackside'; v.exposure = 1.15;
      } },
      { from: 3, to: 6.5, name: 'onboard 36', s: 478, back: 9.5, n71: 1.7, n36: -2.0, blend: 0.8,
        live: (r, t) => { r.drivers[1].script!.ahead = -lerp(9.5, 3.4, smooth(0.6, 3, t)); r.drivers[0].script!.power = t > 0 ? 0.8 : 1; }, film: (v, f) => {
        mounted(v, f.p[1], [0, 1.085, -0.5], [0.75, 0.62, 6], 70, f.time); v.lens = 1; v.mix = 'onboard'; v.own = [1.5, 0.4]; v.exposure = 1.05;
      } },
      { from: 6.5, to: 11, name: 'hairpin', s: 604, back: 8, n71: 1.5, n36: -1, blend: 0.35, film: (v, f) => {
        const pos = at(684, 11.5, 1.35), aim = mid(f.p, 0.45, 0.4), d = pos.distanceTo(aim);
        op.frame(v, pos, aim, { ...f, fov: THREE.MathUtils.clamp(2 * Math.atan(2.9 / d) * 57.3, 7, 30), lag: 6, aperture: 2.2, shake: 1.1 }); v.mix = 'trackside'; v.shutter = 0.011;
      } },
      { from: 11, to: 13.5, name: 'helicopter', s: 968, back: 13, n71: 0, n36: 0, blend: 0, film: (v, f) => {
        const c = mid(f.p, 0, 0.5), k = f.t / 2.5, pos = new THREE.Vector3(c.x + 26 - 4 * k, 33 - 3 * k, c.z - 25 + 3 * k);
        op.frame(v, pos, c, { ...f, fov: 36, lag: 5, aperture: 0, shake: 2.2, roll: 0.05 - 0.05 * k }); v.mix = 'heli'; v.exposure = 1.3; v.shutter = 0.009;
      } },
      { from: 13.5, to: 16, name: 'side by side', s: 1142, back: 0.6, n71: 2.0, n36: -1.6, blend: 1, film: (v, f) => {
        const pos = at(1296, 7.6, 0.5), aim = mid(f.p, 0.62), d = pos.distanceTo(aim);
        op.frame(v, pos, aim, { ...f, fov: THREE.MathUtils.clamp(2 * Math.atan(2.7 / d) * 57.3, 2.4, 20), lag: 9, aperture: 5, shake: 0.45 }); v.mix = 'trackside'; v.exposure = 1.1;
      } },
      { from: 16, to: 19, name: 'rear wing 71', s: 1500, back: 21, n71: 0.6, n36: 0.2, blend: 0.8, ease: true,
        live: (r, t) => { r.drivers[1].script!.ahead = -lerp(21, 7, smooth(-0.9, 2.2, t)); r.drivers[0].script!.power = t > -0.8 ? 0.72 : 1; r.drivers[1].script!.n = () => lerp(0.2, -2.3, smooth(1.2, 2.8, t)); },
        film: (v, f) => { mounted(v, f.p[0], [0, 1.2, -1.3], [-0.15, 0.98, -8], 52, f.time); v.lens = 0.3; v.mix = 'rear'; v.own = [0.42, 1]; v.exposure = 1.1; } },
      { from: 19, to: 22.5, name: 'kerb', s: 2078, back: 9, n71: 3, n36: 1, blend: 0.25, film: (v, f) => {
        const pos = at(2158, 8.75, 0.34), w = smooth(2.0, 2.7, f.t), aim = car(f.p[0], 0.45).lerp(car(f.p[1], 0.45), w), d = pos.distanceTo(aim);
        op.frame(v, pos, aim, { ...f, fov: THREE.MathUtils.clamp(2 * Math.atan(3.4 / d) * 57.3, 12, 46), lag: 7.5, aperture: 2, shake: 1.3 }); v.mix = 'trackside'; v.shutter = 0.014;
      } },
      { from: 22.5, to: 25, name: 'pit wall', s: 2476, back: 5.2, n71: 1.6, n36: -1.6, blend: 1, film: (v, f) => {
        const c = mid(f.p, 0.62), k = f.t / 2.5, x = c.x + 5.5 - 3.6 * k, pos = new THREE.Vector3(x, 1.25, 9.9);
        op.frame(v, pos, new THREE.Vector3(c.x + 0.6, 0.72, c.z), { ...f, fov: 40, lag: 14, aperture: 0.7, shake: 1.6 }); v.mix = 'tracking'; v.shutter = 0.016;
      } },
      { from: 25, to: 28, name: 'gantry', s: T.length - 221, back: 5, n71: 1.9, n36: -1.7, blend: 1,
        live: r => { r.drivers[1].script!.ahead = undefined; r.drivers[0].script!.power = 0.955; r.boost = 1.1; },
        film: (v, f) => {
          // Far down the straight: tight on the cars at first, easing out so they pass under the gantry in full view.
          const D = 150, pos = at(D, 0.2, 1.3), k = smooth(0.9, 2.6, f.t), line = place(T, 0), fov = lerp(1.45, 4.05, k);
          const aim = new THREE.Vector3(line.x, lerp(1.5, 4.5, k), 0.1);
          op.frame(v, pos, aim, { ...f, fov, lag: 9, aperture: 2.2, shake: 0.35, focusOn: mid(f.p) }); v.mix = 'trackside'; v.exposure = 1.25;
        } },
      { from: 28, to: 30, name: 'replay', s: 0, back: 0, n71: 0, n36: 0, blend: 0, film: (v, f) => {
        const line = place(T, 0), c = mid(f.p, 0.55), x = lerp(line.x, c.x, 0.35);
        op.frame(v, new THREE.Vector3(line.x + 7.2, 1.75, 8.6), new THREE.Vector3(x + 0.6, 0.35, 0.2), { ...f, fov: 40, lag: 10, aperture: 0.9, shake: 0.5, focusOn: car(f.p[1]) }); v.mix = 'replay'; v.shutter = 0.012; v.exposure = 1.05;
      } },
    ];
  }

  get name() { return this.cuts[Math.max(0, this.index)].name; }
  get done() { return this.t >= LENGTH; }

  start() { this.t = 0; this.index = -1; this.replay = false; this.race.player = -1; this.goto(0); }

  /** Jumps to the shot on air at time t. Used by the clock and for checking single shots. */
  goto(t: number) {
    const i = this.cuts.findIndex(c => t >= c.from && t < c.to), c = this.cuts[i];
    this.index = i; this.replay = c.name === 'replay';
    if (this.replay) { if (!this.race.finish[1]) { this.stage(this.cuts[i - 1]); this.run(3.2); } return; }
    this.stage(c);
  }

  private run(seconds: number) { const n = Math.round(seconds / STEP); for (let i = 0; i < n; i++) this.live(this.cuts[this.replay ? this.index - 1 : this.index], (i + 1) * STEP); }
  private live(c: Cut, t: number) {
    if (c.ease) this.race.drivers.forEach(d => { if (d.script) d.script.blend = c.blend * smooth(-1.6, 0, t); }); // racing line until the last corner is behind them
    c.live?.(this.race, t); this.race.step();
  }

  private lineUp(c: Cut, back: number, race = this.race) {
    const T = race.track, pace = 0.97;
    let s = c.s; for (let k = 0; k < PREROLL / STEP; k++) s -= sample(T, T.speed, s) * pace * STEP;
    const n = (lane: number, at: number) => { const l = sample(T, T.line, at); return c.ease ? l : l + (lane - l) * c.blend; };
    const v = (at: number) => sample(T, T.speed, at) * pace;
    race.setup(s, n(c.n71, s), v(s), s - back, n(c.n36, s - back), v(s - back));
    race.drivers[0].script = { n: () => c.n71, blend: c.blend }; race.drivers[1].script = { n: () => c.n36, blend: c.blend, ahead: -back };
  }

  private stage(c: Cut) {
    let back = c.back;
    if (c.name === 'gantry') {
      // Rehearse the finish without graphics and trim the starting gap until car 36 wins by exactly the margin.
      const trial = new Race(this.race.track), margin = (b: number) => {
        this.lineUp(c, b, trial); trial.time = 0;
        for (let i = 0; i < 900 && !(trial.finish[0] && trial.finish[1]); i++) { c.live!(trial, 0); trial.step(); }
        return trial.finish[0] - trial.finish[1] - MARGIN;
      };
      let a = back, fa = margin(a), b = a + fa * 78, fb = margin(b);
      for (let i = 0; i < 14 && Math.abs(fb) > 2e-6; i++) { const next = b - (fb * (b - a)) / (fb - fa || 1e-9); a = b; fa = fb; b = next; fb = margin(b); }
      back = b;
    }
    this.onReset();
    this.race.finishDist = this.race.track.length;
    this.lineUp(c, back);
    for (let i = Math.round(PREROLL / STEP); i > 0; i--) this.live(c, -i * STEP);
  }

  /** Advances one fixed step of screen time. Returns true on a cut. */
  step(dt: number) {
    if (this.done) return false;
    this.t += dt;
    const i = this.cuts.findIndex(c => this.t < c.to);
    if (i >= 0 && i !== this.index) { this.goto(this.cuts[i].from); return true; }
    const c = this.cuts[this.index];
    if (this.replay) return false;
    this.live(c, this.t - c.from);
    return false;
  }

  /** Simulation time on screen: live, or rewound for the replay. */
  clock(alpha: number) {
    if (!this.replay) return this.race.time - STEP * (1 - alpha);
    const t = Math.min(LENGTH, this.t) - 28; return Math.min(this.race.finish[1] - 0.2 + t * SLOW + 0.03, this.race.time);
  }

  film(v: Shot, p: [Pose, Pose], time: number, dt: number) {
    v.lens = 0; v.exposure = 1; v.shutter = 0.011; v.own = [1, 1]; v.subject = this.index === 1 ? 1 : 0;
    this.cuts[this.index].film(v, { t: Math.min(LENGTH, this.t) - this.cuts[this.index].from, dt, p, time });
  }
}
