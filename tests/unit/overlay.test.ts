import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { OverlayView } from '../../src/shared/ipc';

vi.mock('electron', () => ({ BrowserWindow: class {}, globalShortcut: {}, screen: {} }));

const { createCountdown, createOverlayCore } = await import('../../src/main/windows/overlay');

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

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

function setup(bounds = { x: -1920, y: 0, w: 3840, h: 1080 }) {
  const views: OverlayView[] = [];
  const presents: string[] = [];
  let onEscape: (() => void) | null = null;
  const deps = {
    bounds,
    reload: vi.fn(async () => true),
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
    const t = setup({ x: 0, y: 0, w: 3840, h: 1080 });
    t.deps.primaryDisplay.mockReturnValue({ x: 1920, y: 0, w: 1920, h: 1080 });
    const p = t.core.countdown(null);
    expect(t.last()).toMatchObject({ mode: 'countdown', digit: 3, center: { x: 2880, y: 540 } });
    await vi.advanceTimersByTimeAsync(1200);
    t.escape();
    await expect(p).resolves.toBe(false);
    expect(t.last().mode).toBe('hidden');
    expect(vi.getTimerCount()).toBe(0);
  });

  test('renderer gone during an interactive mode: neutral value and the window is hidden (no input grab)', async () => {
    const t = setup();
    const zones = [{ x: 10, y: 10, w: 100, h: 100 }];
    const blur = t.core.editBlur(zones);
    t.core.rendererGone();
    await expect(blur).resolves.toEqual(zones);
    expect(t.last().mode).toBe('hidden');
    expect(t.presents.at(-1)).toBe('hidden');
  });

  test('after the renderer is gone, the next mode reloads the page and waits for it before showing', async () => {
    const t = setup();
    t.core.rendererGone();
    const reload = deferred<boolean>();
    t.deps.reload.mockReturnValueOnce(reload.promise);
    const sel = t.core.selectRegion();
    expect(t.deps.reload).toHaveBeenCalledTimes(1);
    expect(t.last().mode).toBe('hidden');           // nothing sent to the dead page
    expect(t.presents.at(-1)).toBe('hidden');
    reload.resolve(true);
    await flush();
    const view = t.last();
    expect(view.mode).toBe('select');
    expect(t.presents.at(-1)).toBe('interactive');
    t.core.onSelected({ seq: view.seq, rect: null });
    await expect(sel).resolves.toBeNull();
    t.core.selectRegion();
    expect(t.deps.reload).toHaveBeenCalledTimes(1); // the page is back: no new reload
  });

  test('a failed reload resolves each mode neutrally without showing the window', async () => {
    const t = setup();
    t.core.rendererGone();
    t.deps.reload.mockResolvedValue(false);
    const zones = [{ x: 10, y: 10, w: 100, h: 100 }];
    await expect(t.core.selectRegion()).resolves.toBeNull();
    await expect(t.core.editBlur(zones)).resolves.toEqual(zones);
    await expect(t.core.countdown(null)).resolves.toBe(false);
    expect(t.presents).not.toContain('interactive');
    expect(t.presents).not.toContain('passive');
    expect(t.deps.escapeKey.register).not.toHaveBeenCalled();
  });

  test('hide() while waiting for the reload resolves neutrally', async () => {
    const t = setup();
    t.core.rendererGone();
    const reload = deferred<boolean>();
    t.deps.reload.mockReturnValueOnce(reload.promise);
    const cd = t.core.countdown(null);
    t.core.hide();
    await expect(cd).resolves.toBe(false);
    reload.resolve(true);
    await flush();
    expect(t.presents.at(-1)).toBe('hidden');
    expect(t.deps.escapeKey.register).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  test('showFrames while the renderer is gone waits for the reload', async () => {
    const t = setup();
    t.core.rendererGone();
    const reload = deferred<boolean>();
    t.deps.reload.mockReturnValueOnce(reload.promise);
    t.core.showFrames([{ x: 0, y: 0, w: 100, h: 100 }]);
    expect(t.presents).not.toContain('passive');
    reload.resolve(true);
    await flush();
    expect(t.last()).toMatchObject({ mode: 'frames', zones: [{ x: 1920, y: 0, w: 100, h: 100 }] });
    expect(t.presents.at(-1)).toBe('passive');
  });

  test('dispose (window closed): pending and later calls resolve neutrally', async () => {
    const t = setup();
    const sel = t.core.selectRegion();
    t.core.dispose();
    await expect(sel).resolves.toBeNull();
    const sent = t.views.length;
    const zones = [{ x: 10, y: 10, w: 100, h: 100 }];
    await expect(t.core.selectRegion()).resolves.toBeNull();
    await expect(t.core.editBlur(zones)).resolves.toEqual(zones);
    await expect(t.core.countdown(null)).resolves.toBe(false);
    t.core.showFrames(zones);
    t.core.hide();
    expect(t.views.length).toBe(sent);
    expect(t.deps.reload).not.toHaveBeenCalled();
  });

  test('isInteractive: true only while a zone selection or a Blur edit is open', async () => {
    const t = setup();
    expect(t.core.isInteractive()).toBe(false);
    const sel = t.core.selectRegion();
    expect(t.core.isInteractive()).toBe(true);
    t.core.onSelected({ seq: t.last().seq, rect: null });
    await sel;
    expect(t.core.isInteractive()).toBe(false);
    const blur = t.core.editBlur([]);
    expect(t.core.isInteractive()).toBe(true);
    t.core.hide();
    await blur;
    expect(t.core.isInteractive()).toBe(false);
    const cd = t.core.countdown(null);
    expect(t.core.isInteractive()).toBe(false); // the countdown is not an input grab
    t.core.hide();
    await cd;
  });

  test('cancelActive (close attempt, stop during the countdown): neutral value, frames stay shown', async () => {
    const t = setup();
    const frames = [{ x: 10, y: 10, w: 100, h: 100 }];
    t.core.showFrames(frames);
    const blur = t.core.editBlur(frames);
    t.core.cancelActive();
    await expect(blur).resolves.toEqual(frames);
    expect(t.last().mode).toBe('frames');
    expect(t.presents.at(-1)).toBe('passive');

    const cd = t.core.countdown(null);
    await vi.advanceTimersByTimeAsync(1200);
    t.core.cancelActive();
    await expect(cd).resolves.toBe(false);
    expect(t.deps.escapeKey.unregister).toHaveBeenCalled(); // Escape grab released
    expect(t.last().mode).toBe('frames');
    const sent = t.views.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(t.views.length).toBe(sent); // no more digits
    expect(vi.getTimerCount()).toBe(0);
  });

  test('cancelActive with nothing active changes nothing', () => {
    const t = setup();
    t.core.showFrames([{ x: 10, y: 10, w: 100, h: 100 }]);
    const sent = t.views.length;
    t.core.cancelActive();
    expect(t.views.length).toBe(sent);
  });

  test('hide() during the 150 ms after the last digit resolves the countdown with false', async () => {
    const t = setup();
    const cd = t.core.countdown(null);
    await vi.advanceTimersByTimeAsync(3050);
    expect(t.last().mode).toBe('hidden'); // digit already gone
    t.core.hide();
    await expect(cd).resolves.toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('rendererGone during the 150 ms after the last digit resolves the countdown with false', async () => {
    const t = setup();
    const cd = t.core.countdown(null);
    await vi.advanceTimersByTimeAsync(3050);
    t.core.rendererGone();
    await expect(cd).resolves.toBe(false);
  });

  test('frames set during the countdown settle are shown once it resolves', async () => {
    const t = setup();
    const cd = t.core.countdown(null);
    await vi.advanceTimersByTimeAsync(3050);
    t.core.showFrames([{ x: 0, y: 0, w: 100, h: 100 }]);
    await vi.advanceTimersByTimeAsync(100);
    await expect(cd).resolves.toBe(true);
    expect(t.last()).toMatchObject({ mode: 'frames', zones: [{ x: 1920, y: 0, w: 100, h: 100 }] });
  });

  test('a selected region is clamped to the overlay; one left smaller than 8×8 is ignored', async () => {
    const t = setup({ x: 0, y: 0, w: 1920, h: 1080 });
    const p = t.core.selectRegion();
    const seq = t.last().seq;
    let settled = false;
    void p.then(() => { settled = true; });
    t.core.onSelected({ seq, rect: { x: 1915, y: 100, w: 300, h: 300 } }); // 5 px left inside
    await flush();
    expect(settled).toBe(false);
    t.core.onSelected({ seq, rect: { x: -50, y: 1000, w: 300, h: 300 } });
    await expect(p).resolves.toEqual({ x: 0, y: 1000, w: 250, h: 80 });
  });

  test('blur zones are clamped to the overlay; those left smaller than 8×8 are dropped', async () => {
    const t = setup({ x: 0, y: 0, w: 1920, h: 1080 });
    const p = t.core.editBlur([]);
    t.core.onBlurDone({ seq: t.last().seq, zones: [
      { x: 1800, y: -20, w: 300, h: 100 },   // clamped
      { x: 1916, y: 500, w: 100, h: 100 },   // 4 px wide once clamped: dropped
      { x: 3000, y: 0, w: 100, h: 100 },     // entirely outside: dropped
    ] });
    await expect(p).resolves.toEqual([{ x: 1800, y: 0, w: 120, h: 80 }]);
  });
});
