import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { exportEdit } from '../../src/main/edit/export';
import { probeMedia } from '../../src/main/system/ffprobe';

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'LoonyRec-edit-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const T = 60_000;

/** A 4 s clip like the assembly output: H.264 + AAC (optional) in an mp4. */
function makeClip(path: string, withAudio: boolean, size = '320x240'): void {
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=${size}:r=30`];
  if (withAudio) args.push('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000');
  args.push('-t', '4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p');
  if (withAudio) args.push('-c:a', 'aac');
  args.push(path);
  execFileSync('ffmpeg', args);
}

describe('export of an edited video (real ffmpeg)', () => {
  test('keeps only the chosen ranges, with audio, and leaves the original untouched', async () => {
    const src = join(dir, 'a.mp4');
    makeClip(src, true);
    const before = await probeMedia(src);
    const out = await exportEdit({ mainPath: src, webcamPath: null }, [{ clipId: 'rec', start: 0, end: 1 }, { clipId: 'rec', start: 2, end: 3.5 }], 'libx264', () => undefined);
    expect(out.mainPath).toBe(join(dir, 'a_edited.mp4'));
    const info = await probeMedia(out.mainPath);
    expect(info.durationSec).toBeGreaterThan(2.35);
    expect(info.durationSec).toBeLessThan(2.65);
    expect(info.hasAudio).toBe(true);
    expect(info.width).toBe(320);
    expect(info.height).toBe(240);
    expect(await probeMedia(src)).toEqual(before);
  }, T);

  test('a video without audio exports without an audio track; a second export gets the next name', async () => {
    const src = join(dir, 'b.mp4');
    makeClip(src, false);
    const first = await exportEdit({ mainPath: src, webcamPath: null }, [{ clipId: 'rec', start: 1, end: 3 }], 'libx264', () => undefined);
    const second = await exportEdit({ mainPath: src, webcamPath: null }, [{ clipId: 'rec', start: 1, end: 3 }], 'libx264', () => undefined);
    expect(second.mainPath).toBe(join(dir, 'b_edited-2.mp4'));
    const info = await probeMedia(first.mainPath);
    expect(info.hasAudio).toBe(false);
    expect(info.durationSec).toBeGreaterThan(1.85);
    expect(info.durationSec).toBeLessThan(2.15);
  }, T);

  test('the webcam file gets the same cuts', async () => {
    const main = join(dir, 'c.mp4');
    const cam = join(dir, 'c_webcam.mp4');
    makeClip(main, true);
    makeClip(cam, false);
    const out = await exportEdit({ mainPath: main, webcamPath: cam }, [{ clipId: 'rec', start: 0.5, end: 1.5 }, { clipId: 'rec', start: 3, end: 4 }], 'libx264', () => undefined);
    expect(out.webcamPath).toBe(join(dir, 'c_webcam_edited.mp4'));
    const [m, w] = await Promise.all([probeMedia(out.mainPath), probeMedia(out.webcamPath!)]);
    expect(Math.abs(m.durationSec - w.durationSec)).toBeLessThan(0.1);
    expect(m.durationSec).toBeGreaterThan(1.85);
    expect(m.durationSec).toBeLessThan(2.15);
  }, T);

  test('an added video of another size and without sound is joined after the recording', async () => {
    const main = join(dir, 'd.mp4');
    const outro = join(dir, 'outro.mp4');
    makeClip(main, true, '1280x720');
    makeClip(outro, false, '640x480');
    const out = await exportEdit(
      { mainPath: main, webcamPath: null, clips: { b: outro } },
      [{ clipId: 'rec', start: 0, end: 2 }, { clipId: 'b', start: 1, end: 4 }], 'libx264', () => undefined,
    );
    const info = await probeMedia(out.mainPath);
    expect(info.width).toBe(1280);
    expect(info.height).toBe(720);
    expect(info.hasAudio).toBe(true);
    expect(info.durationSec).toBeGreaterThan(4.85);
    expect(info.durationSec).toBeLessThan(5.15);
  }, T);

  test('the volume changes the exported sound, without clipping when raised; the chosen name is used', async () => {
    const src = join(dir, 'e.mp4');
    makeClip(src, true); // sine at 1/8 of full scale, about -18 dB peak
    const peak = (p: string): number => {
      const r = spawnSync('ffmpeg', ['-hide_banner', '-i', p, '-af', 'volumedetect', '-vn', '-f', 'null', '-'], { encoding: 'utf8' });
      return Number(/max_volume: (-?[\d.]+) dB/.exec(r.stderr)?.[1]);
    };
    const run = (volume: number, name: string) => exportEdit(
      { mainPath: src, webcamPath: null }, [{ clipId: 'rec', start: 0, end: 4 }], 'libx264', () => undefined, {}, { volume, name });
    const base = peak(src);
    const half = await run(50, 'Moitié');
    expect(half.mainPath).toBe(join(dir, 'Moitié.mp4'));
    expect(peak(half.mainPath) - base).toBeCloseTo(-6, 0);
    const loud = await run(400, 'Fort');
    expect(peak(loud.mainPath) - base).toBeCloseTo(12, 0);
    const louder = await exportEdit({ mainPath: loud.mainPath, webcamPath: null }, [{ clipId: 'rec', start: 0, end: 4 }], 'libx264', () => undefined, {}, { volume: 400 });
    expect(peak(louder.mainPath)).toBeLessThan(-0.3);
    expect(peak((await run(0, 'Muet')).mainPath)).toBeLessThan(-80);
  }, T);

  test('moved pieces play in their new order: picture and sound', async () => {
    const parts = ['red', 'lime', 'blue'].map((c, i) => {
      const p = join(dir, `${c}.mp4`);
      execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=${c}:s=320x240:r=30`,
        '-f', 'lavfi', '-i', `sine=frequency=${400 * (i + 1)}:sample_rate=48000`, '-t', '4', '-c:v', 'libx264', '-preset', 'ultrafast',
        '-pix_fmt', 'yuv420p', '-g', '300', '-c:a', 'aac', p]);
      return p;
    });
    const alone = { mainPath: join(dir, 'none.mp4'), webcamPath: null, standalone: true };
    const all = await exportEdit({ ...alone, clips: { r: parts[0], g: parts[1], b: parts[2] } },
      ['r', 'g', 'b'].map((clipId) => ({ clipId, start: 0, end: 4 })), 'libx264', () => undefined, {}, { name: 'rvb' });
    // Mean colour of the picture at `t`.
    const colour = (p: string, t: number): string => {
      const o = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', p, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
      return ['r', 'g', 'b'][[...o.subarray(0, 3)].reduce((best, v, i, a) => (v > a[best] ? i : best), 0)];
    };
    // Loudness of the tone `f` between `t` and `t + 1`.
    const tone = (p: string, t: number, f: number): number => {
      const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(t), '-t', '1', '-i', p, '-af', `bandpass=f=${f}:w=40,bandpass=f=${f}:w=40,volumedetect`, '-vn', '-f', 'null', '-'], { encoding: 'utf8' });
      return Number(/mean_volume: (-?[\d.]+) dB/.exec(r.stderr)?.[1]);
    };
    // One file, played: blue, the end of red, green (cut exactly on the colour changes).
    const out = await exportEdit({ mainPath: all.mainPath, webcamPath: null },
      [{ clipId: 'rec', start: 8, end: 12 }, { clipId: 'rec', start: 2, end: 4 }, { clipId: 'rec', start: 4, end: 8 }], 'libx264', () => undefined);
    expect([0.05, 3.9, 4.05, 5.9, 6.05, 9.9].map((t) => colour(out.mainPath, t))).toEqual(['b', 'b', 'r', 'r', 'g', 'g']);
    expect(tone(out.mainPath, 1, 1200)).toBeGreaterThan(tone(out.mainPath, 1, 400) + 15);
    expect(tone(out.mainPath, 4.5, 400)).toBeGreaterThan(tone(out.mainPath, 4.5, 1200) + 15);
    expect(tone(out.mainPath, 7, 800)).toBeGreaterThan(tone(out.mainPath, 7, 400) + 15);
    const info = await probeMedia(out.mainPath);
    expect(info.durationSec).toBeCloseTo(10, 0);
  }, T);

  test('a phone video stored on its side counts as upright', async () => {
    const flat = join(dir, 'flat.mp4');
    const phone = join(dir, 'phone.mp4');
    makeClip(flat, true);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-display_rotation', '90', '-i', flat, '-c', 'copy', phone]);
    expect(await probeMedia(phone)).toMatchObject({ width: 240, height: 320 });
  }, T);
});
