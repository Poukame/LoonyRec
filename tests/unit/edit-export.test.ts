import { describe, expect, test, vi } from 'vitest';
import { editedPaths, exportEdit } from '../../src/main/edit/export';

const taken = (...names: string[]) => async (p: string) => names.includes(p);
const ranges = [{ clipId: 'rec', start: 0, end: 2 }, { clipId: 'rec', start: 5, end: 8 }]; // 5 s kept

describe('editedPaths', () => {
  test('first free name is _edited, with a temporary .part.mp4 for each file', async () => {
    expect(await editedPaths('/o/LoonyRec_x.mp4', '/o/LoonyRec_x_webcam.mp4', taken())).toEqual({
      main: '/o/LoonyRec_x_edited.mp4', webcam: '/o/LoonyRec_x_webcam_edited.mp4',
      mainPart: '/o/LoonyRec_x_edited.part.mp4', webcamPart: '/o/LoonyRec_x_webcam_edited.part.mp4',
    });
  });

  test('a clash on either file moves both to the next number', async () => {
    const a = await editedPaths('/o/b.mp4', '/o/b_webcam.mp4', taken('/o/b_edited.mp4'));
    expect(a.main).toBe('/o/b_edited-2.mp4');
    expect(a.webcam).toBe('/o/b_webcam_edited-2.mp4');
    const b = await editedPaths('/o/b.mp4', '/o/b_webcam.mp4', taken('/o/b_webcam_edited.mp4', '/o/b_edited-2.mp4'));
    expect(b.main).toBe('/o/b_edited-3.mp4');
  });

  test('a chosen name replaces the default one, in the same folder, and never overwrites', async () => {
    const a = await editedPaths('/o/b.mp4', '/o/b_webcam.mp4', taken(), 'Démo');
    expect([a.main, a.webcam, a.mainPart]).toEqual(['/o/Démo.mp4', '/o/Démo_webcam.mp4', '/o/Démo.part.mp4']);
    const b = await editedPaths('/o/b.mp4', '/o/b_webcam.mp4', taken('/o/Démo_webcam.mp4'), 'Démo');
    expect([b.main, b.webcam]).toEqual(['/o/Démo-2.mp4', '/o/Démo-2_webcam.mp4']);
    expect((await editedPaths('/o/b.mp4', null, taken('/o/b.mp4'), 'b')).main).toBe('/o/b-2.mp4'); // the original is safe
  });

  test('without a webcam file there is no webcam output', async () => {
    const p = await editedPaths('/o/b.mp4', null, taken());
    expect(p.webcam).toBeNull();
    expect(p.webcamPart).toBeNull();
  });
});

const info = (hasAudio: boolean, width = 320, height = 240) => ({ durationSec: 10, startSec: 0, hasVideo: true, hasAudio, width, height });

function deps(over: Record<string, unknown> = {}) {
  const ops: string[] = [];
  return {
    ops,
    probe: vi.fn(async (p: string) => info(!p.includes('webcam'))),
    run: vi.fn(async (_a: string[], _t: number, onProgress: (r: number) => void) => { onProgress(0.5); onProgress(1); }),
    rename: vi.fn(async (a: string, b: string) => { ops.push(`rename ${a} -> ${b}`); }),
    remove: vi.fn(async (p: string) => { ops.push(`rm ${p}`); }),
    exists: taken(),
    aborted: () => false,
    ...over,
  };
}

describe('exportEdit', () => {
  test('exports main then webcam with the same ranges, 0.7 / 0.3 progress, renames at the end', async () => {
    const d = deps();
    const seen: number[] = [];
    const r = await exportEdit({ mainPath: '/o/b.mp4', webcamPath: '/o/b_webcam.mp4' }, ranges, 'libx264', (x) => seen.push(x), d);
    expect(r).toEqual({ mainPath: '/o/b_edited.mp4', webcamPath: '/o/b_webcam_edited.mp4' });
    const calls = d.run.mock.calls;
    expect(calls.map((c) => [c[0][c[0].length - 1], c[1]])).toEqual([['/o/b_edited.part.mp4', 5], ['/o/b_webcam_edited.part.mp4', 5]]);
    expect(calls[0][0].join(' ')).toContain('[0:a]atrim=start=0:end=2,asetpts=PTS-STARTPTS[a0]');
    expect(calls[1][0].join(' ')).not.toContain('atrim'); // the webcam file has no audio
    expect(d.ops).toEqual(['rename /o/b_edited.part.mp4 -> /o/b_edited.mp4', 'rename /o/b_webcam_edited.part.mp4 -> /o/b_webcam_edited.mp4']);
    expect(seen.map((x) => Number(x.toFixed(3)))).toEqual([0.35, 0.7, 0.85, 1]);
  });

  test('without a webcam the main video counts for 100 %', async () => {
    const d = deps();
    const seen: number[] = [];
    const r = await exportEdit({ mainPath: '/o/b.mp4', webcamPath: null }, ranges, 'libx264', (x) => seen.push(x), d);
    expect(r.webcamPath).toBeNull();
    expect(d.run).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([0.5, 1]);
  });

  test('a failure removes the temporary files, keeps the originals and renames nothing', async () => {
    const d = deps({ run: vi.fn(async () => { throw new Error('boom'); }) });
    await expect(exportEdit({ mainPath: '/o/b.mp4', webcamPath: '/o/b_webcam.mp4' }, ranges, 'libx264', () => undefined, d)).rejects.toThrow('boom');
    expect(d.rename).not.toHaveBeenCalled();
    expect(d.ops).toEqual(['rm /o/b_edited.part.mp4', 'rm /o/b_webcam_edited.part.mp4']);
  });

  test('a failed vaapi encode is retried once in software, and the next file stays in software', async () => {
    let first = true;
    const run = vi.fn(async (args: string[]) => {
      if (first && args.includes('h264_vaapi')) { first = false; throw new Error('vaapi'); }
    });
    const d = deps({ run });
    await exportEdit({ mainPath: '/o/b.mp4', webcamPath: '/o/b_webcam.mp4' }, ranges, 'h264_vaapi', () => undefined, d);
    const encoders = run.mock.calls.map((c) => (c[0].includes('h264_vaapi') ? 'vaapi' : 'x264'));
    expect(encoders).toEqual(['vaapi', 'x264', 'x264']);
  });

  test('no retry after an intentional abort', async () => {
    const run = vi.fn(async () => { throw new Error('aborted'); });
    const d = deps({ run, aborted: () => true });
    await expect(exportEdit({ mainPath: '/o/b.mp4', webcamPath: null }, ranges, 'h264_vaapi', () => undefined, d)).rejects.toThrow('aborted');
    expect(run).toHaveBeenCalledTimes(1);
  });

  test('refuses an empty selection before touching any file', async () => {
    const d = deps();
    await expect(exportEdit({ mainPath: '/o/b.mp4', webcamPath: null }, [], 'libx264', () => undefined, d)).rejects.toThrow();
    expect(d.run).not.toHaveBeenCalled();
    expect(d.probe).not.toHaveBeenCalled();
  });

  test('an added video goes in the main file only, scaled to the recording size; the webcam keeps the recording parts', async () => {
    const d = deps({ probe: vi.fn(async (p: string) => (p === '/x/intro.mov' ? info(false, 1920, 1080) : info(!p.includes('webcam'), 1281, 721))) });
    const src = { mainPath: '/o/b.mp4', webcamPath: '/o/b_webcam.mp4', clips: { a: '/x/intro.mov' } };
    const r = await exportEdit(src, [{ clipId: 'a', start: 0, end: 3 }, ...ranges], 'libx264', () => undefined, d);
    expect(r.webcamPath).toBe('/o/b_webcam_edited.mp4');
    const [mainCall, camCall] = d.run.mock.calls;
    expect(mainCall[1]).toBe(8);
    const main = mainCall[0].join(' ');
    expect(main).toContain('-i /x/intro.mov -i /o/b.mp4');
    expect(main).toContain('pad=1280:720');
    expect(camCall[1]).toBe(5);
    expect(camCall[0].join(' ')).not.toContain('intro');
  });

  test('no webcam output when the recording itself was removed', async () => {
    const d = deps();
    const src = { mainPath: '/o/b.mp4', webcamPath: '/o/b_webcam.mp4', clips: { a: '/x/intro.mov' } };
    const r = await exportEdit(src, [{ clipId: 'a', start: 0, end: 3 }], 'libx264', () => undefined, d);
    expect(r.webcamPath).toBeNull();
    expect(d.run).toHaveBeenCalledTimes(1);
    expect(d.run.mock.calls[0][0].join(' ')).toContain('pad=320:240'); // still the recording's size
  });

  test('refuses a range of an unknown clip', async () => {
    const d = deps();
    await expect(exportEdit({ mainPath: '/o/b.mp4', webcamPath: null }, [{ clipId: 'zz', start: 0, end: 1 }], 'libx264', () => undefined, d)).rejects.toThrow();
    expect(d.run).not.toHaveBeenCalled();
  });

  test('a piece played before an earlier one is read from its own input, just before the piece; the webcam follows', async () => {
    const d = deps();
    const moved = [{ clipId: 'rec', start: 5, end: 8 }, { clipId: 'rec', start: 2.5, end: 4 }];
    await exportEdit({ mainPath: '/o/b.mp4', webcamPath: '/o/b_webcam.mp4' }, moved, 'libx264', () => undefined, d);
    const [main, cam] = d.run.mock.calls.map((c) => c[0].join(' '));
    expect(main).toContain('-i /o/b.mp4 -ss 1.5 -i /o/b.mp4');
    expect(main).toContain('[1:v]trim=start=1:end=2.5');
    expect(main).not.toContain('pad='); // the recording alone keeps its picture as it is
    expect(cam).toContain('-i /o/b_webcam.mp4 -ss 1.5 -i /o/b_webcam.mp4');
  });

  test('standalone: written in the chosen folder at the size of the first video, no recording involved', async () => {
    const d = deps({ probe: vi.fn(async (p: string) => (p === '/x/2.mp4' ? info(true, 1080, 1920) : info(true))) });
    const src = { mainPath: '/o/none.mp4', webcamPath: null, standalone: true, clips: { a: '/x/1.mp4', b: '/x/2.mp4' } };
    const r = await exportEdit(src, [{ clipId: 'b', start: 0, end: 3 }, { clipId: 'a', start: 0, end: 2 }], 'libx264', () => undefined, d, { name: 'Montage', volume: 100 });
    expect(r).toEqual({ mainPath: '/o/Montage.mp4', webcamPath: null });
    expect(d.run.mock.calls[0][0].join(' ')).toContain('pad=1080:1920');
    expect(d.probe).not.toHaveBeenCalledWith('/o/none.mp4');
    await expect(exportEdit(src, [{ clipId: 'rec', start: 0, end: 1 }], 'libx264', () => undefined, d)).rejects.toThrow();
  });
});
