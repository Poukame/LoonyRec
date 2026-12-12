import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defaultSettings, loadSettings } from '../../src/main/settings';
import { applyPatch } from '../../src/main/settings-service';
import { clampBorderWidth, clickThrough, parseBubbleLook } from '../../src/shared/bubble-look';
import { shapePath } from '../../src/renderer/bubble/shape';
import { personFromBackground } from '../../src/renderer/bubble/blur-math';

vi.mock('electron', () => ({ BrowserWindow: class {}, desktopCapturer: {}, dialog: {}, screen: {}, shell: {} }));
const { createHomeHandlers } = await import('../../src/main/windows/home');

let d: string;
beforeEach(() => { d = mkdtempSync(join(tmpdir(), 'loonyrec-look-')); });
afterEach(() => rmSync(d, { recursive: true, force: true }));

describe('bubble look settings', () => {
  test('defaults to a circle without outline', () => {
    const l = defaultSettings('/d').last;
    expect(l.bubbleShape).toBe('circle');
    expect(l.bubbleBorder).toEqual({ color: '#ffffff', width: 0 });
  });
  test('loads valid values', async () => {
    const f = join(d, 's.json');
    writeFileSync(f, JSON.stringify({ last: { bubbleShape: 'portrait', bubbleBorder: { color: '#FF0080', width: 6 } } }));
    const l = (await loadSettings(f, '/d')).last;
    expect(l.bubbleShape).toBe('portrait');
    expect(l.bubbleBorder).toEqual({ color: '#ff0080', width: 6 });
  });
  test('invalid stored values fall back to defaults, width is clamped', async () => {
    const f = join(d, 's.json');
    writeFileSync(f, JSON.stringify({ last: { bubbleShape: 'star', bubbleBorder: { color: 'red', width: 99 } } }));
    const l = (await loadSettings(f, '/d')).last;
    expect(l.bubbleShape).toBe('circle');
    expect(l.bubbleBorder).toEqual({ color: '#ffffff', width: 16 });
  });
  test('applyPatch accepts a valid look', () => {
    const r = applyPatch(defaultSettings('/d'), { last: { bubbleShape: 'squircle', bubbleBorder: { color: '#00ff00', width: 3 } } });
    expect(r.ok && r.settings.last.bubbleShape).toBe('squircle');
    expect(r.ok && r.settings.last.bubbleBorder).toEqual({ color: '#00ff00', width: 3 });
  });
  test.each([
    { bubbleShape: 'hexagon' },
    { bubbleBorder: { color: '#00ff00', width: 17 } },
    { bubbleBorder: { color: '#00ff00', width: 2.5 } },
    { bubbleBorder: { color: 'green', width: 2 } },
    { bubbleBorder: 'x' },
  ])('applyPatch rejects %o', (last) => expect(applyPatch(defaultSettings('/d'), { last }).ok).toBe(false));
});

describe('parseBubbleLook', () => {
  test('keeps valid values', () =>
    expect(parseBubbleLook({ shape: 'portrait', border: { color: '#123abc', width: 4 } })).toEqual({ shape: 'portrait', border: { color: '#123abc', width: 4 } }));
  test('replaces each invalid field by its default', () =>
    expect(parseBubbleLook({ shape: 1, border: { color: 'nope', width: -3 } })).toEqual({ shape: 'circle', border: { color: '#ffffff', width: 0 } }));
  test('accepts garbage', () => expect(parseBubbleLook(null)).toEqual({ shape: 'circle', border: { color: '#ffffff', width: 0 } }));
  test('clampBorderWidth rounds and bounds', () => {
    expect(clampBorderWidth(3.6)).toBe(4);
    expect(clampBorderWidth(40)).toBe(16);
    expect(clampBorderWidth(NaN)).toBe(0);
  });
});

describe('shapePath', () => {
  const coords = (d: string): number[][] =>
    [...d.matchAll(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  test.each(['circle', 'portrait', 'landscape', 'squircle'] as const)('%s is a closed path inside w×h', (shape) => {
    const d = shapePath(shape, 124, 220);
    expect(d.startsWith('M')).toBe(true);
    expect(d.endsWith('Z')).toBe(true);
    for (const [x, y] of coords(d)) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
    }
  });
  test('squircle touches the middle of each edge', () => {
    const pts = coords(shapePath('squircle', 200, 200));
    expect(pts).toContainEqual([200, 100]);
    expect(pts).toContainEqual([100, 200]);
    expect(pts).toContainEqual([0, 100]);
    expect(pts).toContainEqual([100, 0]);
  });
  test('squircle hugs the corners closer than a circle', () => {
    // À 45°, une superellipse n=5 est bien plus près du coin (200,200) qu'un cercle (≈170,7).
    const pts = coords(shapePath('squircle', 200, 200));
    const diag = Math.max(...pts.filter(([x, y]) => Math.abs(x - y) < 1).map(([x]) => x));
    expect(diag).toBeGreaterThan(185);
  });
  test('degenerate size gives an empty path', () => expect(shapePath('circle', 0, 10)).toBe('M0 0Z'));
});

describe('home handler setBubbleLook', () => {
  test('validates the look before it reaches the bubble', () => {
    const setLook = vi.fn();
    const h = createHomeHandlers({ bubble: { setLook } } as never, {} as never);
    h.setBubbleLook({ shape: 'portrait', border: { color: 'evil', width: 999 }, extra: 1 });
    expect(setLook).toHaveBeenCalledWith({ shape: 'portrait', border: { color: '#ffffff', width: 16 } });
  });
});

describe('blurQuality setting', () => {
  test('defaults to standard', () => expect(defaultSettings('/d').last.blurQuality).toBe('standard'));
  test('loads high, and falls back to standard on garbage', async () => {
    const f = join(d, 's.json');
    writeFileSync(f, JSON.stringify({ last: { blurQuality: 'high' } }));
    expect((await loadSettings(f, '/d')).last.blurQuality).toBe('high');
    writeFileSync(f, JSON.stringify({ last: { blurQuality: 'ultra' } }));
    expect((await loadSettings(f, '/d')).last.blurQuality).toBe('standard');
  });
  test('applyPatch accepts high and rejects unknown values', () => {
    const r = applyPatch(defaultSettings('/d'), { last: { blurQuality: 'high' } });
    expect(r.ok && r.settings.last.blurQuality).toBe('high');
    expect(applyPatch(defaultSettings('/d'), { last: { blurQuality: 'max' } }).ok).toBe(false);
  });
  test('home handler sends only a valid quality to the bubble', () => {
    const setBlurQuality = vi.fn();
    const h = createHomeHandlers({ bubble: { setBlurQuality } } as never, {} as never);
    h.setBlurQuality('high');
    h.setBlurQuality('evil');
    expect(setBlurQuality.mock.calls).toEqual([['high'], ['standard']]);
  });
});

describe('personFromBackground', () => {
  test('turns the multiclass background confidence into person confidence', () => {
    const m = new Float32Array([0, 1, 0.25]);
    expect(Array.from(personFromBackground(m))).toEqual([1, 0, 0.75]);
  });
});

describe('cutout shape', () => {
  test('is a valid shape', () => expect(parseBubbleLook({ shape: 'cutout' }).shape).toBe('cutout'));
  test('applyPatch accepts it', () => {
    const r = applyPatch(defaultSettings('/d'), { last: { bubbleShape: 'cutout' } });
    expect(r.ok && r.settings.last.bubbleShape).toBe('cutout');
  });
  test('its path is the whole window (no clipping)', () => expect(shapePath('cutout', 320, 180)).toBe('M0 0H320V180H0Z'));
});

describe('clickThrough', () => {
  test.each([
    [{ concealed: false, shape: 'circle', recording: true }, false],
    [{ concealed: true, shape: 'circle', recording: false }, true],
    [{ concealed: false, shape: 'cutout', recording: false }, false],
    [{ concealed: false, shape: 'cutout', recording: true }, true],
    [{ concealed: true, shape: 'cutout', recording: false }, true],
  ] as const)('%o → %s', (s, expected) => expect(clickThrough(s)).toBe(expected));
});
