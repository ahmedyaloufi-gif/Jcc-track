/** Grip, aero and power, shared by the physics and by the speed profile the AI drives to. */
export const TYRE = {
  mu: 1.08,        // wet tyres on a soaked track
  mass: 800,
  cl: 3.0,         // downforce, N per (m/s)^2
  cd: 1.06,        // drag, N per (m/s)^2
  power: 690e3,
};
export const CAR = {
  front: 1.92, rear: 1.58, // axle distances from the centre of gravity
  base: 3.5,
  cgHeight: 0.3,
  inertia: 1050,
  trackF: 0.82, trackR: 0.78, // half track widths (wheel centres)
  wheelR: 0.36,
  halfLen: 2.7, halfWid: 1.0,
};
export const GEAR_TOP = [21, 30, 40, 50, 60, 70, 80, 93]; // m/s at the limiter
export const RPM_MAX = 12000;
