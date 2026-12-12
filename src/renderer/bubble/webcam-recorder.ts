const MIME = 'video/webm;codecs=vp8';
const BITRATE = 6_000_000;
const TIMESLICE_MS = 1000;

export interface WebcamRecorder {
  /** Démarre un segment ; résout avec Date.now() au démarrage effectif (onstart). */
  start(index: number): Promise<number>;
  /** Arrête le segment ; résout une fois le dernier morceau envoyé. */
  stop(): Promise<void>;
}

/** `source` : canvas à enregistrer, relu au démarrage de chaque segment. */
export function createWebcamRecorder(source: () => HTMLCanvasElement, sendChunk: (index: number, data: ArrayBuffer) => void): WebcamRecorder {
  let rec: MediaRecorder | null = null;
  let stream: MediaStream | null = null;
  let sending: Promise<void> = Promise.resolve();

  const stop = async (): Promise<void> => {
    const r = rec;
    if (!r) return;
    rec = null;
    if (r.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        r.addEventListener('stop', () => resolve(), { once: true });
        r.stop();
      });
    }
    await sending; // envoi séquentiel : le dernier morceau est parti
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  };

  return {
    async start(index) {
      await stop();
      stream = source().captureStream(30);
      const r = new MediaRecorder(stream, { mimeType: MIME, videoBitsPerSecond: BITRATE });
      rec = r;
      sending = Promise.resolve();
      r.addEventListener('dataavailable', (e) => {
        if (e.data.size === 0) return;
        const blob = e.data;
        // arrayBuffer() est asynchrone : on chaîne pour garder l'ordre des morceaux.
        sending = sending.then(async () => sendChunk(index, await blob.arrayBuffer())).catch((err: unknown) => {
          console.error('[bubble] envoi d\'un morceau webcam :', err);
        });
      });
      return new Promise<number>((resolve, reject) => {
        r.addEventListener('start', () => resolve(Date.now()), { once: true });
        r.addEventListener('error', (ev) => reject(new Error(`MediaRecorder : ${String((ev as ErrorEvent).error ?? ev.type)}`)), { once: true });
        r.start(TIMESLICE_MS);
      });
    },
    stop,
  };
}
