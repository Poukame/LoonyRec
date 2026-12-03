import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { detectEncoder } from '../../src/main/system/encoder';
import { probeMedia } from '../../src/main/system/ffprobe';

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'LoonyRec-probe-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('probe', () => {
  test('probeMedia reads duration and streams', async () => {
    const f = join(dir, 'x.mkv');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30',
      '-f', 'lavfi', '-i', 'sine', '-t', '1', f]);
    const info = await probeMedia(f);
    expect(info.durationSec).toBeCloseTo(1, 1);
    expect(info.hasVideo).toBe(true);
    expect(info.hasAudio).toBe(true);
    expect(info.width).toBe(320);
    expect(info.height).toBe(240);
    expect(info.startSec).toBeLessThan(1e9);
  });
  test('probeMedia rejects unreadable file', async () => {
    const f = join(dir, 'x.txt');
    writeFileSync(f, 'not media');
    await expect(probeMedia(f)).rejects.toThrow();
  });
  test('detectEncoder returns a known encoder', async () => {
    expect(['h264_vaapi', 'libx264']).toContain(await detectEncoder());
  });
});
