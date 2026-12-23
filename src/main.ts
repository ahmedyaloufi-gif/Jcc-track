import * as THREE from 'three';
import { CarModel, LIVERIES } from './car/model';
import { G, Glows } from './gfx/shared';
import { Pipeline, QUALITY, type Quality } from './gfx/pipeline';
import { Rain } from './gfx/rain';
import { Spray } from './gfx/spray';
import { buildEnvironment } from './gfx/textures';
import { Hud } from './hud';
import { Input } from './input';
import { createStepper, STEP } from './loop';
import { Race, TEAMS } from './sim/race';
import { buildTrack, sample } from './sim/track';
import { Broadcast } from './tv/broadcast';
import { newShot, PLAY_CAMS, PlayCamera } from './tv/view';
import { brakeBoards, buildScenery } from './world/scenery';
import { Sound } from './audio';
import { clamp, wrapAngle } from './util';

type Mode = 'menu' | 'race' | 'broadcast';
const canvas = document.querySelector<HTMLCanvasElement>('#game')!, loading = document.getElementById('load')!;

function boot() {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', depth: false });
  renderer.toneMapping = THREE.NoToneMapping; renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.info.autoReset = false;
  const scene = new THREE.Scene(), velocity = new THREE.Scene();
  scene.fog = new THREE.FogExp2(new THREE.Color(0.016, 0.02, 0.028), 0.0024);

  const track = buildTrack(), world = buildScenery(track); scene.add(world.group, brakeBoards(track));
  const env = buildEnvironment(renderer), lights = new Glows(8, i => [1.05, 1.05, 2.1, 1.1][i % 4], 0.25); scene.add(lights.mesh);
  const cars = LIVERIES.map((l, i) => { const m = new CarModel(l, i, lights, env); scene.add(m.root); velocity.add(m.velocity); return m; });
  // Real lights for the car bodies only: the few nearest floodlights, fading to nothing before they are swapped.
  scene.add(new THREE.HemisphereLight(0x8fa6c8, 0x14171a, 0.55));
  const pool = Array.from({ length: 5 }, () => { const l = new THREE.PointLight(0xdcebff, 0, 105, 2); scene.add(l); return l; });

  const spray = new Spray(), rain = new Rain(), pipe = new Pipeline(renderer, scene, velocity, spray, rain);
  const race = new Race(track), shot = newShot(), play = new PlayCamera(), hud = new Hud(), input = new Input(), sound = new Sound();
  race.onStep = (r, dt) => spray.emit(r, dt);
  const show = new Broadcast(race, () => spray.clear());
  let mode: Mode = 'menu', me = 1, over = 0, cut = true, stuck = 0, paused = false;
  const stand = new THREE.Vector3(50, 6, -24);

  // --- settings
  const store = { get: (k: string) => { try { return localStorage.getItem('lap52-' + k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem('lap52-' + k, v); } catch { /* private mode */ } } };
  let quality = (store.get('quality') as Quality) || (matchMedia('(pointer: coarse)').matches ? 'low' : 'high'); if (!(quality in QUALITY)) quality = 'high';
  function resize() {
    const dpr = Math.min(devicePixelRatio, 2), w = Math.max(64, Math.round(innerWidth * dpr)), h = Math.max(64, Math.round(innerHeight * dpr));
    renderer.setSize(w, h, false); pipe.resize(w, h);
  }
  function setQuality(q: Quality, keep = true) {
    quality = q; pipe.quality = q; pipe.renderScale = 1; world.setCrowd({ low: 0.35, medium: 0.7, high: 1 }[q]); resize(); if (keep) store.set('quality', q);
    document.querySelectorAll<HTMLInputElement>('input[name=q]').forEach(r => { r.checked = r.value === q; });
  }
  setQuality(quality, false);
  addEventListener('resize', resize);

  // --- modes
  function startRace(car = me) {
    me = car; mode = 'race'; over = 0; stuck = 0; race.player = me; race.finishDist = track.length; spray.clear();
    const d = [-150, -150]; d[me] = -163; const v = 70;
    race.setup(d[0], 1.4, v, d[1], me ? -1.2 : 1.4, v); if (!me) race.cars[0].put(-163, -1.2, v), race.cars[1].put(-150, 1.4, v);
    race.controls = { throttle: 1, brake: 0, steer: 0 };
    race.player = -1; for (let i = 0; i < 90; i++) race.step(); race.player = me; race.cars.forEach((c, i) => { c.assist = i === me ? 0.75 : 0; });
    hud.mode('race'); hud.result(null); hud.replay(false); cut = true; hud.say('Last lap. Get past.', 2.2);
  }
  function startShow(menu = false) { mode = menu ? 'menu' : 'broadcast'; over = 0; show.start(); hud.mode(mode); hud.result(null); hud.replay(false); cut = true; }
  function resetCar() {
    if (mode !== 'race') return;
    if (over) return startRace();
    const c = race.cars[me]; c.put(c.dist, clamp(sample(track, track.line, c.s), -4, 4), Math.min(22, sample(track, track.speed, c.s))); c.assist = 0.75; cut = true;
  }
  function act(a: string) {
    if (a !== 'mute') sound.start();
    if (a === 'camera' && mode === 'race') { play.mode = PLAY_CAMS[(PLAY_CAMS.indexOf(play.mode) + 1) % 3]; cut = true; }
    else if (a === 'reset') resetCar();
    else if (a === 'broadcast') { if (mode === 'broadcast') startRace(); else startShow(); }
    else if (a === 'mute') hud.say(sound.toggleMute() ? 'Sound off' : 'Sound on', 1.2);
    else if (a === 'quality') { const l = Object.keys(QUALITY) as Quality[]; setQuality(l[(l.indexOf(quality) + 1) % 3]); hud.say('Graphics: ' + quality, 1.4); }
    else if (a === 'menu') { if (mode !== 'menu') startShow(true); }
    else if (a === 'enter' && (mode === 'menu' || mode === 'broadcast' || over)) startRace();
  }
  input.onPress = act;
  document.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest('button'); sound.start(); if (!b) return; b.blur();
    if (b.dataset.car) startRace(+b.dataset.car); else if (b.dataset.act) act(b.dataset.act);
  });
  document.querySelectorAll<HTMLInputElement>('input[name=q]').forEach(r => r.addEventListener('change', () => { setQuality(r.value as Quality); r.blur(); }));
  input.touch.active = matchMedia('(pointer: coarse)').matches;
  document.querySelectorAll<HTMLElement>('[data-t]').forEach(b => {
    const k = b.dataset.t as 'left' | 'right' | 'brake';
    b.addEventListener('pointerdown', e => { input.touch[k] = true; e.preventDefault(); }); for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => { input.touch[k] = false; });
  });
  document.addEventListener('visibilitychange', () => { paused = document.hidden; sound.pause(paused); last = performance.now(); });

  // --- one fixed step of whatever is running
  const step = createStepper(dt => {
    if (mode === 'race') {
      input.read(race.controls, dt, race.cars[me].u); race.step(dt);
      const c = race.cars[me]; stuck = c.u < 1.5 && race.controls.throttle > 0.5 ? stuck + dt : 0; if (stuck > 2.5) { stuck = 0; resetCar(); }
      if (!over && race.finish[me]) {
        const o = 1 - me, won = !race.finish[o]; over = 1;
        if (won) { hud.say('P1 at the line', 2); }
      }
      if (over === 1 && (race.finish[1 - me] || race.time - race.finish[me] > 12)) {
        over = 2; const both = race.finish[1 - me] > 0, won = !both || race.finish[me] < race.finish[1 - me], g = race.gap().toFixed(3);
        hud.result({ title: won ? 'You win the race' : 'Second, just', sub: both ? `Car ${TEAMS[won ? me : 1 - me].number} took it by ${g} seconds.` : `Car ${TEAMS[1 - me].number} never made it to the line in time.` });
      }
    } else {
      if (show.step(dt)) cut = true;
      if (show.done) {
        if (!over) { over = race.time + 1; hold = 0; if (mode === 'broadcast') hud.result({ title: 'Draxel wins', sub: `Car 36 beats car 71 by ${race.gap().toFixed(3)} seconds.` }); }
        hold += dt; if (mode === 'menu' && hold > 1) startShow(true);
      }
    }
  });
  let hold = 0;

  function lightCars(x: number, z: number) {
    const near = world.masts.map(m => ({ m, d: (m.x - x) ** 2 + (m.z - z) ** 2 })).sort((a, b) => a.d - b.d);
    pool.forEach((l, i) => {
      const { m, d } = near[i], facing = Math.max(0, -((m.x - x) * m.aimX + (m.z - z) * m.aimZ) / Math.sqrt(d + 1));
      l.position.set(m.x, m.y, m.z); l.intensity = 4900 * (0.18 + 0.82 * facing) * clamp((near[5].d - d) / 1500, 0, 1);
    });
  }

  let free: number[] | null = null; // fixed camera, test hook only
  const prev = new THREE.Vector3(); let prevTime = 0;
  function draw(alpha: number, frameDt: number, render = true) {
    const live = mode !== 'race', time = live ? show.clock(alpha) : race.time - STEP * (1 - alpha);
    const poses = race.at(time), dt = cut ? 0 : Math.max(0, time - prevTime);
    shot.cut = cut; G.uTime.value = time;
    if (live) show.film(shot, poses, time, cut ? 0 : frameDt); else play.update(shot, poses, me, time, frameDt);
    hud.replay(live && show.replay && mode === 'broadcast');
    const c = shot.camera; c.updateMatrixWorld(true);
    if (cut || dt <= 0) { if (cut) shot.velocity.set(0, 0, 0); } else shot.velocity.copy(c.position).sub(prev).divideScalar(dt).clampLength(0, 110);
    if (cut && (shot.mix === 'onboard' || shot.mix === 'rear' || shot.mix === 'chase' || shot.mix === 'tracking')) { const p = poses[shot.subject]; shot.velocity.set(Math.sin(p.yaw) * p.speed, 0, Math.cos(p.yaw) * p.speed); }
    prev.copy(c.position); prevTime = time;
    cars.forEach((m, i) => { m.eye.copy(c.position); m.apply(poses[i], time, cut); }); lights.commit();
    lightCars((poses[0].x + poses[1].x) / 2 + (poses[shot.subject].x - (poses[0].x + poses[1].x) / 2) * 0.6, (poses[0].z + poses[1].z) / 2 + (poses[shot.subject].z - (poses[0].z + poses[1].z) / 2) * 0.6);
    spray.uniforms.uOwner.value.fromArray(shot.own); if (render) spray.upload();
    if (free) { shot.camera.position.fromArray(free, 0); shot.camera.up.set(0, 1, 0); shot.camera.lookAt(free[3], free[4], free[5]); shot.camera.fov = free[6]; shot.aperture = 0; shot.lens = 0; shot.shutter = 0; }
    if (render) { renderer.info.reset(); pipe.render(shot, frameDt); }
    sound.update(poses, c, shot.mix, shot.subject, cut, frameDt, race.contact, stand);
    hud.update(race, mode === 'race' ? poses[me] : null, performance.now());
    cut = false;
  }

  // --- frame loop with dynamic resolution
  let last = performance.now(), slow = 0, fast = 0;
  function frame(now: number) {
    requestAnimationFrame(frame);
    if (paused) return;
    const dt = Math.max(0.0005, (now - last) / 1000); last = now;
    draw(step(dt), Math.min(dt, 0.1));
    if (dt > 0.25) return;
    slow = dt > 1 / 52 ? slow + dt : Math.max(0, slow - dt * 2); fast = dt < 1 / 57 ? fast + dt : 0;
    if (slow > 0.8 && pipe.renderScale > 0.5) { pipe.renderScale = Math.max(0.5, pipe.renderScale - 0.1); slow = 0; resize(); }
    else if (fast > 12 && pipe.renderScale < 1) { pipe.renderScale = Math.min(1, pipe.renderScale + 0.1); fast = 0; resize(); }
  }
  startShow(true);
  loading.classList.add('gone');
  if (new URLSearchParams(location.search).has('manual')) {
    // Test hook: advance and draw on demand instead of in real time.
    Object.assign(window, { lap52: { race, show, play, pipe, hud, renderer, startRace, startShow, setQuality, wrapAngle,
      seek(t: number) { show.t = t; show.goto(t); cut = true; }, advance(seconds: number, frames = 2) { const n = Math.round(seconds * 60); for (let i = 0; i < n; i++) { const a = step(1 / 60 + 1e-9); draw(a, 1 / 60, i >= n - frames); } }, free(f: number[] | null) { free = f; }, set mode(m: Mode) { mode = m; hud.mode(m); } } });
  } else requestAnimationFrame(frame);
}

// Let the loading message paint before the heavy work starts.
requestAnimationFrame(() => setTimeout(() => {
  try { boot(); } catch (e) { console.error(e); loading.textContent = 'This game needs WebGL 2. Try a current version of Chrome, Edge, Firefox or Safari.'; }
}, 20));
