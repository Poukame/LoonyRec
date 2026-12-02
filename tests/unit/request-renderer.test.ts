import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const ipcMain = new EventEmitter();
vi.mock('electron', () => ({ ipcMain }));

const { requestRenderer } = await import('../../src/main/windows/request');
const { IPC } = await import('../../src/shared/ipc');

function fakeWin(id = 1) {
  const send = vi.fn();
  return { win: { isDestroyed: () => false, webContents: { id, send } } as never, send };
}
const reply = (senderId: number, body: unknown): void => { ipcMain.emit(IPC.rendererReply, { sender: { id: senderId } }, body); };

describe('requestRenderer', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  test('sends the payload with a request id and resolves with the reply value', async () => {
    const { win, send } = fakeWin();
    const p = requestRenderer<number>(win, 'chan', { index: 3 }, 5000);
    expect(send).toHaveBeenCalledWith('chan', { requestId: expect.any(Number), payload: { index: 3 } });
    const { requestId } = send.mock.calls[0][1];
    reply(1, { requestId, ok: true, value: 42 });
    await expect(p).resolves.toBe(42);
  });

  test('rejects with the renderer error message', async () => {
    const { win, send } = fakeWin();
    const p = requestRenderer(win, 'chan', null, 5000);
    reply(1, { requestId: send.mock.calls[0][1].requestId, ok: false, error: 'caméra inactive' });
    await expect(p).rejects.toThrow('caméra inactive');
  });

  test('rejects after the timeout when no reply arrives', async () => {
    const { win } = fakeWin();
    const p = requestRenderer(win, 'webcam:start-segment', null, 5000);
    const check = expect(p).rejects.toThrow(/5000 ms/);
    await vi.advanceTimersByTimeAsync(5000);
    await check;
  });

  test('ignores a reply coming from another renderer', async () => {
    const { win, send } = fakeWin(1);
    const p = requestRenderer(win, 'chan', null, 1000);
    const check = expect(p).rejects.toThrow(/1000 ms/);
    reply(2, { requestId: send.mock.calls[0][1].requestId, ok: true, value: 1 });
    await vi.advanceTimersByTimeAsync(1000);
    await check;
  });

  test('a late reply after the timeout is ignored', async () => {
    const { win, send } = fakeWin();
    const p = requestRenderer(win, 'chan', null, 100);
    const check = expect(p).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(100);
    await check;
    expect(() => reply(1, { requestId: send.mock.calls[0][1].requestId, ok: true, value: 1 })).not.toThrow();
  });

  test('rejects at once when the window is destroyed', async () => {
    const win = { isDestroyed: () => true, webContents: { id: 1, send: vi.fn() } } as never;
    await expect(requestRenderer(win, 'chan', null, 1000)).rejects.toThrow();
  });
});
