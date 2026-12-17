import { describe, expect, test } from 'vitest';
import { PeakAccumulator, buildWaveformArgs, levelByte, peaksPerSecond } from '../../src/main/edit/waveform';

/** s16le bytes for these samples. */
const pcm = (samples: number[]): Uint8Array => {
  const b = Buffer.alloc(samples.length * 2);
  samples.forEach((v, i) => b.writeInt16LE(v, i * 2));
  return new Uint8Array(b);
};

describe('waveform peaks', () => {
  test('short videos get fine peaks, long ones a capped total', () => {
    expect(peaksPerSecond(10)).toBe(500);
    expect(peaksPerSecond(3600)).toBe(166);
    expect(peaksPerSecond(100_000)).toBe(20);
    expect(peaksPerSecond(0)).toBe(500);
  });

  test('levels are on a decibel scale: silence flat, full scale at the top', () => {
    expect(levelByte(0)).toBe(0);
    expect(levelByte(30)).toBe(0); // about -61 dB: room noise
    expect(levelByte(32768)).toBe(255);
    expect(levelByte(3277)).toBe(Math.round(0.6 * 255)); // -20 dB, normal speech
  });

  test('one peak per slot, the loudest absolute sample, even when a sample is split across chunks', () => {
    // 4 samples per slot (rate 8 Hz, 2 peaks per second).
    const acc = new PeakAccumulator(2, 2, 8);
    const bytes = pcm([0, 100, -32768, 5, 0, 0, 0, 0, 32767, 0]);
    acc.push(bytes.subarray(0, 3)); // odd split in the middle of a sample
    acc.push(bytes.subarray(3));
    const out = acc.finish();
    expect(Array.from(out)).toEqual([255, 0, 255]);
  });

  test('ffmpeg reads the first audio track as mono 16-bit PCM on stdout', () => {
    const args = buildWaveformArgs('/v/a.mp4');
    expect(args).toContain('/v/a.mp4');
    expect(args.join(' ')).toContain('-map 0:a:0 -vn -ac 1 -ar 16000 -f s16le pipe:1');
  });
});
