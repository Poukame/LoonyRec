import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { extractWaveform } from '../../src/main/edit/waveform';

let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'LoonyRec-wave-')); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('waveform of a real video (real ffmpeg)', () => {
  test('a tone reads loud, the silence after it reads flat', async () => {
    const src = join(dir, 'a.mp4');
    // 2 s of tone, then 2 s of silence.
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=s=160x120:r=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-af', "volume='if(lt(t,2),1,0)':eval=frame", '-t', '4',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', src]);
    const w = await extractWaveform(src, 4);
    expect(w.peaksPerSec).toBe(500);
    expect(w.peaks.length).toBeGreaterThan(1900);
    expect(w.peaks.length).toBeLessThan(2100);
    const avg = (a: number, b: number): number => {
      const s = w.peaks.subarray(a * w.peaksPerSec, b * w.peaksPerSec);
      return s.reduce((x, y) => x + y, 0) / s.length;
    };
    expect(avg(0.5, 1.5)).toBeGreaterThan(150);
    expect(avg(2.5, 3.5)).toBeLessThan(10);
  }, 60_000);

  test('a file without sound is refused', async () => {
    const src = join(dir, 'mute.mp4');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=160x120:r=30',
      '-t', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', src]);
    await expect(extractWaveform(src, 1)).rejects.toThrow();
  }, 60_000);
});
