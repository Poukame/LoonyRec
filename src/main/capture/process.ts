import { spawn } from 'node:child_process';

export interface CaptureHandle {
  readonly spawnEpochMs: number;
  stop(): Promise<void>;
  onExit(cb: (code: number | null) => void): void;
}

const STDERR_KEEP = 4096;
const SIGINT_AFTER_MS = 5000;
const SIGKILL_AFTER_MS = 2000;

function safeCall(cb: (code: number | null) => void, code: number | null): void {
  try {
    cb(code);
  } catch (e) {
    console.error('[capture] onExit a levé une exception :', e);
  }
}

export interface CaptureOptions {
  /**
   * Lanceur intermédiaire (voir system/pdeathsig) : le processus est mis dans son propre groupe et
   * les signaux de secours (SIGINT, SIGKILL) visent tout le groupe, donc ffmpeg lui-même.
   */
  processGroup?: boolean;
}

/** Lance ffmpeg ; stop() = 'q' sur stdin (arrêt propre), puis SIGINT, puis SIGKILL. */
export function startCapture(args: string[], bin = 'ffmpeg', opts: CaptureOptions = {}): CaptureHandle {
  const spawnEpochMs = Date.now();
  const group = opts.processGroup === true;
  const proc = spawn(bin, args, { stdio: ['pipe', 'ignore', 'pipe'], detached: group });
  const signal = (sig: NodeJS.Signals): void => {
    if (group && proc.pid !== undefined) {
      try {
        process.kill(-proc.pid, sig);
      } catch {
        proc.kill(sig); // groupe déjà vide
      }
    } else {
      proc.kill(sig);
    }
  };
  let stderr = '';
  let exited = false;
  let exitCode: number | null = null;
  const listeners: ((code: number | null) => void)[] = [];
  let resolveExit!: () => void;
  const exitPromise = new Promise<void>((r) => (resolveExit = r));

  const finish = (code: number | null): void => {
    if (exited) return;
    exited = true;
    exitCode = code;
    if (code !== 0 && stderr) console.error(`[capture] ffmpeg terminé (code ${code}) : ${stderr.trim()}`);
    resolveExit();
    for (const cb of listeners) safeCall(cb, code);
  };

  proc.stderr?.on('data', (d: Buffer) => {
    stderr = (stderr + d.toString()).slice(-STDERR_KEEP);
  });
  proc.stdin?.on('error', () => {});
  proc.on('error', (e) => {
    stderr = (stderr + String(e)).slice(-STDERR_KEEP);
    // Terminal seulement si le process n'a jamais démarré ; sinon (ex. kill() raté) on attend 'close'.
    if (proc.pid === undefined) finish(null);
    else console.error(`[capture] erreur non fatale : ${String(e)}`);
  });
  proc.on('close', (code) => finish(code));

  let stopping: Promise<void> | null = null;
  return {
    spawnEpochMs,
    stop() {
      if (stopping) return stopping;
      stopping = (async () => {
        if (exited) return;
        proc.stdin?.write('q\n');
        const t1 = setTimeout(() => {
          if (!exited) signal('SIGINT');
        }, SIGINT_AFTER_MS);
        const t2 = setTimeout(() => {
          if (!exited) signal('SIGKILL');
        }, SIGINT_AFTER_MS + SIGKILL_AFTER_MS);
        await exitPromise;
        clearTimeout(t1);
        clearTimeout(t2);
      })();
      return stopping;
    },
    onExit(cb) {
      if (exited) safeCall(cb, exitCode);
      else listeners.push(cb);
    },
  };
}
