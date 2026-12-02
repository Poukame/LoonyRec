import { describe, expect, test, vi } from 'vitest';
import { createFrameLoop } from '../../src/renderer/bubble/frame-loop';

/** Faux `requestVideoFrameCallback` : les callbacks en attente sont appelés par `fire()`. */
function fakeVideo() {
  let next = 1;
  const pending = new Map<number, () => void>();
  return {
    requestVideoFrameCallback: vi.fn((cb: () => void) => { const h = next++; pending.set(h, cb); return h; }),
    cancelVideoFrameCallback: vi.fn((h: number) => { pending.delete(h); }),
    pendingCount: () => pending.size,
    fire() { const cbs = [...pending.values()]; pending.clear(); cbs.forEach((cb) => cb()); },
  };
}

describe('createFrameLoop', () => {
  test('runs the step on every frame', () => {
    const v = fakeVideo();
    const step = vi.fn();
    const loop = createFrameLoop(v, step, () => {});
    loop.start();
    v.fire(); v.fire(); v.fire();
    expect(step).toHaveBeenCalledTimes(3);
    expect(v.pendingCount()).toBe(1);
  });

  test('an exception in the step is reported and the loop keeps going', () => {
    const v = fakeVideo();
    const onError = vi.fn();
    const step = vi.fn().mockImplementationOnce(() => { throw new Error('GPU perdu'); });
    const loop = createFrameLoop(v, step, onError);
    loop.start();
    v.fire();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'GPU perdu' }));
    v.fire();
    expect(step).toHaveBeenCalledTimes(2);
    expect(v.pendingCount()).toBe(1);
  });

  test('stop cancels the pending callback', () => {
    const v = fakeVideo();
    const loop = createFrameLoop(v, vi.fn(), () => {});
    loop.start();
    loop.stop();
    expect(v.cancelVideoFrameCallback).toHaveBeenCalledTimes(1);
    expect(v.pendingCount()).toBe(0);
  });

  test('stop → start (camera off/on) never leaves two loops running', () => {
    const v = fakeVideo();
    const step = vi.fn();
    const loop = createFrameLoop(v, step, () => {});
    loop.start();
    loop.stop();
    loop.start();
    loop.start(); // restart without stop (reopen after loss)
    expect(v.pendingCount()).toBe(1);
    v.fire();
    expect(step).toHaveBeenCalledTimes(1);
    expect(v.pendingCount()).toBe(1);
  });

  test('a stale callback from an earlier start exits without re-registering', () => {
    const v = fakeVideo();
    // cancel that does nothing: the old callback still fires
    v.cancelVideoFrameCallback.mockImplementation(() => {});
    const step = vi.fn();
    const loop = createFrameLoop(v, step, () => {});
    loop.start();
    loop.start();
    expect(v.pendingCount()).toBe(2);
    v.fire();
    expect(step).toHaveBeenCalledTimes(1);
    expect(v.pendingCount()).toBe(1);
  });
});
