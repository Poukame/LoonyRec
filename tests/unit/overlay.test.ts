import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { OverlayView } from '../../src/shared/ipc';

vi.mock('electron', () => ({ BrowserWindow: class {}, globalShortcut: {}, screen: {} }));

const { createCountdown, createOverlayCore } = await import('../../src/main/windows/overlay');

const timers = { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (h: unknown) => clearTimeout(h as never) };
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe('createCountdown', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  test('shows 3, 2, 1 one second each, hides the digit, then resolves true 150 ms later', async () => {
    const log: string[] = [];
    const c = createCountdown({ digit: (n) => log.push(`digit ${n}`), finish: () => log.push('finish') }, timers);
    let result: boolean | null = null;
    void c.done.then((r) => { result = r; });
    expect(log).toEqual(['digit 3']);
    await vi.advanceTimersByTimeAsync(999);
    expect(log).toEqual(['digit 3']);
    await vi.advanceTimersByTimeAsync(1);
    expect(log).toEqual(['digit 3', 'digit 2']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(log).toEqual(['digit 3', 'digit 2', 'digit 1']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(log).toEqual(['digit 3', 'digit 2', 'digit 1', 'finish']);
    await vi.advanceTimersByTimeAsync(149);
    expect(result).toBeNull(); // the digit must be off screen before recording starts
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toBe(true);
  });

  test('cancel stops the sequence and resolves false', async () => {
    const digit = vi.fn();
    const finish = vi.fn();
    const c = createCountdown({ digit, finish }, timers);
    await vi.advanceTimersByTimeAsync(1500);
    c.cancel();
    await expect(c.done).resolves.toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(digit.mock.calls).toEqual([[3], [2]]);
    expect(finish).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  test('cancel after the end changes nothing', async () => {
    const c = createCountdown({ digit: () => {}, finish: () => {} }, timers);
    await vi.advanceTimersByTimeAsync(3150);
    c.cancel();
    await expect(c.done).resolves.toBe(true);
  });
});

function setup(origin = { x: -1920, y: 0 }) {
  const views: OverlayView[] = [];
  const presents: string[] = [];
  let onEscape: (() => void) | null = null;
  const deps = {
    origin,
    send: vi.fn((v: OverlayView) => { views.push(v); }),
    present: vi.fn((p: string) => { presents.push(p); }),
    displayUnderCursor: vi.fn(() => ({ x: 0, y: 0, w: 1920, h: 1080 })),
    primaryDisplay: vi.fn(() => ({ x: 0, y: 0, w: 1920, h: 1080 })),
    escapeKey: { register: vi.fn((cb: () => void) => { onEscape = cb; }), unregister: vi.fn(() => { onEscape = null; }) },
    timers,
  };
  const core = createOverlayCore(deps);
  return { core, deps, views, presents, last: () => views[views.length - 1], escape: () => onEscape?.() };
}

describe('createOverlayCore', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  test('selectRegion: interactive select view, page rect converted to screen coordinates', async () => {
    const t = setup();
    const p = t.core.selectRegion();
    const view = t.last();
    expect(view.mode).toBe('select');
    expect(t.presents).toEqual(['interactive']);
    t.core.onSelected({ seq: view.seq, rect: { x: 1800, y: 100, w: 300, h: 200 } }); // across both monitors
    await expect(p).resolves.toEqual({ x: -120, y: 100, w: 300, h: 200 });
    expect(t.last().mode).toBe('hidden'); // no frames to show
    expect(t.presents.at(-1)).toBe('hidden');
  });

  test('selectRegion: Escape (null) resolves null', async () => {
    const t = setup();
    const p = t.core.selectRegion();
    t.core.onSelected({ seq: t.last().seq, rect: null });
    await expect(p).resolves.toBeNull();
  });

  test('selectRegion ignores stale, malformed or too small answers', async () => {
    const t = setup();
    const p = t.core.selectRegion();
    const seq = t.last().seq;
    let settled = false;
    void p.then(() => { settled = true; });
    t.core.onSelected({ seq: seq - 1, rect: { x: 0, y: 0, w: 100, h: 100 } });
    t.core.onSelected({ seq, rect: { x: 0, y: 0, w: 7, h: 100 } });
    t.core.onSelected({ seq, rect: { x: 'a', y: 0, w: 100, h: 100 } });
    t.core.onSelected({ seq, rect: { x: 0, y: 0, w: Infinity, h: 100 } });
    t.core.onSelected(null);
    await flush();
    expect(settled).toBe(false);
    t.core.onSelected({ seq, rect: { x: 0, y: 0, w: 8, h: 8 } });
    await expect(p).resolves.toEqual({ x: -1920, y: 0, w: 8, h: 8 });
  });

  test('editBlur: zones and banner in page coordinates; the answer is filtered and converted back', async () => {
    const t = setup();
    t.deps.displayUnderCursor.mockReturnValue({ x: -1920, y: 0, w: 1920, h: 1080 });
    const p = t.core.editBlur([{ x: -100, y: 10, w: 50, h: 50 }, { x: 0, y: 0, w: 4, h: 4 }]);
    const view = t.last();
    expect(view).toEqual({ mode: 'blur', seq: view.seq, zones: [{ x: 1820, y: 10, w: 50, h: 50 }], banner: { x: 0, y: 0, w: 1920, h: 1080 } });
    expect(t.presents).toEqual(['interactive']);
    t.core.onBlurDone({ seq: view.seq, zones: [{ x: 10, y: 10, w: 100, h: 100 }, { x: 0, y: 0, w: 5, h: 50 }, 'x'] });
    await expect(p).resolves.toEqual([{ x: -1910, y: 10, w: 100, h: 100 }]);
  });

  test('editBlur ignores an answer that is not a list', async () => {
    const t = setup();
    const p = t.core.editBlur([]);
    let settled = false;
    void p.then(() => { settled = true; });
    t.core.onBlurDone({ seq: t.last().seq, zones: 'nope' });
    await flush();
    expect(settled).toBe(false);
  });

  test('hide() ends any interactive mode without hanging, then hides the window', async () => {
    const t = setup();
    const zones = [{ x: 10, y: 10, w: 100, h: 100 }];
    const blur = t.core.editBlur(zones);
    t.core.hide();
    await expect(blur).resolves.toEqual(zones); // zones as they were
    expect(t.last().mode).toBe('hidden');
    expect(t.presents.at(-1)).toBe('hidden');

    const sel = t.core.selectRegion();
    t.core.hide();
    await expect(sel).resolves.toBeNull();

    const cd = t.core.countdown(null);
    t.core.hide();
    await expect(cd).resolves.toBe(false);
    expect(t.deps.escapeKey.unregister).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(t.last().mode).toBe('hidden');
  });

  test('a new mode ends the pending one with its neutral value', async () => {
    const t = setup();
    const zones = [{ x: 10, y: 10, w: 100, h: 100 }];
    const blur = t.core.editBlur(zones);
    const sel = t.core.selectRegion();
    await expect(blur).resolves.toEqual(zones);
    const blurSeq = (t.views.find((v) => v.mode === 'blur') as OverlayView).seq;
    t.core.onBlurDone({ seq: blurSeq, zones: [] }); // late answer for the old mode: ignored
    t.core.onSelected({ seq: t.last().seq, rect: null });
    await expect(sel).resolves.toBeNull();
  });

  test('showFrames: click-through frames in page coordinates, tiny zones dropped; empty list hides', () => {
    const t = setup();
    t.core.showFrames([{ x: -1920, y: 0, w: 100, h: 100 }, { x: 0, y: 0, w: 3, h: 3 }]);
    expect(t.last()).toMatchObject({ mode: 'frames', zones: [{ x: 0, y: 0, w: 100, h: 100 }] });
    expect(t.presents.at(-1)).toBe('passive');
    t.core.showFrames([]);
    expect(t.last().mode).toBe('hidden');
    expect(t.presents.at(-1)).toBe('hidden');
  });

  test('showFrames during an interactive mode is kept for when it ends', async () => {
    const t = setup();
    const sel = t.core.selectRegion();
    const seq = t.last().seq;
    t.core.showFrames([{ x: 0, y: 0, w: 100, h: 100 }]);
    expect(t.last().mode).toBe('select');
    t.core.onSelected({ seq, rect: null });
    await sel;
    expect(t.last()).toMatchObject({ mode: 'frames', zones: [{ x: 1920, y: 0, w: 100, h: 100 }] });
  });

  test('countdown: digits centred on the target, click-through, frames back before resolving true', async () => {
    const t = setup();
    t.core.showFrames([{ x: 0, y: 0, w: 100, h: 100 }]);
    const p = t.core.countdown({ x: 100, y: 100, w: 400, h: 200 });
    expect(t.last()).toMatchObject({ mode: 'countdown', digit: 3, center: { x: 2220, y: 200 }, zones: [{ x: 1920, y: 0, w: 100, h: 100 }] });
    expect(t.presents.at(-1)).toBe('passive');
    expect(t.deps.escapeKey.register).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.last()).toMatchObject({ mode: 'countdown', digit: 1 });
    let result: boolean | null = null;
    void p.then((r) => { result = r; });
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.last()).toMatchObject({ mode: 'frames' });
    expect(t.deps.escapeKey.unregister).toHaveBeenCalled();
    expect(result).toBeNull();
    await vi.advanceTimersByTimeAsync(150);
    expect(result).toBe(true);
  });

  test('countdown without target is centred on the primary display; Escape resolves false', async () => {
    const t = setup({ x: 0, y: 0 });
    t.deps.primaryDisplay.mockReturnValue({ x: 1920, y: 0, w: 1920, h: 1080 });
    const p = t.core.countdown(null);
    expect(t.last()).toMatchObject({ mode: 'countdown', digit: 3, center: { x: 2880, y: 540 } });
    await vi.advanceTimersByTimeAsync(1200);
    t.escape();
    await expect(p).resolves.toBe(false);
    expect(t.last().mode).toBe('hidden');
    expect(vi.getTimerCount()).toBe(0);
  });

  test('abort (renderer gone, window closed) settles the pending mode', async () => {
    const t = setup();
    const zones = [{ x: 10, y: 10, w: 100, h: 100 }];
    const blur = t.core.editBlur(zones);
    t.core.abort();
    await expect(blur).resolves.toEqual(zones);
    const sel = t.core.selectRegion();
    t.core.abort();
    await expect(sel).resolves.toBeNull();
  });
});
