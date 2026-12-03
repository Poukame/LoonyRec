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
  const kv = chromeSessionKV({ retryDelayMs: 0 });
  await expect(kv.set('k', ['x'])).resolves.toBeUndefined();
  expect(await kv.get('k')).toEqual(['x']);
  await kv.remove('k');
  expect(await kv.get('k')).toBeUndefined();
  expect(warn).toHaveBeenCalledTimes(1);
});

test('chromeSessionKV works in memory when chrome.storage.session is missing', async () => {
  vi.stubGlobal('chrome', {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const kv = chromeSessionKV({ retryDelayMs: 0 });
  await kv.set('k', ['y']);
  expect(await kv.get('k')).toEqual(['y']);
});

test('fallback is not sticky: memory writes are synced once storage works', async () => {
  const store: Record<string, unknown> = {};
  let ok = false;
  vi.stubGlobal('chrome', {
    storage: {
      session: {
        get: async (k: string) => {
          if (!ok) throw new Error('denied');
          return k in store ? { [k]: store[k] } : {};
        },
        set: async (o: Record<string, unknown>) => {
          if (!ok) throw new Error('denied');
          Object.assign(store, o);
        },
        remove: async (k: string) => {
          if (!ok) throw new Error('denied');
          delete store[k];
        },
      },
    },
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const kv = chromeSessionKV({ retryDelayMs: 0 });
  await kv.set('a', ['1']);
  expect(store.a).toBeUndefined();
  ok = true;
  await kv.set('b', ['2']);
  expect(store).toEqual({ a: ['1'], b: ['2'] });
  expect(await kv.get('a')).toEqual(['1']);
});

test('get retries once after a short delay (worker cold start)', async () => {
  let calls = 0;
  vi.stubGlobal('chrome', {
    storage: {
      session: {
        get: async (k: string) => {
          if (++calls === 1) throw new Error('not ready');
          return { [k]: ['saved'] };
        },
      },
    },
  });
  expect(await chromeSessionKV({ retryDelayMs: 5 }).get('k')).toEqual(['saved']);
});
