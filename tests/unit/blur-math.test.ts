import { describe, expect, test } from 'vitest';
import { BG_RADIUS, bgSigma, blurPx2d, gaussianHalfKernel, temporalWeight } from '../../src/renderer/bubble/blur-math';
import { BLUR_STRENGTH_DEFAULT, clampBlurStrength, isBlurStrength } from '../../src/shared/blur';

describe('gaussianHalfKernel', () => {
  test('is normalized over the full (mirrored) kernel', () => {
    const w = gaussianHalfKernel(BG_RADIUS, bgSigma(100));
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

describe('blur strength mapping', () => {
  test('default strength keeps the original look', () => {
    expect(bgSigma(BLUR_STRENGTH_DEFAULT)).toBe(5);
    expect(blurPx2d(BLUR_STRENGTH_DEFAULT)).toBe(14);
  });
  test('stronger is blurrier, bounded', () => {
    expect(bgSigma(0)).toBe(1);
    expect(bgSigma(100)).toBe(9);
    expect(bgSigma(150)).toBe(9);
    expect(blurPx2d(0)).toBe(4);
    expect(blurPx2d(100)).toBe(24);
  });
  test('the kernel radius covers two sigmas at full strength', () =>
    expect(BG_RADIUS).toBeGreaterThanOrEqual(2 * bgSigma(100)));
  test('validation and clamping', () => {
    expect(isBlurStrength(50)).toBe(true);
    expect(isBlurStrength(101)).toBe(false);
    expect(isBlurStrength(12.5)).toBe(false);
    expect(isBlurStrength('50')).toBe(false);
    expect(clampBlurStrength(130)).toBe(100);
    expect(clampBlurStrength(-3)).toBe(0);
    expect(clampBlurStrength('x')).toBe(BLUR_STRENGTH_DEFAULT);
  });
});
