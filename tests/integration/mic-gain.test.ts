import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { buildCaptureArgs } from '../../src/main/capture/args';
import { MIC_GAIN_DEFAULT } from '../../src/shared/mic-gain';

const dir = mkdtempSync(join(tmpdir(), 'LoonyRec-gain-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function ffmpeg(args: string[]): string {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-y', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stderr;
}

/** Average and peak levels, as ffmpeg's volumedetect reports them. */
function levels(path: string): { mean: number; max: number } {
  const log = ffmpeg(['-i', path, '-af', 'volumedetect', '-f', 'null', '-']);
  return { mean: Number(/mean_volume: (\S+) dB/.exec(log)![1]), max: Number(/max_volume: (\S+) dB/.exec(log)![1]) };
}

/** The real capture arguments, reading files instead of the PulseAudio sources. */
function record(name: string, mic: string | null, system: string | null, micGainDb: number): string {
  const out = join(dir, name);
  const args = buildCaptureArgs({
    display: ':0', rect: null, micSource: mic, systemSource: system, micGainDb, encoder: 'libx264', outPath: out,
  })!;
  ffmpeg(args.filter((a, i) => !(a === '-f' && args[i + 1] === 'pulse') && a !== 'pulse'
    && a !== '-use_wallclock_as_timestamps' && args[i - 1] !== '-use_wallclock_as_timestamps'));
  return out;
}

const quiet = join(dir, 'quiet.wav');
const loud = join(dir, 'loud.wav');
const system = join(dir, 'system.wav');

beforeAll(() => {
  // Quiet tone with short bursts: average about -34 dB, peak about -12 dB, like a quiet USB microphone.
  ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='if(lt(mod(t,1),0.012),0.254,0.0155)*sin(2*PI*1000*t)':s=48000:d=4", quiet]);
  ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='0.7*sin(2*PI*1000*t)':s=48000:d=2", loud]);
  ffmpeg(['-f', 'lavfi', '-i', "aevalsrc='0.999*sin(2*PI*440*t)':s=48000:d=2", system]);
});

describe('microphone gain (real ffmpeg)', () => {
  test('the standard gain raises average and peak by 11 dB', () => {
    const before = levels(quiet);
    const after = levels(record('std.mkv', quiet, null, MIC_GAIN_DEFAULT));
    console.info('levels', { before, after });
    expect(before.max).toBeCloseTo(-11.9, 0);
    expect(after.mean - before.mean).toBeGreaterThan(10.7);
    expect(after.mean - before.mean).toBeLessThan(11.3);
    expect(after.max).toBeGreaterThan(-1.3);
    expect(after.max).toBeLessThan(-0.7);
  });
  test('0 dB leaves the sound unchanged, a negative gain lowers it', () => {
    expect(levels(record('zero.mkv', loud, null, 0))).toEqual(levels(loud));
    expect(levels(record('low.mkv', loud, null, -6)).max).toBeCloseTo(levels(loud).max - 6, 0);
  });
  test('a loud voice is held below 0 dB instead of clipping', () => {
    const l = levels(record('loud.mkv', loud, null, 30));
    expect(l.max).toBeLessThan(-0.7);
    expect(l.max).toBeGreaterThan(-1.5);
  });
  test('the computer audio keeps its level', () => {
    expect(levels(record('sys.mkv', null, system, 30))).toEqual(levels(system));
    const silent = join(dir, 'silent.wav');
    ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '2', silent]);
    expect(levels(record('mix.mkv', silent, system, 30)).max).toBeCloseTo(levels(system).max, 1);
  });
});
