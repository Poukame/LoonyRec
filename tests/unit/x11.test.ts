import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parseWindowSourceId, parseXwininfo } from '../../src/main/system/x11';

const fixture = readFileSync(join(__dirname, '../fixtures/xwininfo.txt'), 'utf8');

describe('x11', () => {
  test('parseWindowSourceId', () => {
    expect(parseWindowSourceId('window:12345:0')).toBe(12345);
    expect(parseWindowSourceId('screen:0:0')).toBeNull();
    expect(parseWindowSourceId('window:abc:0')).toBeNull();
  });
  test('parseXwininfo reads the fixture', () => {
    expect(parseXwininfo(fixture)).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
  });
  test('parseXwininfo handles offsets', () => {
    const t = 'Absolute upper-left X:  1930\n  Absolute upper-left Y:  -5\n  Width: 640\n  Height: 480\n';
    expect(parseXwininfo(t)).toEqual({ x: 1930, y: -5, w: 640, h: 480 });
  });
  test('parseXwininfo throws on garbage', () => {
    expect(() => parseXwininfo('nope')).toThrow();
  });
});
