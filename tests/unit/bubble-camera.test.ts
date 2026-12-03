import { describe, expect, test, vi } from 'vitest';
import { createCamera, type CameraDeps } from '../../src/renderer/bubble/camera';

class FakeTrack {
  readyState: 'live' | 'ended' = 'live';
  onended: (() => void) | null = null;
  constructor(readonly deviceId: string) {}
  getSettings() { return { deviceId: this.deviceId }; }
  stop() { this.readyState = 'ended'; }
  /** Caméra débranchée : la piste se termine d'elle-même. */
  unplug() { this.readyState = 'ended'; this.onended?.(); }
}
const fakeStream = (id: string) => {
  const t = new FakeTrack(id);
  return { track: t, stream: { getVideoTracks: () => [t], getTracks: () => [t] } };
};
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

function setup() {
  const opened: FakeTrack[] = [];
  const deps = {
    open: vi.fn(async (id: string) => { const f = fakeStream(id); opened.push(f.track); return f.stream; }),
    attach: vi.fn(async () => undefined),
    detach: vi.fn(),
    ready: vi.fn(),
    lost: vi.fn(),
  } satisfies CameraDeps;
  return { cam: createCamera(deps), deps, opened };
}

describe('bubble camera', () => {
  test('opens the camera, then reports it ready and live', async () => {
    const { cam, deps } = setup();
    cam.set('cam1');
    await flush();
    expect(deps.open).toHaveBeenCalledWith('cam1');
    expect(deps.attach).toHaveBeenCalledTimes(1);
    expect(deps.ready).toHaveBeenCalledWith('cam1');
    expect(cam.isLive()).toBe(true);
  });

  test('the same camera again is not reopened while its track is live', async () => {
    const { cam, deps } = setup();
    cam.set('cam1');
    await flush();
    cam.set('cam1');
    await flush();
    expect(deps.open).toHaveBeenCalledTimes(1);
  });

  test('track ended (unplugged): camera released and loss reported; no frozen stream kept', async () => {
    const { cam, deps, opened } = setup();
    cam.set('cam1');
    await flush();
    opened[0].unplug();
    expect(deps.lost).toHaveBeenCalledTimes(1);
    expect(deps.detach).toHaveBeenCalled(); // frame loop stopped, video detached
    expect(cam.isLive()).toBe(false);
  });

  test('after a loss, choosing the same camera reopens it', async () => {
    const { cam, deps, opened } = setup();
    cam.set('cam1');
    await flush();
    opened[0].unplug();
    cam.set('cam1');
    await flush();
    expect(deps.open).toHaveBeenCalledTimes(2);
    expect(deps.ready).toHaveBeenCalledTimes(2);
    expect(cam.isLive()).toBe(true);
  });

  test('a track found ended without its event also triggers a reopen', async () => {
    const { cam, deps, opened } = setup();
    cam.set('cam1');
    await flush();
    opened[0].readyState = 'ended';
    expect(cam.isLive()).toBe(false);
    cam.set('cam1');
    await flush();
    expect(deps.open).toHaveBeenCalledTimes(2);
  });

  test('getUserMedia failure: loss reported, not live', async () => {
    const { cam, deps } = setup();
    deps.open.mockRejectedValueOnce(new Error('NotFoundError'));
    cam.set('cam1');
    await flush();
    expect(deps.lost).toHaveBeenCalledTimes(1);
    expect(deps.ready).not.toHaveBeenCalled();
    expect(cam.isLive()).toBe(false);
  });

  test('null releases the camera without reporting a loss', async () => {
    const { cam, deps, opened } = setup();
    cam.set('cam1');
    await flush();
    cam.set(null);
    expect(opened[0].readyState).toBe('ended');
    expect(deps.lost).not.toHaveBeenCalled();
    expect(cam.isLive()).toBe(false);
  });

  test('a camera change while opening drops the stale stream', async () => {
    const { cam, deps, opened } = setup();
    cam.set('cam1');
    cam.set('cam2');
    await flush();
    expect(deps.ready.mock.calls).toEqual([['cam2']]);
    expect(opened.find((t) => t.deviceId === 'cam1')?.readyState).toBe('ended');
  });
});
