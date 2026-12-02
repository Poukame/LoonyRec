export interface FrameSource {
  requestVideoFrameCallback(cb: () => void): number;
  cancelVideoFrameCallback(handle: number): void;
}

export interface FrameLoop { start(): void; stop(): void }

/**
 * Boucle `requestVideoFrameCallback` robuste : une exception dans `step` est signalée sans arrêter
 * la boucle, et un seul tour est actif à la fois (stop annule le rappel en attente, et un rappel
 * d'un démarrage précédent se termine sans se réinscrire).
 */
export function createFrameLoop(src: FrameSource, step: () => void, onError: (e: unknown) => void): FrameLoop {
  let handle: number | null = null;
  let generation = 0;

  const stop = (): void => {
    generation++;
    if (handle !== null) src.cancelVideoFrameCallback(handle);
    handle = null;
  };

  return {
    start() {
      stop();
      const gen = generation;
      const tick = (): void => {
        if (gen !== generation) return; // rappel obsolète
        handle = null;
        try {
          step();
        } catch (e) {
          onError(e);
        } finally {
          if (gen === generation) handle = src.requestVideoFrameCallback(tick);
        }
      };
      handle = src.requestVideoFrameCallback(tick);
    },
    stop,
  };
}
