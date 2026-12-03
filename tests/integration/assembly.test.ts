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
import {
  beepTime, findFont, flashTime, frameAt, makeCapture, makeFlashWebcam, makeSyncCapture, makeTextCapture, makeWebcam, psnr,
} from './helpers';

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'LoonyRec-assembly-'));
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

  test('blur zone hides 14 px text', async (ctx) => {
    const font = findFont();
    if (!font) ctx.skip('aucune police .ttf dans /usr/share/fonts : drawtext impossible');
    const zone = { x: 100, y: 100, w: 200, h: 100 };
    const texts = {
      a: ['mot de passe hunter2', 'carte 4111 2222 3333', 'iban FR76 3000 6000', 'code secret 918273', 'jean dupont paris'],
      b: ['mot de passe retnuh7', 'carte 3333 2222 4111', 'iban FR67 6000 3000', 'code secret 372819', 'paul durand paris'],
    };
    const out: Record<string, string> = {};
    let srcA = '';
    for (const k of ['a', 'b'] as const) {
      const src = join(dir, `text_${k}.mkv`);
      makeTextCapture(src, font!, texts[k], { x: 104, y: 104 });
      const input = mainInput({ w: 640, h: 360 }, [capSeg(src, 1.5, {
        capture: { path: src, hasVideo: true, hasAudio: false, startSec: EPOCH, durationSec: 1.5 }, zones: [zone],
      })], `text_${k}.mp4`);
      expect(ffmpeg(buildAssemblyArgs(input))).toBe(0);
      out[k] = join(dir, `text_${k}_out.png`);
      frameAt(input.outPath, 1, out[k]);
      if (k === 'a') {
        srcA = join(dir, 'text_a_src.png');
        frameAt(src, 1, srcA);
      }
    }
    const vsSource = psnr(srcA, out.a, zone);
    const aVsB = psnr(out.a, out.b, zone);
    console.info(`[texte 14 px] PSNR zone/source = ${vsSource.toFixed(2)} dB ; zone A/zone B = ${aVsB.toFixed(2)} dB`);
    expect(vsSource).toBeLessThan(20);
    expect(aVsB).toBeGreaterThan(30);
  }, T);

  test('blur zone hides large (48 px) zoomed text: two texts give near-identical zones', async (ctx) => {
    const font = findFont();
    if (!font) ctx.skip('aucune police .ttf dans /usr/share/fonts : drawtext impossible');
    const zone = { x: 16, y: 16, w: 608, h: 328 };
    const texts = {
      a: ['hunter2 4111 2222', 'FR76 3000 6000', 'code 918273', 'jean dupont'],
      b: ['retnuh7 3333 2222', 'FR67 6000 3000', 'code 372819', 'paul durand'],
    };
    const out: Record<string, string> = {};
    for (const k of ['a', 'b'] as const) {
      const src = join(dir, `big_${k}.mkv`);
      makeTextCapture(src, font!, texts[k], { x: 24, y: 40 }, 48);
      const input = mainInput({ w: 640, h: 360 }, [capSeg(src, 1.5, {
        capture: { path: src, hasVideo: true, hasAudio: false, startSec: EPOCH, durationSec: 1.5 }, zones: [zone],
      })], `big_${k}.mp4`);
      expect(ffmpeg(buildAssemblyArgs(input))).toBe(0);
      out[k] = join(dir, `big_${k}_out.png`);
      frameAt(input.outPath, 1, out[k]);
    }
    const aVsB = psnr(out.a, out.b, zone);
    console.info(`[texte 48 px] PSNR zone A/zone B = ${aVsB.toFixed(2)} dB`);
    expect(aVsB).toBeGreaterThan(30);
  }, T);

  test.each([
    ['audio starts 0.3 s after video', 0, 0.3],
    ['audio starts 0.3 s before video', 0.3, 0],
  ])('keeps lip-sync when %s', async (_name, videoStart, audioStart) => {
    const src = join(dir, `sync_${videoStart}_${audioStart}.mkv`);
    makeSyncCapture(src, { epoch: EPOCH, videoStart, audioStart, at: 1.5, dur: 3 });
    const info = await probeMedia(src);
    expect(info.startSec).toBeCloseTo(EPOCH, 3);
    const input = mainInput({ w: 320, h: 240 }, [{
      capture: { path: src, hasVideo: true, hasAudio: true, startSec: info.startSec, durationSec: info.durationSec },
      webcam: null, zones: [],
    }], `sync_${videoStart}_${audioStart}.mp4`);
    expect(ffmpeg(buildAssemblyArgs(input))).toBe(0);
    const flash = flashTime(input.outPath);
    const beep = beepTime(input.outPath);
    console.info(`[synchro ${_name}] flash ${flash.toFixed(3)} s, bip ${beep.toFixed(3)} s`);
    expect(Math.abs(flash - beep)).toBeLessThan(0.05);
    expect(Math.abs(flash - 1.5)).toBeLessThan(0.05);
  }, T);

  test('keeps lip-sync in the webcam output', async () => {
    // Capture : vidéo à t0, audio à t0+0.3, bip à t0+1.5 ; webcam démarrée à t0+0.2, flash à t0+1.5.
    const src = join(dir, 'sync_wc.mkv');
    const cam = join(dir, 'sync_wc.webm');
    makeSyncCapture(src, { epoch: EPOCH, videoStart: 0, audioStart: 0.3, at: 1.5, dur: 3 });
    makeFlashWebcam(cam, 1.3, 2.8);
    const info = await probeMedia(src);
    const input: AssemblyInput = {
      kind: 'webcam', mode: 'fullscreen', captureRect: { x: 0, y: 0, w: 320, h: 240 }, encoder: 'libx264',
      outPath: join(dir, 'sync_wc_webcam.mp4'),
      segments: [{
        capture: { path: src, hasVideo: true, hasAudio: true, startSec: info.startSec, durationSec: info.durationSec },
        webcam: { path: cam, startSec: EPOCH + 0.2, durationSec: 2.8, width: 320, height: 240 }, zones: [],
      }],
    };
    expect(ffmpeg(buildAssemblyArgs(input))).toBe(0);
    const flash = flashTime(input.outPath);
    const beep = beepTime(input.outPath);
    console.info(`[synchro webcam] flash ${flash.toFixed(3)} s, bip ${beep.toFixed(3)} s`);
    expect(Math.abs(flash - beep)).toBeLessThan(0.05);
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
    makeSyncCapture(join(sdir, 'capture_0.mkv'), { epoch: EPOCH, videoStart: 0, audioStart: 0, at: 0.5, dur: 1 });
    // Sonde simulant un fichier tronqué par un crash : durée absente sur l'original seulement.
    const probe = async (p: string): Promise<MediaInfo> => {
      const info = await probeMedia(p);
      return p.endsWith('capture_0.mkv') ? { ...info, durationSec: 0 } : info;
    };
    // Heure de spawn volontairement différente : startSec doit venir du fichier remuxé (-copyts).
    const j = journal([{ index: 0, captureFile: 'capture_0.mkv', captureSpawnEpochMs: (EPOCH + 100) * 1000, webcamFile: null, webcamStartEpochMs: null, zones: [] }]);
    const { main } = await toAssemblyInputs(j, sdir, probe);
    expect(main.segments[0].capture?.startSec).toBeCloseTo(EPOCH, 3);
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

  test('runAssembly : signal → ffmpeg tué, rejet « assemblage interrompu »', async () => {
    const ac = new AbortController();
    const args = ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=s=160x120:r=30:d=60', '-progress', 'pipe:1', '-f', 'null', '-'];
    const t0 = Date.now();
    const p = runAssembly(args, 60, () => {}, { signal: ac.signal });
    setTimeout(() => ac.abort(), 300);
    await expect(p).rejects.toThrow('assemblage interrompu');
    expect(Date.now() - t0).toBeLessThan(5000);
  }, T);

  test('runAssembly : lancement préfixé (setpriv --pdeathsig)', async () => {
    const args = ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x120:r=30:d=1', '-progress', 'pipe:1', '-f', 'null', '-'];
    const seen: number[] = [];
    await runAssembly(args, 1, (r) => seen.push(r), { bin: 'setpriv', prefix: ['--pdeathsig', 'KILL', 'ffmpeg'] });
    expect(seen.at(-1)).toBe(1);
  }, T);
});
