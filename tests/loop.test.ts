import { expect, test } from 'vitest';
import { createStepper, STEP } from '../src/loop';

test('runs one update per fixed step and reports the remainder', () => {
  let updates = 0;
  const step = createStepper(() => updates++);
  expect(step(STEP * 1.5)).toBeCloseTo(0.5);
  expect(updates).toBe(1);
  step(STEP * 0.6);
  expect(updates).toBe(2);
});

test('caps a long pause so the game does not race to catch up', () => {
  let updates = 0;
  createStepper(() => updates++)(60);
  expect(updates * STEP).toBeLessThanOrEqual(0.11);
});
