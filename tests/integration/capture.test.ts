import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { buildCaptureArgs } from '../../src/main/capture/args';
import { startCapture } from '../../src/main/capture/process';
import { probeMedia } from '../../src/main/system/ffprobe';

const dir = mkdtempSync(join(tmpdir(), 'LoonyRec-capture-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.skipIf(!process.env.DISPLAY)('startCapture (x11grab réel)', () => {
  test('capture 2 s sans audio : vidéo, durée ok, horodatage wallclock', async () => {
    const out = join(dir, 'capture_0.mkv');
    const args = buildCaptureArgs({
      display: process.env.DISPLAY!, rect: { x: 0, y: 0, w: 320, h: 240 },
      micSource: null, systemSource: null, micGainDb: 0, encoder: 'libx264', outPath: out,
    })!;
    const h = startCapture(args);
    await new Promise((r) => setTimeout(r, 2000));
    await h.stop();
    await h.stop();
    expect(existsSync(out)).toBe(true);
    const info = await probeMedia(out);
    expect(info.hasVideo).toBe(true);
    expect(info.durationSec).toBeGreaterThan(1.5);
    expect(info.durationSec).toBeLessThan(2.5);
    expect(info.startSec).toBeGreaterThan(1e9);
  }, 20_000);
});
