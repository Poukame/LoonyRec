import { EventEmitter } from 'node:events';
import { expect, test, vi } from 'vitest';

const fakeProc = Object.assign(new EventEmitter(), {
  pid: 1234,
  stdin: Object.assign(new EventEmitter(), { write: vi.fn() }),
  stderr: new EventEmitter(),
  kill: vi.fn(),
});
vi.mock('node:child_process', () => ({ spawn: () => fakeProc }));

test("'error' non fatal (process démarré) : pas de sortie tant que 'close' n'arrive pas", async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { startCapture } = await import('../../src/main/capture/process');
  const h = startCapture([]);
  const cb = vi.fn();
  h.onExit(cb);
  fakeProc.emit('error', new Error('kill failed'));
  let resolved = false;
  const p = h.stop().then(() => (resolved = true));
  await new Promise((r) => setTimeout(r, 50));
  expect(resolved).toBe(false);
  expect(cb).not.toHaveBeenCalled();
  fakeProc.emit('close', 0);
  await p;
  expect(cb).toHaveBeenCalledWith(0);
});
