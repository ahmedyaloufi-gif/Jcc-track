import { describe, expect, test } from 'vitest';
import { STEP } from '../src/loop';
import { CAR } from '../src/sim/constants';
import { Race } from '../src/sim/race';
import { buildTrack, HALF_WIDTH, sample } from '../src/sim/track';
import { Broadcast, LENGTH } from '../src/tv/broadcast';
import { wrapAngle } from '../src/util';

const track = buildTrack();

/** False if any part of either car is through a barrier. */
function insideBarriers(race: Race) {
  for (const c of race.cars) {
    const i = Math.floor((c.s / track.length) * track.count) % track.count, rel = wrapAngle(c.yaw - Math.atan2(track.tx[i], track.tz[i]));
    const reach = Math.abs(Math.sin(rel)) * CAR.halfLen + Math.abs(Math.cos(rel)) * CAR.halfWid;
    if (c.n + reach > sample(track, track.barL, c.s) + 0.1 || c.n - reach < -sample(track, track.barR, c.s) - 0.1) return false;
  }
  return true;
}

test('the circuit closes and its sections never overlap', () => {
  const n = track.count;
  expect(Math.hypot(track.x[0] - track.x[n - 1], track.z[0] - track.z[n - 1])).toBeLessThan(1.5);
  let clear = Infinity;
  for (let i = 0; i < n; i += 5) for (let j = i + 120; j < Math.min(n, n - 120 + i); j += 5) {
    clear = Math.min(clear, Math.hypot(track.x[i] - track.x[j], track.z[i] - track.z[j]) - Math.max(track.barL[i], track.barR[i]));
  }
  expect(clear).toBeGreaterThan(2);
});

test.each([1, 2, 3, 4, 5])('AI race %i stays on the road, inside the barriers, and close', seed => {
  const race = new Race(track, seed); race.setup(0, 1.4, 70, -13, -1.2, 70);
  let worst = 0, gap = 0, off = 0, inside = true;
  for (let i = 0; i < 90 / STEP && !(race.finish[0] && race.finish[1]); i++) {
    race.step(); inside &&= insideBarriers(race);
    for (const c of race.cars) { worst = Math.max(worst, Math.abs(Math.atan2(c.v, Math.max(8, c.u)))); if (Math.abs(c.n) > HALF_WIDTH + 1.5) off++; }
    gap = Math.max(gap, race.gap());
  }
  expect(inside).toBe(true);
  expect(race.finish[0]).toBeGreaterThan(0); expect(race.finish[1]).toBeGreaterThan(0);
  expect(worst).toBeLessThan(0.35); expect(gap).toBeLessThan(1.5); expect(off * STEP).toBeLessThan(1);
});

describe('player', () => {
  // A crude human: full throttle or full brake, steering towards the racing line.
  const drive = (race: Race, skill: number) => {
    const c = race.cars[1], look = c.s + 8 + c.u * 0.33, l = sample(track, track.line, look);
    const x = sample(track, track.x, look) + sample(track, track.tz, look) * l, z = sample(track, track.z, look) - sample(track, track.tx, look) * l;
    const e = wrapAngle(Math.atan2(x - c.x, z - c.z) - c.yaw), v = sample(track, track.speed, c.s + c.u * 0.12) * skill;
    race.controls = { throttle: +(c.u < v), brake: +(c.u > v + 1.5), steer: Math.max(-1, Math.min(1, e * 14)) };
  };
  const start = () => { const r = new Race(track, 3); r.player = 1; r.setup(-150, 1.4, 70, -163, -1.2, 70); return r; };
  test('a tidy driver can finish the lap within reach of the rival', () => {
    const race = start();
    for (let i = 0; i < 100 / STEP && !(race.finish[0] && race.finish[1]); i++) { drive(race, 0.95); race.step(); }
    expect(race.finish[1]).toBeGreaterThan(0); expect(Math.abs(race.finish[0] - race.finish[1])).toBeLessThan(6);
  });
  test('driving flat out into everything never goes through a barrier', () => {
    const race = start(); let ok = true;
    for (let i = 0; i < 40 / STEP; i++) { race.controls = { throttle: 1, brake: 0, steer: Math.sin(i * 0.004) }; race.step(); ok &&= insideBarriers(race) && Number.isFinite(race.cars[1].x); }
    expect(ok).toBe(true);
  });
});

test('the broadcast ends with car 36 winning by 0.003 s', () => {
  const race = new Race(track), show = new Broadcast(race, () => {}); show.start();
  for (let i = 0; i < LENGTH / STEP + 5; i++) show.step(STEP);
  expect(show.done).toBe(true);
  expect(race.finish[0] - race.finish[1]).toBeCloseTo(0.003, 4);
  expect(race.gap().toFixed(3)).toBe('0.003');
});
