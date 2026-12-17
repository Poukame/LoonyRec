import { spawn } from 'node:child_process';
import type { WaveformData } from '../../shared/home-model';
import { t } from '../../shared/i18n';

/** ffmpeg decodes the audio to mono 16-bit PCM at this rate: enough to catch a clap, cheap to read. */
export const WAVEFORM_SAMPLE_RATE = 16_000;
/** At most this many peaks for a whole video (a 1 h video gets ~170 per second). */
const MAX_PEAKS = 600_000;
const MIN_PEAKS_PER_SEC = 20;
const MAX_PEAKS_PER_SEC = 500;
/** Level shown as zero: quieter than this is drawn as a flat line (room noise, a silence). */
export const FLOOR_DB = -50;

/** How many peaks per second of video: fine for short videos, capped in total for long ones. */
export function peaksPerSecond(durationSec: number): number {
  if (!(durationSec > 0)) return MAX_PEAKS_PER_SEC;
  return Math.min(MAX_PEAKS_PER_SEC, Math.max(MIN_PEAKS_PER_SEC, Math.floor(MAX_PEAKS / durationSec)));
}

/**
 * Peak of one slot (absolute sample, 0..32768) as a byte on a decibel scale: FLOOR_DB and below → 0,
 * full scale → 255. A decibel scale keeps speech readable next to a loud clap, and silences flat.
 */
export function levelByte(peak: number): number {
  if (peak <= 0) return 0;
  const db = 20 * Math.log10(Math.min(peak, 32768) / 32768);
  return Math.round(Math.min(1, Math.max(0, (db - FLOOR_DB) / -FLOOR_DB)) * 255);
}

/** Turns a stream of s16le mono samples into one peak byte per slot of `1 / peaksPerSec` seconds. */
export class PeakAccumulator {
  private out: Uint8Array;
  private count = 0;       // slots written
  private sample = 0;      // samples read so far
  private peak = 0;        // peak of the slot being read
  private slot = 0;        // index of the slot being read
  private carry: number | null = null; // odd byte left from the previous chunk

  constructor(private readonly peaksPerSec: number, expectedSec: number, private readonly sampleRate = WAVEFORM_SAMPLE_RATE) {
    this.out = new Uint8Array(Math.max(16, Math.ceil(expectedSec * peaksPerSec) + 1));
  }

  push(chunk: Uint8Array): void {
    let i = 0;
    if (this.carry !== null && chunk.length > 0) {
      this.take((chunk[0] << 8) | this.carry);
      this.carry = null;
      i = 1;
    }
    for (; i + 1 < chunk.length; i += 2) this.take((chunk[i + 1] << 8) | chunk[i]);
    if (i < chunk.length) this.carry = chunk[i];
  }

  /** The peaks read so far, the slot in progress included. */
  finish(): Uint8Array {
    if (this.sample > 0) this.write(this.slot, levelByte(this.peak));
    return this.out.slice(0, this.count);
  }

  private take(u16: number): void {
    const v = u16 >= 0x8000 ? u16 - 0x10000 : u16;
    const slot = Math.floor((this.sample * this.peaksPerSec) / this.sampleRate);
    if (slot !== this.slot) {
      this.write(this.slot, levelByte(this.peak));
      this.slot = slot;
      this.peak = 0;
    }
    const a = v < 0 ? -v : v;
    if (a > this.peak) this.peak = a;
    this.sample++;
  }

  private write(slot: number, value: number): void {
    if (slot >= this.out.length) {
      const bigger = new Uint8Array(Math.max(slot + 1, this.out.length * 2));
      bigger.set(this.out);
      this.out = bigger;
    }
    this.out[slot] = value;
    this.count = Math.max(this.count, slot + 1);
  }
}

/** ffmpeg arguments that write the first audio track of `input` to stdout as mono s16le PCM. */
export function buildWaveformArgs(input: string): string[] {
  return ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', input,
    '-map', '0:a:0', '-vn', '-ac', '1', '-ar', String(WAVEFORM_SAMPLE_RATE), '-f', 's16le', 'pipe:1'];
}

/** Same launch options as the assembly: `bin` + `prefix` before the ffmpeg arguments (setpriv), `signal` kills it. */
export interface WaveformLaunch { bin?: string; prefix?: string[]; signal?: AbortSignal }

/** Reads the audio of `input` with ffmpeg and returns its peaks (see PeakAccumulator). */
export function extractWaveform(input: string, durationSec: number, launch: WaveformLaunch = {}): Promise<WaveformData> {
  const peaksPerSec = peaksPerSecond(durationSec);
  const acc = new PeakAccumulator(peaksPerSec, durationSec);
  return new Promise((resolve, reject) => {
    const proc = spawn(launch.bin ?? 'ffmpeg', [...(launch.prefix ?? []), ...buildWaveformArgs(input)], {
      stdio: ['ignore', 'pipe', 'pipe'], signal: launch.signal, killSignal: 'SIGKILL',
    });
    let stderr = '';
    let settled = false;
    proc.stdout.on('data', (d: Buffer) => acc.push(d));
    proc.stderr.on('data', (d: Buffer) => { stderr = (stderr + d.toString()).slice(-2048); });
    proc.on('error', (e) => {
      if (settled) return;
      settled = true;
      reject(new Error(t('error.ffmpegStart', { detail: e.message })));
    });
    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      if (code === 0) resolve({ peaksPerSec, peaks: acc.finish() });
      else reject(new Error(t('error.ffmpegFailed', { code: String(code), detail: stderr.trim().split('\n').slice(-5).join('\n') })));
    });
  });
}
