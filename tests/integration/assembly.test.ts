import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildAssemblyArgs, type AssemblyInput, type AssemblySegment } from '../../src/main/assembly/args';
import { toAssemblyInputs } from '../../src/main/assembly/inputs';
import { runAssembly } from '../../src/main/assembly/run';
import type { SessionJournal } from '../../src/main/session/store';
import { probeMedia, type MediaInfo } from '../../src/main/system/ffprobe';
import { frameAt, makeCapture, makeWebcam, psnr } from './helpers';

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'my-loom-assembly-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const T = 60_000;
const EPOCH = 1_700_000_000;

function capSeg(path: string, durationSec: number, o: Partial<AssemblySegment> = {}): AssemblySegment {
  return { capture: { path, hasVideo: true, hasAudio: true, startSec: EPOCH, durationSec }, webcam: null, zones: [], ...o };
}

function mainInput(rect: { w: number; h: number }, segments: AssemblySegment[], outName: string): AssemblyInput {
  return {
    kind: 'main', mode: 'fullscreen', captureRect: { x: 0, y: 0, ...rect }, segments,
    encoder: 'libx264', outPath: join(dir, outName),
  };
}

function ffmpeg(args: string[]): number | null {
  return spawnSync('ffmpeg', args, { stdio: 'ignore' }).status;
}

function journal(segments: SessionJournal['segments'], o: Partial<SessionJournal> = {}): SessionJournal {
  return {
    version: 1, id: 'x', createdAt: '2026-12-02T00:00:00.000Z', status: 'stopped', mode: 'fullscreen',
    captureRect: { x: 0, y: 0, w: 320, h: 240 }, encoder: 'libx264', audio: { mic: 'mic', system: null },
    hasWebcam: false, outputBase: join(dir, 'out'), segments, ...o,
  };
}

describe('assemblage (ffmpeg réel)', () => {
  test('assembles two segments with summed duration', async () => {
    makeCapture(join(dir, 'two_0.mkv'), { w: 320, h: 240, dur: 2 });
    makeCapture(join(dir, 'two_1.mkv'), { w: 320, h: 240, dur: 1 });
    const input = mainInput({ w: 320, h: 240 }, [capSeg(join(dir, 'two_0.mkv'), 2), capSeg(join(dir, 'two_1.mkv'), 1)], 'two.mp4');
    expect(ffmpeg(buildAssemblyArgs(input))).toBe(0);
    const info = await probeMedia(input.outPath);
    expect(info.durationSec).toBeGreaterThan(2.85);
    expect(info.durationSec).toBeLessThan(3.15);
    expect(info.hasAudio).toBe(true);
    expect(info.width).toBe(320);
    expect(info.height).toBe(240);
  }, T);

  test('blur zone makes region unreadable and keeps the rest', async () => {
    const src = join(dir, 'blur_src.mkv');
    makeCapture(src, { w: 640, h: 360, dur: 2 });
    const zone = { x: 100, y: 100, w: 200, h: 100 };
    const input = mainInput({ w: 640, h: 360 }, [capSeg(src, 2, { zones: [zone] })], 'blur.mp4');
    expect(ffmpeg(buildAssemblyArgs(input))).toBe(0);
    const a = join(dir, 'blur_src.png');
    const b = join(dir, 'blur_out.png');
    frameAt(src, 1, a);
    frameAt(input.outPath, 1, b);
    const inZone = psnr(a, b, zone);
    const outside = psnr(a, b, { x: 0, y: 0, w: 90, h: 90 });
    expect(inZone).toBeLessThan(20);
    expect(outside).toBeGreaterThan(30);
  }, T);

  test('scales 2560x1440 down to 1920x1080', async () => {
    const src = join(dir, 'big.mkv');
    makeCapture(src, { w: 2560, h: 1440, dur: 0.5, audio: false });
    const input = mainInput({ w: 2560, h: 1440 }, [capSeg(src, 0.5, { capture: { path: src, hasVideo: true, hasAudio: false, startSec: EPOCH, durationSec: 0.5 } })], 'big.mp4');
    expect(ffmpeg(buildAssemblyArgs(input))).toBe(0);
    const info = await probeMedia(input.outPath);
    expect([info.width, info.height]).toEqual([1920, 1080]);
    expect(info.hasAudio).toBe(false);
  }, T);

  test('webcam output aligned to capture duration', async () => {
    const cap = join(dir, 'wc_capture.mkv');
    const cam = join(dir, 'wc_webcam.webm');
    makeCapture(cap, { w: 320, h: 240, dur: 2 });
    makeWebcam(cam, { w: 320, h: 240, dur: 2 });
    const input: AssemblyInput = {
      kind: 'webcam', mode: 'fullscreen', captureRect: { x: 0, y: 0, w: 320, h: 240 }, encoder: 'libx264',
      outPath: join(dir, 'wc_webcam.mp4'),
      segments: [capSeg(cap, 2, { webcam: { path: cam, startSec: EPOCH + 0.5, durationSec: 2, width: 320, height: 240 } })],
    };
    expect(ffmpeg(buildAssemblyArgs(input))).toBe(0);
    const info = await probeMedia(input.outPath);
    expect(info.durationSec).toBeGreaterThan(1.85);
    expect(info.durationSec).toBeLessThan(2.15);
    expect([info.width, info.height]).toEqual([320, 240]);
    expect(info.hasAudio).toBe(true);
  }, T);

  test('assembles a very short segment', async () => {
    const src = join(dir, 'short.mkv');
    makeCapture(src, { w: 320, h: 240, dur: 0.3 });
    const input = mainInput({ w: 320, h: 240 }, [capSeg(src, 0.3)], 'short.mp4');
    expect(ffmpeg(buildAssemblyArgs(input))).toBe(0);
    const info = await probeMedia(input.outPath);
    expect(info.hasVideo).toBe(true);
    expect(info.durationSec).toBeGreaterThan(0);
  }, T);

  test('blur zone 8x8 encodes without error', () => {
    const src = join(dir, 'tiny.mkv');
    makeCapture(src, { w: 320, h: 240, dur: 0.5 });
    const input = mainInput({ w: 320, h: 240 }, [capSeg(src, 0.5, { zones: [{ x: 10, y: 10, w: 8, h: 8 }] })], 'tiny.mp4');
    expect(ffmpeg(buildAssemblyArgs(input))).toBe(0);
  }, T);

  test('toAssemblyInputs skips a missing capture file', async () => {
    const sdir = mkdtempSync(join(dir, 'session-'));
    makeCapture(join(sdir, 'capture_0.mkv'), { w: 320, h: 240, dur: 1 });
    const seg = { captureSpawnEpochMs: EPOCH * 1000, webcamFile: null, webcamStartEpochMs: null, zones: [] };
    const j = journal([
      { ...seg, index: 0, captureFile: 'capture_0.mkv' },
      { ...seg, index: 1, captureFile: 'capture_1.mkv' }, // jamais écrit
    ]);
    const { main, webcam } = await toAssemblyInputs(j, sdir, probeMedia);
    expect(main.segments).toHaveLength(1);
    expect(main.segments[0].capture?.path).toBe(join(sdir, 'capture_0.mkv'));
    expect(main.segments[0].capture?.startSec).toBe(EPOCH); // startSec du fichier < 1e9 → heure du spawn
    expect(main.outPath).toBe(`${j.outputBase}.mp4`);
    expect(webcam).toBeNull();
  }, T);

  test('toAssemblyInputs builds the webcam output', async () => {
    const sdir = mkdtempSync(join(dir, 'session-'));
    makeCapture(join(sdir, 'capture_0.mkv'), { w: 320, h: 240, dur: 1 });
    makeWebcam(join(sdir, 'webcam_0.webm'), { w: 320, h: 240, dur: 1 });
    const j = journal([{
      index: 0, captureFile: 'capture_0.mkv', captureSpawnEpochMs: EPOCH * 1000,
      webcamFile: 'webcam_0.webm', webcamStartEpochMs: EPOCH * 1000 + 250, zones: [],
    }], { hasWebcam: true });
    const { webcam } = await toAssemblyInputs(j, sdir, probeMedia);
    expect(webcam?.outPath).toBe(`${j.outputBase}_webcam.mp4`);
    expect(webcam?.segments[0].webcam).toMatchObject({ startSec: EPOCH + 0.25, width: 320, height: 240 });
    const asWebcamMode = await toAssemblyInputs({ ...j, mode: 'webcam', captureRect: null }, sdir, probeMedia);
    expect(asWebcamMode.webcam).toBeNull();
  }, T);

  test('toAssemblyInputs remuxes a file without duration', async () => {
    const sdir = mkdtempSync(join(dir, 'session-'));
    makeCapture(join(sdir, 'capture_0.mkv'), { w: 320, h: 240, dur: 1 });
    // Sonde simulant un fichier tronqué par un crash : durée absente sur l'original seulement.
    const probe = async (p: string): Promise<MediaInfo> => {
      const info = await probeMedia(p);
      return p.endsWith('capture_0.mkv') ? { ...info, durationSec: 0 } : info;
    };
    const j = journal([{ index: 0, captureFile: 'capture_0.mkv', captureSpawnEpochMs: EPOCH * 1000, webcamFile: null, webcamStartEpochMs: null, zones: [] }]);
    const { main } = await toAssemblyInputs(j, sdir, probe);
    expect(main.segments).toHaveLength(1);
    expect(main.segments[0].capture?.path).toBe(join(sdir, 'capture_0.fixed.mkv'));
    expect(existsSync(join(sdir, 'capture_0.fixed.mkv'))).toBe(true);
    expect(main.segments[0].capture?.durationSec).toBeGreaterThan(0.9);
  }, T);

  test('toAssemblyInputs drops a file still without duration after remux', async () => {
    const sdir = mkdtempSync(join(dir, 'session-'));
    makeCapture(join(sdir, 'capture_0.mkv'), { w: 320, h: 240, dur: 1 });
    const zero = async (p: string): Promise<MediaInfo> => ({ ...(await probeMedia(p)), durationSec: 0 });
    let remuxed = 0;
    const remux = async (i: string, o: string): Promise<void> => {
      remuxed++;
      copyFileSync(i, o);
    };
    const j = journal([{ index: 0, captureFile: 'capture_0.mkv', captureSpawnEpochMs: EPOCH * 1000, webcamFile: null, webcamStartEpochMs: null, zones: [] }]);
    const { main } = await toAssemblyInputs(j, sdir, zero, remux);
    expect(remuxed).toBe(1);
    expect(main.segments).toHaveLength(0);
  }, T);

  test('runAssembly reports progress up to 1', async () => {
    const src = join(dir, 'progress.mkv');
    makeCapture(src, { w: 320, h: 240, dur: 2 });
    const input = mainInput({ w: 320, h: 240 }, [capSeg(src, 2)], 'progress.mp4');
    const seen: number[] = [];
    await runAssembly(buildAssemblyArgs(input), 2, (r) => seen.push(r));
    expect(seen.at(-1)).toBe(1);
    expect(seen.every((r) => r >= 0 && r <= 1)).toBe(true);
    expect(seen.length).toBeGreaterThan(1);
    expect(existsSync(input.outPath)).toBe(true);
  }, T);

  test('runAssembly rejects with ffmpeg stderr on failure', async () => {
    const input = mainInput({ w: 320, h: 240 }, [capSeg(join(dir, 'nope.mkv'), 1)], 'nope.mp4');
    await expect(runAssembly(buildAssemblyArgs(input), 1, () => {})).rejects.toThrow(/ffmpeg a échoué.*nope\.mkv/s);
  }, T);
});
