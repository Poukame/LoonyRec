const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Charge avec plusieurs tentatives espacées ; rejette avec la dernière erreur. */
export async function loadWithRetry<T>(
  load: () => Promise<T>,
  opts: { attempts: number; delayMs: number },
  onError: (e: unknown, attempt: number, willRetry: boolean) => void,
  wait: (ms: number) => Promise<void> = sleep
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await load();
    } catch (e) {
      const willRetry = attempt < opts.attempts;
      onError(e, attempt, willRetry);
      if (!willRetry) throw e;
      await wait(opts.delayMs);
    }
  }
}
