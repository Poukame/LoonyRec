import { describe, expect, test } from 'vitest';
import { BG_RADIUS, BG_SIGMA, gaussianHalfKernel, temporalWeight } from '../../src/renderer/bubble/blur-math';

describe('gaussianHalfKernel', () => {
  test('is normalized over the full (mirrored) kernel', () => {
    const w = gaussianHalfKernel(BG_RADIUS, BG_SIGMA);
    let total = w[0];
    for (let i = 1; i < w.length; i++) total += 2 * w[i];
    expect(total).toBeCloseTo(1, 6);
  });
  test('decreases away from the centre', () => {
    const w = gaussianHalfKernel(4, 2);
    for (let i = 1; i < w.length; i++) expect(w[i]).toBeLessThan(w[i - 1]);
  });
});

describe('temporalWeight', () => {
  test('smooths small changes', () => expect(temporalWeight(0.05)).toBe(0.35));
  test('follows large changes quickly', () => expect(temporalWeight(0.8)).toBe(0.9));
  test('is symmetric', () => expect(temporalWeight(-0.3)).toBe(temporalWeight(0.3)));
});
