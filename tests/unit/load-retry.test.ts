import { describe, expect, test, vi } from 'vitest';
import { loadWithRetry } from '../../src/renderer/bubble/load-retry';

const noWait = vi.fn(async (_ms: number) => {});

describe('loadWithRetry', () => {
  test('returns the first successful load', async () => {
    const load = vi.fn().mockResolvedValue('ok');
    await expect(loadWithRetry(load, { attempts: 3, delayMs: 5000 }, () => {}, noWait)).resolves.toBe('ok');
    expect(load).toHaveBeenCalledTimes(1);
  });

  test('retries after the delay and reports each failure', async () => {
    const wait = vi.fn(async (_ms: number) => {});
    const onError = vi.fn();
    const load = vi.fn().mockRejectedValueOnce(new Error('a')).mockRejectedValueOnce(new Error('b')).mockResolvedValue('ok');
    await expect(loadWithRetry(load, { attempts: 3, delayMs: 5000 }, onError, wait)).resolves.toBe('ok');
    expect(load).toHaveBeenCalledTimes(3);
    expect(wait).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(5000);
    expect(onError.mock.calls.map((c) => [c[1], c[2]])).toEqual([[1, true], [2, true]]);
  });

  test('gives up after the last attempt with the last error', async () => {
    const onError = vi.fn();
    const load = vi.fn().mockRejectedValue(new Error('wasm introuvable'));
    await expect(loadWithRetry(load, { attempts: 3, delayMs: 5000 }, onError, noWait)).rejects.toThrow('wasm introuvable');
    expect(load).toHaveBeenCalledTimes(3);
    expect(onError).toHaveBeenLastCalledWith(expect.any(Error), 3, false);
  });
});
