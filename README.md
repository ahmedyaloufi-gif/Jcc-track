# Lap 52

A night race in the rain for the browser. Last lap, two open-wheel cars, a soaked circuit. Built with TypeScript, Vite and Three.js; every mesh, texture and sound is generated in code.

```bash
npm install
npm run dev      # then open the address it prints
npm test         # track, physics, AI and the 0.003 s finish
npm run build    # production build in dist/
```

| Key | Action |
|---|---|
| Arrows / WASD, Space | drive, brake |
| C | camera: chase, onboard, rear wing |
| V | 30-second TV broadcast |
| R | reset car (new race after the flag) |
| M / Q / Esc | mute / graphics quality / menu |

Gamepad: triggers and left stick, Y camera, X broadcast, Back reset, Start race.

## Where things are

- `src/sim`: circuit, car physics, AI driver, timing. No graphics, so it runs in tests.
- `src/world`: wet road shader and scenery. `src/car`: car models and liveries.
- `src/gfx`: spray, rain, reflections and post-processing (`pipeline.ts` shows the frame order).
- `src/tv`: cameras and the broadcast shot list. `src/audio.ts`: synthesised sound.
- Opening the page with `?manual` exposes `window.lap52` for stepping the game by hand (used for screenshots).

The circuit is flat on purpose: one mirrored render of the scene then gives true reflections everywhere.
