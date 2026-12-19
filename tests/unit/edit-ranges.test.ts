import { describe, expect, test } from 'vitest';
import { validateClipRanges, validateRanges } from '../../src/shared/home-model';

describe('validateRanges', () => {
  test('accepts ordered, non-overlapping ranges inside the video', () => {
    expect(validateRanges([{ start: 0, end: 3 }, { start: 3, end: 4 }, { start: 6, end: 10 }], 10))
      .toEqual([{ start: 0, end: 3 }, { start: 3, end: 4 }, { start: 6, end: 10 }]);
  });

  test('a tiny overshoot past the duration (rounding) is clamped, a real one is refused', () => {
    expect(validateRanges([{ start: 5, end: 10.005 }], 10)).toEqual([{ start: 5, end: 10 }]);
    expect(() => validateRanges([{ start: 5, end: 10.5 }], 10)).toThrow('pas valides');
  });

  test.each([
    ['not an array', 'x'],
    ['empty list', []],
    ['not objects', [1, 2]],
    ['null entry', [null]],
    ['NaN', [{ start: Number.NaN, end: 2 }]],
    ['Infinity', [{ start: 0, end: Number.POSITIVE_INFINITY }]],
    ['strings', [{ start: '0', end: '2' }]],
    ['negative start', [{ start: -1, end: 2 }]],
    ['inverted', [{ start: 4, end: 2 }]],
    ['empty range', [{ start: 2, end: 2 }]],
    ['shorter than the minimum', [{ start: 2, end: 2.05 }]],
    ['overlapping', [{ start: 0, end: 5 }, { start: 4, end: 8 }]],
    ['out of order', [{ start: 6, end: 8 }, { start: 0, end: 2 }]],
  ])('refuses %s', (_name, raw) => {
    expect(() => validateRanges(raw, 10)).toThrow('pas valides');
  });
});

describe('validateClipRanges', () => {
  const durations = { rec: 10, a: 4 };

  test('accepts ranges of known clips, each clip in one run, checked against its own length', () => {
    const raw = [{ clipId: 'a', start: 0, end: 4 }, { clipId: 'rec', start: 0, end: 3 }, { clipId: 'rec', start: 5, end: 10 }];
    expect(validateClipRanges(raw, durations)).toEqual(raw);
  });

  test.each([
    ['an unknown clip', [{ clipId: 'zz', start: 0, end: 1 }]],
    ['no clip id', [{ start: 0, end: 1 }]],
    ['a range past the clip', [{ clipId: 'a', start: 0, end: 5 }]],
    ['a clip split in two runs', [{ clipId: 'rec', start: 0, end: 1 }, { clipId: 'a', start: 0, end: 1 }, { clipId: 'rec', start: 2, end: 3 }]],
    ['an empty list', []],
  ])('refuses %s', (_name, raw) => {
    expect(() => validateClipRanges(raw, durations)).toThrow('pas valides');
  });
});
