import { describe, expect, test, vi } from 'vitest';
import { assembleJournal } from '../../src/main/assembly/session';
import type { SessionJournal } from '../../src/main/session/store';

const journal = (over: Partial<SessionJournal> = {}): SessionJournal => ({
  version: 1, id: 's1', createdAt: '2026-12-02T10:00:00.000Z', status: 'stopped', mode: 'zone',
  captureRect: { x: 0, y: 0, w: 320, h: 240 }, encoder: 'libx264', audio: { mic: null, system: null },
  hasWebcam: true, outputBase: '/out/my-loom_x',
  segments: [
    { index: 0, captureFile: 'capture_0.mkv', captureSpawnEpochMs: 1, webcamFile: 'webcam_0.webm', webcamStartEpochMs: 2, zones: [] },
    { index: 1, captureFile: 'capture_1.mkv', captureSpawnEpochMs: 3, webcamFile: 'webcam_1.webm', webcamStartEpochMs: 4, zones: [] },
  ],
  ...over,
});

vi.mock('node:fs', () => ({ existsSync: () => true }));

const probe = async (p: string) => p.endsWith('.webm')
  ? { durationSec: 4, startSec: 0, hasVideo: true, hasAudio: false, width: 1280, height: 720 }
  : { durationSec: 4, startSec: 0, hasVideo: true, hasAudio: false, width: 320, height: 240 };

describe('assembleJournal', () => {
  test('principal puis webcam, progression pondérée 0.7 / 0.3, durée totale des segments', async () => {
    const seen: number[] = [];
    const calls: Array<{ out: string; total: number }> = [];
    const run = vi.fn(async (args: string[], total: number, onProgress: (r: number) => void) => {
      calls.push({ out: args[args.length - 1], total });
      onProgress(0.5);
      onProgress(1);
    });
    const r = await assembleJournal(journal(), '/sessions/s1', (x) => seen.push(x), { probe, run });
    expect(r).toEqual({ mainPath: '/out/my-loom_x.mp4', webcamPath: '/out/my-loom_x_webcam.mp4' });
    expect(calls).toEqual([{ out: '/out/my-loom_x.mp4', total: 8 }, { out: '/out/my-loom_x_webcam.mp4', total: 8 }]);
    expect(seen.map((x) => Number(x.toFixed(3)))).toEqual([0.35, 0.7, 0.85, 1]);
  });

  test('sans webcam : le principal compte pour 100 %', async () => {
    const seen: number[] = [];
    const run = vi.fn(async (_a: string[], _t: number, onProgress: (r: number) => void) => { onProgress(0.5); });
    const r = await assembleJournal(journal({ hasWebcam: false }), '/d', (x) => seen.push(x), { probe, run });
    expect(r.webcamPath).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([0.5]);
  });

  test('aucun segment lisible → erreur', async () => {
    const run = vi.fn();
    await expect(assembleJournal(journal({ segments: [] }), '/d', () => undefined, { probe, run })).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
  });
});
