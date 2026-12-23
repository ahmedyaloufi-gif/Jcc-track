export const STEP = 1 / 120;
const MAX_FRAME = 0.1;

/**
 * Fixed-timestep accumulator: the race behaves the same at any frame rate.
 * Returns how far (0..1) the display is between the last two steps, for interpolation.
 */
export function createStepper(update: (dt: number) => void) {
  let pending = 0;
  return (elapsed: number) => {
    pending += Math.min(elapsed, MAX_FRAME);
    while (pending >= STEP) {
      update(STEP);
      pending -= STEP;
    }
    return pending / STEP;
  };
}
