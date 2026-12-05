import { spawn } from 'node:child_process';
import { t } from '../../shared/i18n';

const STDERR_KEEP = 4096;
const STDERR_LINES = 10;

/** Lancement : `bin` + `prefix` précèdent les arguments ffmpeg (ex. setpriv --pdeathsig) ; `signal` tue ffmpeg. */
export interface AssemblyLaunch { bin?: string; prefix?: string[]; signal?: AbortSignal }

/**
 * Lance ffmpeg (args de buildAssemblyArgs, avec `-progress pipe:1`) et remonte la progression
 * (0..1) d'après `out_time_us=` / `out_time_ms=` (tous deux en microsecondes).
 * Un `signal` déclenché tue ffmpeg (SIGKILL) et rejette « assemblage interrompu ».
 */
export function runAssembly(
  args: string[], totalSec: number, onProgress: (ratio: number) => void, launch: AssemblyLaunch = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(launch.bin ?? 'ffmpeg', [...(launch.prefix ?? []), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'], signal: launch.signal, killSignal: 'SIGKILL',
    });
    let stderr = '';
    let pending = '';
    let settled = false;

    const report = (ratio: number): void => {
      try {
        onProgress(ratio);
      } catch (e) {
        console.error('[assembly] onProgress a levé une exception :', e);
      }
    };

    proc.stdout.on('data', (d: Buffer) => {
      pending += d.toString();
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        const m = /^out_time_(?:us|ms)=(\d+)\s*$/.exec(line);
        if (!m || totalSec <= 0) continue;
        report(Math.min(1, Number(m[1]) / 1e6 / totalSec));
      }
    });
    proc.stderr.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-STDERR_KEEP);
    });
    proc.on('error', (e) => {
      if (settled) return;
      settled = true;
      reject(new Error(e.name === 'AbortError' ? t('error.assemblyAborted') : t('error.ffmpegStart', { detail: e.message })));
    });
    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      if (code === 0) {
        report(1);
        resolve();
      } else {
        const tail = stderr.trim().split('\n').slice(-STDERR_LINES).join('\n');
        reject(new Error(t('error.ffmpegFailed', { code: String(code), detail: tail })));
      }
    });
  });
}
