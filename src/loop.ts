export const STEP = 1 / 60;
const MAX_FRAME = 0.25;

/** Fixed-timestep accumulator: game speed doesn't depend on the display's frame rate. */
export function createStepper(update: (dt: number) => void) {
  let pending = 0;
  return (elapsed: number) => {
    pending += Math.min(elapsed, MAX_FRAME);
    while (pending >= STEP) {
      update(STEP);
      pending -= STEP;
    }
  };
}
