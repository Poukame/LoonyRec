import { describe, expect, test } from 'vitest';
import { anchoredScroll, barLevels, clampZoom, followScroll, formatTick, joinWaveforms, rulerStep } from '../../src/shared/timeline-zoom';

describe('timeline zoom', () => {
  test('the zoom stays between ×1 and ×32', () => {
    expect(clampZoom(0.5)).toBe(1);
    expect(clampZoom(4)).toBe(4);
    expect(clampZoom(100)).toBe(32);
    expect(clampZoom(Number.NaN)).toBe(1);
  });

  test('a zoom keeps the anchored time under the same screen position, within what can be scrolled', () => {
    expect(anchoredScroll(2000, 300, 5000)).toBe(1700);
    expect(anchoredScroll(100, 300, 5000)).toBe(0);
    expect(anchoredScroll(9000, 300, 5000)).toBe(5000);
  });

  test('the view follows the playhead only when it leaves it, bringing it back near the left edge', () => {
    expect(followScroll(500, 0, 1000, 3000)).toBeNull();
    expect(followScroll(1200, 0, 1000, 3000)).toBe(1100);
    expect(followScroll(50, 1000, 1000, 3000)).toBe(0);
    expect(followScroll(3990, 3000, 1000, 3000)).toBeNull(); // the end: nowhere further to scroll
  });

  test('ruler graduations stay readable at every scale', () => {
    expect(rulerStep(10)).toEqual({ major: 10, minor: 2 });
    expect(rulerStep(1000)).toEqual({ major: 0.1, minor: 0.1 / 5 });
    expect(rulerStep(0.01).major).toBe(3600);
  });

  test('ruler labels: m:ss, tenths on fine graduations, hours when needed', () => {
    expect(formatTick(41, 1)).toBe('0:41');
    expect(formatTick(41.5, 0.5)).toBe('0:41.5');
    expect(formatTick(3725, 60)).toBe('1:02:05');
  });

  test('each bar keeps the loudest peak it covers, so a short clap survives a zoom out', () => {
    const peaks = new Uint8Array(100).fill(10);
    peaks[57] = 255; // clap at 5.7 s with 10 peaks per second
    const bars = barLevels(peaks, 10, 0, 10, 4);
    expect(bars.length).toBe(4);
    expect(bars[2]).toBe(1);
    expect(bars[0]).toBeCloseTo(10 / 255, 5);
    expect(barLevels(peaks, 10, 5, 5, 4).every((b) => b === 0)).toBe(true);
  });
});

describe('joinWaveforms', () => {
  const wf = (rate: number, values: number[]) => ({ peaksPerSec: rate, peaks: Uint8Array.from(values) });

  test('lays clips end to end at the common rate, a silent clip flat', () => {
    const r = joinWaveforms([
      { data: wf(2, [10, 20, 30, 40]), duration: 2 },
      { data: null, duration: 1 },
      { data: wf(4, [1, 9, 2, 3, 7, 5, 0, 0]), duration: 2 },
    ], 2);
    expect(r?.peaksPerSec).toBe(2);
    expect(Array.from(r!.peaks)).toEqual([10, 20, 30, 40, 0, 0, 9, 3, 7, 0]);
  });

  test('null when no clip has sound', () => {
    expect(joinWaveforms([{ data: null, duration: 3 }], 10)).toBeNull();
  });
});
