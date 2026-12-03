export interface KV {
  get(key: string): Promise<string[] | undefined>;
  set(key: string, v: string[]): Promise<void>;
  remove(key: string): Promise<void>;
}

export function pageKey(loc: { origin: string; pathname: string }): string {
  return `${loc.origin}${loc.pathname}`;
}

export interface SessionKVOptions {
  /** Délai avant la seconde tentative d'une lecture (le worker pose setAccessLevel au démarrage). */
  retryDelayMs?: number;
}

// Stockage de session (effacé à la fermeture du navigateur). Si chrome.storage.session
// est absent ou inaccessible, les écritures restent en mémoire (sans planter, une seule
// alerte) puis sont recopiées dans le stockage dès qu'il répond : le repli n'est jamais définitif.
export function chromeSessionKV(opts: SessionKVOptions = {}): KV {
  const retryDelay = opts.retryDelayMs ?? 400;
  // Écritures pas encore stockées ; undefined = suppression en attente.
  const pending = new Map<string, string[] | undefined>();
  let warned = false;
  const warn = (err: unknown): void => {
    if (warned) return;
    warned = true;
    console.warn('LoonyRec Blur : stockage de session indisponible, mémoire en attendant.', err);
  };
  const area = (): chrome.storage.StorageArea => {
    const s = typeof chrome !== 'undefined' ? chrome.storage?.session : undefined;
    if (!s) throw new Error('chrome.storage.session absent');
    return s;
  };
  const flush = async (s: chrome.storage.StorageArea): Promise<void> => {
    for (const [k, v] of [...pending]) {
      if (v === undefined) await s.remove(k);
      else await s.set({ [k]: v });
      if (pending.get(k) === v) pending.delete(k);
    }
  };
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

  const read = async (key: string): Promise<string[] | undefined> => {
    const s = area();
    await flush(s);
    const v = (await s.get(key))[key];
    return Array.isArray(v) ? (v as string[]) : undefined;
  };
  const write = async (key: string, v: string[] | undefined): Promise<void> => {
    pending.set(key, v);
    const s = area();
    await flush(s);
  };

  return {
    async get(key) {
      try {
        return await read(key);
      } catch (err) {
        if (retryDelay > 0) {
          await sleep(retryDelay);
          try {
            return await read(key);
          } catch (err2) {
            warn(err2);
          }
        } else {
          warn(err);
        }
      }
      return pending.get(key);
    },
    async set(key, v) {
      try {
        await write(key, v);
      } catch (err) {
        warn(err);
      }
    },
    async remove(key) {
      try {
        await write(key, undefined);
      } catch (err) {
        warn(err);
      }
    },
  };
}
