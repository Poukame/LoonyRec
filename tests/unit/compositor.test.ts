import { describe, expect, test } from 'vitest';
import { coverCrop } from '../../src/renderer/bubble/compositor';

describe('coverCrop', () => {
  test('same aspect ratio keeps the whole frame', () =>
    expect(coverCrop(1280, 720, 1280, 720)).toEqual({ sx: 0, sy: 0, sw: 1280, sh: 720 }));
  test('4:3 source is cropped top and bottom to 16:9', () =>
    expect(coverCrop(640, 480, 1280, 720)).toEqual({ sx: 0, sy: 60, sw: 640, sh: 360 }));
  test('wider source is cropped left and right', () =>
    expect(coverCrop(1920, 720, 1280, 720)).toEqual({ sx: 320, sy: 0, sw: 1280, sh: 720 }));
});
