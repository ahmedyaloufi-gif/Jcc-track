import type * as THREE from 'three';
import type { Pose } from './sim/car';
import { clamp, damp, smooth } from './util';

export type Mix = 'chase' | 'onboard' | 'rear' | 'trackside' | 'heli' | 'tracking' | 'replay';
interface Levels { engine: number; tone: number; spray: number; rain: number; wind: number; crowd: number; rotor: number; room: number; doppler: number; reach: number; }
//                    engine loudness, brightness, tyre spray, rain, wind, crowd, rotor, echo, doppler, how far engines carry (m)
const MIX: Record<Mix, Levels> = {
  chase:     { engine: 0.85, tone: 0.75, spray: 0.7, rain: 0.35, wind: 0.35, crowd: 0.5, rotor: 0, room: 0.12, doppler: 0.5, reach: 14 },
  onboard:   { engine: 1.15, tone: 1.0, spray: 0.4, rain: 0.25, wind: 0.5, crowd: 0.12, rotor: 0, room: 0, doppler: 0.2, reach: 6 },
  rear:      { engine: 1.0, tone: 0.6, spray: 0.85, rain: 0.2, wind: 0.85, crowd: 0.12, rotor: 0, room: 0.03, doppler: 0.2, reach: 7 },
  trackside: { engine: 1.5, tone: 0.85, spray: 0.9, rain: 0.6, wind: 0.12, crowd: 0.8, rotor: 0, room: 0.35, doppler: 1, reach: 48 },
  heli:      { engine: 0.6, tone: 0.4, spray: 0.25, rain: 0.15, wind: 0.4, crowd: 0.1, rotor: 0.8, room: 0.1, doppler: 0.6, reach: 40 },
  tracking:  { engine: 0.95, tone: 0.8, spray: 0.8, rain: 0.35, wind: 0.5, crowd: 0.9, rotor: 0, room: 0.2, doppler: 0.6, reach: 14 },
  replay:    { engine: 0.7, tone: 0.2, spray: 0.35, rain: 0.2, wind: 0.2, crowd: 0.35, rotor: 0, room: 0.4, doppler: 0, reach: 22 },
};

class Voice {
  private osc: OscillatorNode[]; private low: BiquadFilterNode; private out: GainNode; private pan: StereoPannerNode; private pops: GainNode; private growl: GainNode;
  readonly send: GainNode;
  private lastThrottle = 0; private popping = 0;
  constructor(private c: AudioContext, dest: AudioNode, room: AudioNode, noise: AudioBuffer, detune: number) {
    // Fundamental = one full engine cycle; the strong harmonics are the firing order of a V6 and its multiples.
    const wave = (tilt: number, odd: number) => {
      const N = 64, re = new Float32Array(N), im = new Float32Array(N);
      for (let i = 1; i < N; i++) { const order = i % 6 === 0 ? 1 : i % 3 === 0 ? odd : 0.05 + 0.06 * ((i * 7) % 5) / 5; im[i] = order / (i / 6 + 0.35) ** tilt; re[i] = im[i] * Math.sin(i * 2.1) * 0.6; }
      return c.createPeriodicWave(re, im);
    };
    const drive = c.createWaveShaper(), curve = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 2.6) * 0.8; } drive.curve = curve;
    this.low = c.createBiquadFilter(); this.low.type = 'lowpass'; this.low.Q.value = 0.9;
    this.out = c.createGain(); this.out.gain.value = 0; this.pan = c.createStereoPanner(); this.send = c.createGain(); this.send.gain.value = 0;
    this.growl = c.createGain(); this.growl.gain.value = 0.25;
    this.osc = [wave(0.75, 0.45), wave(1.25, 0.8), wave(0.55, 0.2)].map((w, i) => { const o = c.createOscillator(); o.setPeriodicWave(w); o.detune.value = detune + [0, 6, -7][i]; const g = c.createGain(); g.gain.value = [0.32, 0.26, 0.16][i]; o.connect(g); g.connect(i === 1 ? this.growl : drive); o.start(); return o; });
    this.growl.connect(drive); drive.connect(this.low); this.low.connect(this.out);
    const n = c.createBufferSource(); n.buffer = noise; n.loop = true; n.start(0, detune * 0.01 + 0.3);
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.7; this.pops = c.createGain(); this.pops.gain.value = 0; n.connect(bp); bp.connect(this.pops); this.pops.connect(this.out);
    this.out.connect(this.pan); this.pan.connect(dest); this.pan.connect(this.send); this.send.connect(room);
  }
  update(p: Pose, gain: number, pan: number, tone: number, pitch: number, scale: number, dt: number, room: number) {
    const t = this.c.currentTime, load = p.throttle, f = (p.rpm / 120) * pitch * scale;
    this.osc.forEach(o => o.frequency.setTargetAtTime(Math.max(8, f), t, 0.012));
    const cut = p.gear > this.gear ? 0.05 : 0; if (p.gear !== this.gear) { if (cut) { this.out.gain.cancelScheduledValues(t); this.out.gain.setValueAtTime(gain * 0.08, t); this.hold = 0.05; this.popping = 0.09; } this.gear = p.gear; }
    this.hold = Math.max(0, this.hold - dt);
    if (this.hold === 0) this.out.gain.setTargetAtTime(gain * (0.42 + 0.58 * load), t, 0.018);
    this.low.frequency.setTargetAtTime((700 + 6800 * tone * (0.35 + 0.65 * load)) * (0.35 + 0.65 * scale), t, 0.03);
    this.growl.gain.setTargetAtTime(0.18 + 0.5 * (1 - load), t, 0.05);
    if (this.lastThrottle > 0.6 && load < 0.45 && p.rpm > 7500) this.popping = 0.5;
    if (load > 0.6) this.popping = Math.min(this.popping, 0.05);
    this.lastThrottle += (load - this.lastThrottle) * damp(8, dt); this.popping = Math.max(0, this.popping - dt);
    this.pops.gain.setTargetAtTime(this.popping > 0 && Math.random() < 0.4 ? 1.6 * Math.random() : 0, t, 0.006);
    this.pan.pan.setTargetAtTime(clamp(pan, -0.9, 0.9), t, 0.03); this.send.gain.setTargetAtTime(room, t, 0.05);
  }
  private gear = 1; private hold = 0;
}

/** Everything you hear is synthesised here. */
export class Sound {
  muted = false; ready = false;
  private c!: AudioContext; private master!: GainNode; private lid!: BiquadFilterNode; private voices: Voice[] = [];
  private bed: Record<string, { gain: GainNode; filter: BiquadFilterNode }> = {};
  private prev = [0, 0]; private rotor!: OscillatorNode; private thud!: GainNode;

  start() {
    if (this.ready) { void this.c.resume(); return; }
    const c = this.c = new AudioContext(); this.ready = true;
    const len = c.sampleRate * 4, noise = c.createBuffer(1, len, c.sampleRate), d = noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const pink = c.createBuffer(1, len, c.sampleRate), q = pink.getChannelData(0); let a = 0, b = 0, e = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; a = 0.997 * a + w * 0.03; b = 0.96 * b + w * 0.11; e = 0.6 * e + w * 0.3; q[i] = (a + b + e) * 0.6; }
    this.master = c.createGain(); this.master.gain.value = this.muted ? 0 : 0.8;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.18;
    this.lid = c.createBiquadFilter(); this.lid.type = 'lowpass'; this.lid.frequency.value = 20000;
    this.lid.connect(comp); comp.connect(this.master); this.master.connect(c.destination);
    const room = c.createConvolver(), ir = c.createBuffer(2, c.sampleRate * 1.4, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const x = ir.getChannelData(ch); for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * Math.exp(-i / (c.sampleRate * 0.28)) * (i < c.sampleRate * 0.03 ? 0 : 0.5); }
    room.buffer = ir; room.connect(this.lid);
    this.voices = [new Voice(c, this.lid, room, noise, 0), new Voice(c, this.lid, room, noise, 23)];
    const bed = (name: string, buf: AudioBuffer, type: BiquadFilterType, f: number, Q = 0.7) => {
      const s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.start(0, Math.random() * 3); const filter = c.createBiquadFilter(); filter.type = type; filter.frequency.value = f; filter.Q.value = Q;
      const gain = c.createGain(); gain.gain.value = 0; s.connect(filter); filter.connect(gain); gain.connect(this.lid); this.bed[name] = { gain, filter };
    };
    bed('spray', noise, 'bandpass', 2600, 0.5); bed('rain', noise, 'highpass', 4200); bed('drops', pink, 'bandpass', 1100, 0.8); bed('wind', pink, 'lowpass', 520);
    bed('crowd', pink, 'bandpass', 760, 0.9); bed('cheer', noise, 'bandpass', 1500, 1.6); bed('kerb', pink, 'lowpass', 160, 3); bed('rotor', pink, 'lowpass', 240, 1.5); bed('thump', pink, 'lowpass', 90, 2);
    // Rotor blades: chop the noise at blade-passing rate.
    this.rotor = c.createOscillator(); this.rotor.type = 'sawtooth'; this.rotor.frequency.value = 11.5; this.thud = c.createGain(); this.thud.gain.value = 0;
    this.rotor.connect(this.thud); this.thud.connect(this.bed.rotor.gain.gain); this.rotor.start();
  }

  toggleMute() { this.muted = !this.muted; if (this.ready) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.c.currentTime, 0.03); return this.muted; }
  pause(p: boolean) { if (this.ready) void (p ? this.c.suspend() : this.c.resume()); }
  private level(k: string, v: number, f?: number) { const b = this.bed[k], t = this.c.currentTime; b.gain.gain.setTargetAtTime(v, t, 0.06); if (f) b.filter.frequency.setTargetAtTime(f, t, 0.06); }

  update(poses: [Pose, Pose], cam: THREE.Camera, mix: Mix, subject: number, cut: boolean, dt: number, contact: number, stand: THREE.Vector3) {
    if (!this.ready || dt <= 0) return;
    const m = MIX[mix], slow = mix === 'replay', scale = slow ? 0.3 : 1, e = cam.matrixWorld.elements;
    let spray = 0, kerb = 0;
    poses.forEach((p, i) => {
      const dx = p.x - cam.position.x, dy = 0.5 - cam.position.y, dz = p.z - cam.position.z, d = Math.hypot(dx, dy, dz);
      const closing = cut ? 0 : (this.prev[i] - d) / dt; this.prev[i] = d;
      const own = i === subject && (mix === 'onboard' || mix === 'rear' || mix === 'chase');
      const near = own ? 1 : 1 / (1 + (d / m.reach) ** 1.5), pan = own ? 0 : ((dx * e[0] + dy * e[1] + dz * e[2]) / Math.max(1, d)) * 0.85;
      const pitch = 1 / (1 - clamp(closing, -95, 95) * m.doppler / 343);
      this.voices[i].update(p, m.engine * near * (own ? 0.55 : 0.6), pan, m.tone * (own ? 1 : clamp(1.1 - d / 260, 0.25, 1)), own ? 1 : pitch, scale, dt, m.room * near);
      spray = Math.max(spray, smooth(8, 85, p.speed) * near); if (own || d < 12) kerb = Math.max(kerb, p.kerb * smooth(4, 30, p.speed));
    });
    const speed = own(mix) ? poses[subject].speed : 12, crowd = 1 / (1 + (cam.position.distanceTo(stand) / 130) ** 2);
    this.level('spray', spray * m.spray * 0.34 * (slow ? 0.5 : 1), 1700 + 2400 * spray); this.level('rain', m.rain * 0.05); this.level('drops', m.rain * 0.12);
    this.level('wind', m.wind * (0.06 + 0.55 * smooth(5, 90, speed)), 260 + speed * 9);
    this.level('crowd', m.crowd * crowd * 0.55, 700 + 90 * Math.sin(this.c.currentTime * 0.9)); this.level('cheer', m.crowd * crowd * 0.06 * (1 + Math.sin(this.c.currentTime * 2.3) * 0.4));
    this.level('kerb', kerb * 1.6, 110 + 60 * kerb); this.level('rotor', m.rotor * 0.5); this.thud.gain.setTargetAtTime(m.rotor * 0.45, this.c.currentTime, 0.05); this.level('thump', contact * 2.4);
    this.lid.frequency.setTargetAtTime(slow ? 420 : 19000, this.c.currentTime, slow ? 0.03 : 0.02);
  }
}
const own = (m: Mix) => m === 'onboard' || m === 'rear' || m === 'chase' || m === 'tracking';
