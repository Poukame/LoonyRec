import { describe, expect, test, vi } from 'vitest';
import { assembleJournal, outputPaths } from '../../src/main/assembly/session';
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

function fs() {
  const ops: string[] = [];
  return {
    ops,
    rename: vi.fn(async (a: string, b: string) => { ops.push(`rename ${a} -> ${b}`); }),
    remove: vi.fn(async (p: string) => { ops.push(`rm ${p}`); }),
  };
}

describe('outputPaths', () => {
  test('noms finaux et temporaires .part.mp4', () => {
    expect(outputPaths('/out/b')).toEqual({
      main: '/out/b.mp4', webcam: '/out/b_webcam.mp4', mainPart: '/out/b.part.mp4', webcamPart: '/out/b_webcam.part.mp4',
    });
  });
});

describe('assembleJournal', () => {
  test('principal puis webcam, progression pondérée 0.7 / 0.3, durée totale des segments', async () => {
    const seen: number[] = [];
    const calls: Array<{ out: string; total: number }> = [];
    const run = vi.fn(async (args: string[], total: number, onProgress: (r: number) => void) => {
      calls.push({ out: args[args.length - 1], total });
      onProgress(0.5);
      onProgress(1);
    });
    const f = fs();
    const r = await assembleJournal(journal(), '/sessions/s1', (x) => seen.push(x), { probe, run, ...f });
    expect(r).toEqual({ mainPath: '/out/my-loom_x.mp4', webcamPath: '/out/my-loom_x_webcam.mp4' });
    // ffmpeg écrit des noms temporaires ; renommés vers les noms finaux seulement après les deux succès.
    expect(calls).toEqual([{ out: '/out/my-loom_x.part.mp4', total: 8 }, { out: '/out/my-loom_x_webcam.part.mp4', total: 8 }]);
    expect(f.ops).toEqual([
      'rename /out/my-loom_x.part.mp4 -> /out/my-loom_x.mp4',
      'rename /out/my-loom_x_webcam.part.mp4 -> /out/my-loom_x_webcam.mp4',
    ]);
    expect(seen.map((x) => Number(x.toFixed(3)))).toEqual([0.35, 0.7, 0.85, 1]);
  });

  test('sans webcam : le principal compte pour 100 %', async () => {
    const seen: number[] = [];
    const run = vi.fn(async (_a: string[], _t: number, onProgress: (r: number) => void) => { onProgress(0.5); });
    const f = fs();
    const r = await assembleJournal(journal({ hasWebcam: false }), '/d', (x) => seen.push(x), { probe, run, ...f });
    expect(r.webcamPath).toBeNull();
    expect(f.ops).toEqual(['rename /out/my-loom_x.part.mp4 -> /out/my-loom_x.mp4']);
    expect(run).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([0.5]);
  });

  test('aucun segment lisible → erreur', async () => {
    const run = vi.fn();
    const f = fs();
    await expect(assembleJournal(journal({ segments: [] }), '/d', () => undefined, { probe, run, ...f })).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
    expect(f.rename).not.toHaveBeenCalled();
  });

  test('échec du fichier webcam : aucun nom final, fichiers .part supprimés, erreur propagée', async () => {
    const f = fs();
    let n = 0;
    const run = vi.fn(async () => { if (++n === 2) throw new Error('ffmpeg a échoué'); });
    await expect(assembleJournal(journal(), '/d', () => undefined, { probe, run, ...f })).rejects.toThrow('ffmpeg a échoué');
    expect(f.rename).not.toHaveBeenCalled();
    expect(f.ops).toEqual(['rm /out/my-loom_x.part.mp4', 'rm /out/my-loom_x_webcam.part.mp4']);
  });

  test('assemblage interrompu (signal) : .part supprimés', async () => {
    const f = fs();
    const run = vi.fn(async () => { throw new Error('assemblage interrompu'); });
    await expect(assembleJournal(journal(), '/d', () => undefined, { probe, run, ...f })).rejects.toThrow('interrompu');
    expect(f.ops).toEqual(['rm /out/my-loom_x.part.mp4', 'rm /out/my-loom_x_webcam.part.mp4']);
  });

  test('échec d\'un renommage : .part restants supprimés', async () => {
    const f = fs();
    f.rename.mockImplementationOnce(async () => { throw new Error('EXDEV'); });
    await expect(assembleJournal(journal(), '/d', () => undefined, { probe, run: vi.fn(async () => {}), ...f })).rejects.toThrow('EXDEV');
    expect(f.remove).toHaveBeenCalledWith('/out/my-loom_x.part.mp4');
    expect(f.remove).toHaveBeenCalledWith('/out/my-loom_x_webcam.part.mp4');
  });
});
