import { TEAMS, type Race } from './sim/race';
import type { Pose } from './sim/car';
import { RPM_MAX } from './sim/constants';

const $ = (id: string) => document.getElementById(id)!;

export class Hud {
  private rows = TEAMS.map((_, i) => $('row' + i)); private lights = Array.from({ length: 15 }, () => { const i = document.createElement('i'); $('rev').append(i); return i; });
  private next = 0; private shown = -1; private note = 0;
  mode(m: 'menu' | 'race' | 'broadcast') { document.body.dataset.mode = m; }
  replay(on: boolean) { $('replay').hidden = !on; }
  say(text: string, seconds = 2) { $('note').textContent = text; $('note').classList.add('on'); this.note = performance.now() + seconds * 1000; }
  result(html: { title: string; sub: string } | null) { $('result').hidden = !html; if (html) { $('rTitle').textContent = html.title; $('rSub').textContent = html.sub; } }
  update(race: Race, p: Pose | null, now: number) {
    if (this.note && now > this.note) { $('note').classList.remove('on'); this.note = 0; }
    const done = race.finish[0] && race.finish[1], lead = done ? +(race.finish[1] < race.finish[0]) : race.leader();
    if (lead !== this.shown) { this.shown = lead; this.rows.forEach((r, i) => { r.style.transform = `translateY(${i === lead ? 0 : 100}%)`; r.querySelector('b')!.textContent = i === lead ? '1' : '2'; }); this.next = 0; }
    if (now >= this.next) { this.next = now + 90; const g = '+' + race.gap().toFixed(3); this.rows.forEach((r, i) => { r.querySelector('em')!.textContent = i === lead ? 'LEADER' : g; }); }
    if (!p) return;
    $('speed').textContent = String(Math.round(p.speed * 3.6)); $('gear').textContent = String(p.gear);
    const f = Math.max(0, (p.rpm - 5200) / (RPM_MAX * 0.985 - 5200)) * 15; this.lights.forEach((l, i) => { l.className = i < f ? 'on' : ''; });
  }
}
