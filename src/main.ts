import { createStepper } from './loop';

const canvas = document.querySelector<HTMLCanvasElement>('#game')!;
const ctx = canvas.getContext('2d')!;
let time = 0;

const step = createStepper((dt) => {
  time += dt;
});

function resize() {
  canvas.width = innerWidth * devicePixelRatio;
  canvas.height = innerHeight * devicePixelRatio;
}
addEventListener('resize', resize);
resize();

// Placeholder screen, to be replaced by the game.
function render() {
  const { width, height } = canvas;
  ctx.fillStyle = '#111';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#eee';
  ctx.textAlign = 'center';
  ctx.font = `${24 * devicePixelRatio}px system-ui, sans-serif`;
  ctx.fillText(`Ready to build (${time.toFixed(1)} s)`, width / 2, height / 2);
}

let last = performance.now();
function frame(now: number) {
  step(Math.max(0, now - last) / 1000);
  last = now;
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
