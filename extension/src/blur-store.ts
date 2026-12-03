export interface KV {
  get(key: string): Promise<string[] | undefined>;
  set(key: string, v: string[]): Promise<void>;
  remove(key: string): Promise<void>;
}

export function pageKey(loc: { origin: string; pathname: string }): string {
  return `${loc.origin}${loc.pathname}`;
}

// Stockage de session (effacé à la fermeture du navigateur). Si chrome.storage.session
// est absent ou inaccessible au content script, on retombe sur la mémoire de la page
// (sans planter) et on le signale une seule fois.
export function chromeSessionKV(): KV {
  const memory = new Map<string, string[]>();
  let warned = false;
  const fallback = (err: unknown): void => {
    if (warned) return;
    warned = true;
    console.warn('my-loom Blur : stockage de session indisponible, mémoire seule.', err);
  };
  const session = (): chrome.storage.StorageArea | undefined => {
    try {
      return typeof chrome !== 'undefined' ? chrome.storage?.session : undefined;
    } catch {
      return undefined;
    }
  };
  // Une fois le stockage en échec, on reste en mémoire pour rester cohérent.
  let useMemory = false;
  const run = async <T>(op: (s: chrome.storage.StorageArea) => Promise<T>, mem: () => T): Promise<T> => {
    const s = session();
    if (!s || useMemory) {
      if (!s && !useMemory) {
        useMemory = true;
        fallback('chrome.storage.session absent');
      }
      return mem();
    }
    try {
      return await op(s);
    } catch (err) {
      useMemory = true;
      fallback(err);
      return mem();
    }
  };
  return {
    get: (key) =>
      run(
        async (s) => {
          const r = await s.get(key);
          const v = r[key];
          return Array.isArray(v) ? (v as string[]) : undefined;
        },
        () => memory.get(key),
      ),
    set: (key, v) =>
      run(
        async (s) => {
          await s.set({ [key]: v });
        },
        () => void memory.set(key, v),
      ),
    remove: (key) =>
      run(
        async (s) => {
          await s.remove(key);
        },
        () => void memory.delete(key),
      ),
  };
}
