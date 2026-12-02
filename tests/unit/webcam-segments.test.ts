import { describe, expect, test, vi } from 'vitest';

vi.mock('electron', () => ({ ipcMain: { on: vi.fn() }, BrowserWindow: class {}, screen: {} }));

const { createWebcamSegments } = await import('../../src/main/windows/bubble');
const { IPC } = await import('../../src/shared/ipc');

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const buf = (...bytes: number[]): ArrayBuffer => new Uint8Array(bytes).buffer;
const flush = async (): Promise<void> => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

function setup() {
  const writes: { path: string; bytes: number[] }[] = [];
  const append = vi.fn(async (path: string, data: Uint8Array) => { writes.push({ path, bytes: [...data] }); });
  const create = vi.fn(async (_path: string) => {});
  const remove = vi.fn(async (_path: string) => {});
  const request = vi.fn();
  const seg = createWebcamSegments({ request, append, create, remove, log: () => {} });
  return { seg, request, append, create, remove, writes };
}

describe('webcam segments (main side)', () => {
  test('startSegment asks the renderer with a 5000 ms timeout and returns its epoch', async () => {
    const t = setup();
    t.request.mockResolvedValueOnce(1234);
    await expect(t.seg.webcam.startSegment(2, '/s/webcam_2.webm')).resolves.toBe(1234);
    expect(t.request).toHaveBeenCalledWith(IPC.webcamStartSegment, { index: 2 }, 5000);
    expect(t.create).toHaveBeenCalledWith('/s/webcam_2.webm');
  });

  test('chunks are appended one after the other, in arrival order', async () => {
    const t = setup();
    t.request.mockResolvedValueOnce(1);
    await t.seg.webcam.startSegment(0, '/s/w0.webm');
    const first = deferred();
    t.append.mockImplementationOnce(async (path, data) => { await first.promise; t.writes.push({ path, bytes: [...data] }); });
    t.seg.onChunk(0, buf(1));
    t.seg.onChunk(0, buf(2));
    await flush();
    expect(t.append).toHaveBeenCalledTimes(1); // the 2nd write waits for the 1st
    first.resolve();
    await flush();
    expect(t.writes).toEqual([{ path: '/s/w0.webm', bytes: [1] }, { path: '/s/w0.webm', bytes: [2] }]);
  });

  test('stopSegment resolves only after the renderer reply and every pending write', async () => {
    const t = setup();
    t.request.mockResolvedValueOnce(1);
    await t.seg.webcam.startSegment(0, '/s/w0.webm');
    const write = deferred();
    t.append.mockImplementationOnce(async () => { await write.promise; });
    const reply = deferred<undefined>();
    t.request.mockReturnValueOnce(reply.promise);
    t.seg.onChunk(0, buf(9));
    let done = false;
    const stopping = t.seg.webcam.stopSegment().then(() => { done = true; });
    expect(t.request).toHaveBeenLastCalledWith(IPC.webcamStopSegment, { index: 0 }, 5000);
    reply.resolve(undefined);
    await flush();
    expect(done).toBe(false);
    write.resolve();
    await stopping;
    expect(done).toBe(true);
  });

  test('stopSegment resolves (file closed) when the renderer does not answer; later chunks are dropped', async () => {
    const t = setup();
    t.request.mockResolvedValueOnce(1);
    await t.seg.webcam.startSegment(0, '/s/w0.webm');
    t.request.mockRejectedValueOnce(new Error('webcam:stop-segment : pas de réponse après 5000 ms'));
    await expect(t.seg.webcam.stopSegment()).resolves.toBeUndefined();
    t.seg.onChunk(0, buf(5));
    await flush();
    expect(t.append).not.toHaveBeenCalled();
  });

  test('startSegment rejects when the renderer fails, and that segment ignores chunks', async () => {
    const t = setup();
    t.request.mockRejectedValueOnce(new Error('webcam:start-segment : pas de réponse après 5000 ms'));
    await expect(t.seg.webcam.startSegment(1, '/s/w1.webm')).rejects.toThrow(/5000 ms/);
    expect(t.remove).toHaveBeenCalledWith('/s/w1.webm');
    t.seg.onChunk(1, buf(5));
    await flush();
    expect(t.append).not.toHaveBeenCalled();
    await expect(t.seg.webcam.stopSegment()).resolves.toBeUndefined();
    expect(t.request).toHaveBeenCalledTimes(1);
  });

  test('chunks of another segment index are ignored', async () => {
    const t = setup();
    t.request.mockResolvedValueOnce(1);
    await t.seg.webcam.startSegment(3, '/s/w3.webm');
    t.seg.onChunk(2, buf(7));
    t.seg.onChunk(3, buf(8));
    await flush();
    expect(t.writes).toEqual([{ path: '/s/w3.webm', bytes: [8] }]);
  });

  test('a failing write is logged and does not block the following ones nor stop', async () => {
    const t = setup();
    t.request.mockResolvedValueOnce(1);
    await t.seg.webcam.startSegment(0, '/s/w0.webm');
    t.append.mockRejectedValueOnce(new Error('ENOSPC'));
    t.seg.onChunk(0, buf(1));
    t.seg.onChunk(0, buf(2));
    t.request.mockResolvedValueOnce(undefined);
    await t.seg.webcam.stopSegment();
    expect(t.writes).toEqual([{ path: '/s/w0.webm', bytes: [2] }]);
  });
});
