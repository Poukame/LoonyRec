// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { chromeSessionKV, pageKey, type KV } from '../../extension/src/blur-store';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('pageKey ignores query and hash', () =>
  expect(pageKey({ origin: 'https://a.com', pathname: '/x' })).toBe('https://a.com/x'));

test('store roundtrip with fake KV', async () => {
  const m = new Map<string, string[]>();
  const kv: KV = {
    get: async (k) => m.get(k),
    set: async (k, v) => void m.set(k, v),
    remove: async (k) => void m.delete(k),
  };
  const key = pageKey({ origin: 'https://a.com', pathname: '/x' });
  await kv.set(key, ['a > b']);
  expect(await kv.get(key)).toEqual(['a > b']);
  await kv.remove(key);
  expect(await kv.get(key)).toBeUndefined();
});

test('chromeSessionKV uses chrome.storage.session', async () => {
  const store: Record<string, unknown> = {};
  vi.stubGlobal('chrome', {
    storage: {
      session: {
        get: async (k: string) => (k in store ? { [k]: store[k] } : {}),
        set: async (o: Record<string, unknown>) => void Object.assign(store, o),
        remove: async (k: string) => void delete store[k],
      },
    },
  });
  const kv = chromeSessionKV();
  await kv.set('k', ['x']);
  expect(store.k).toEqual(['x']);
  expect(await kv.get('k')).toEqual(['x']);
  await kv.remove('k');
  expect(await kv.get('k')).toBeUndefined();
});

test('chromeSessionKV falls back to memory and logs once when storage is unavailable', async () => {
  vi.stubGlobal('chrome', {
    storage: {
      session: {
        get: async () => {
          throw new Error('Access to storage is not allowed');
        },
        set: async () => {
          throw new Error('Access to storage is not allowed');
        },
        remove: async () => {
          throw new Error('nope');
        },
      },
    },
  });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const kv = chromeSessionKV();
  await expect(kv.set('k', ['x'])).resolves.toBeUndefined();
  expect(await kv.get('k')).toEqual(['x']);
  await kv.remove('k');
  expect(await kv.get('k')).toBeUndefined();
  expect(warn).toHaveBeenCalledTimes(1);
});

test('chromeSessionKV works in memory when chrome.storage.session is missing', async () => {
  vi.stubGlobal('chrome', {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const kv = chromeSessionKV();
  await kv.set('k', ['y']);
  expect(await kv.get('k')).toEqual(['y']);
});
