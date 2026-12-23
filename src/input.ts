import type { Controls } from './sim/car';
import { clamp, damp } from './util';

/** Keyboard, gamepad and touch, merged into one set of controls. Keys ramp so they feel analogue. */
export class Input {
  private keys = new Set<string>(); private steer = 0; private padWas: boolean[] = [];
  touch = { left: false, right: false, brake: false, active: false };
  onPress: (action: string) => void = () => {};
  constructor() {
    const map: Record<string, string> = { KeyC: 'camera', KeyR: 'reset', KeyV: 'broadcast', KeyM: 'mute', KeyQ: 'quality', Escape: 'menu', Enter: 'enter' };
    addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^(Arrow|Space)/.test(e.code)) e.preventDefault();
      if (!e.repeat && map[e.code]) this.onPress(map[e.code]);
      this.keys.add(e.code);
    });
    addEventListener('keyup', e => this.keys.delete(e.code)); addEventListener('blur', () => this.keys.clear());
  }
  read(out: Controls, dt: number, speed: number) {
    const k = (...c: string[]) => c.some(x => this.keys.has(x)) ? 1 : 0;
    let throttle = k('ArrowUp', 'KeyW'), brake = k('ArrowDown', 'KeyS', 'Space'), want = k('ArrowLeft', 'KeyA') - k('ArrowRight', 'KeyD');
    if (this.touch.active) { brake = Math.max(brake, +this.touch.brake); throttle = Math.max(throttle, brake ? 0 : 1); want += +this.touch.left - +this.touch.right; }
    const pad = navigator.getGamepads?.().find(p => p && p.connected);
    let analogue = 0;
    if (pad) {
      const x = pad.axes[0] ?? 0; analogue = Math.abs(x) > 0.08 ? -Math.sign(x) * ((Math.abs(x) - 0.08) / 0.92) ** 1.4 : 0;
      throttle = Math.max(throttle, pad.buttons[7]?.value ?? 0, +(pad.buttons[0]?.pressed ?? false)); brake = Math.max(brake, pad.buttons[6]?.value ?? 0, +(pad.buttons[1]?.pressed ?? false));
      if (pad.buttons[14]?.pressed) want += 1; if (pad.buttons[15]?.pressed) want -= 1;
      const acts: [number, string][] = [[3, 'camera'], [8, 'reset'], [9, 'enter'], [2, 'broadcast']];
      for (const [b, a] of acts) { const on = pad.buttons[b]?.pressed ?? false; if (on && !this.padWas[b]) this.onPress(a); this.padWas[b] = on; }
    }
    want = clamp(want, -1, 1);
    const rate = want === 0 ? 11 : Math.sign(want) !== Math.sign(this.steer) ? 9 : 5.5 - 2.4 * Math.min(1, speed / 80);
    this.steer += (want - this.steer) * damp(rate, dt); if (Math.abs(this.steer) < 0.002) this.steer = 0;
    out.throttle = throttle; out.brake = brake; out.steer = analogue || this.steer;
  }
}
