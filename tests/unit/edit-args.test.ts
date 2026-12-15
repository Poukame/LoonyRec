import { describe, expect, test } from 'vitest';
import { buildEditArgs } from '../../src/main/edit/args';

const base = { input: '/v/in.mp4', hasAudio: true, encoder: 'libx264' as const, outPath: '/v/out.part.mp4' };
const graphOf = (args: string[]): string => args[args.indexOf('-filter_complex') + 1];

describe('buildEditArgs', () => {
  test('trims each range from the input and concatenates video and audio', () => {
    const args = buildEditArgs({ ...base, ranges: [{ start: 0, end: 3 }, { start: 6.5, end: 10 }] });
    expect(args.slice(args.indexOf('-i'), args.indexOf('-i') + 2)).toEqual(['-i', '/v/in.mp4']);
    const g = graphOf(args);
    expect(g).toContain('[0:v]trim=start=0:end=3,setpts=PTS-STARTPTS[v0]');
    expect(g).toContain('[0:v]trim=start=6.5:end=10,setpts=PTS-STARTPTS[v1]');
    expect(g).toContain('[0:a]atrim=start=6.5:end=10,asetpts=PTS-STARTPTS[a1]');
    expect(g).toContain('[v0][a0][v1][a1]concat=n=2:v=1:a=1[vc][ac]');
    expect(args).toContain('[ac]');
    expect(args.slice(-1)).toEqual(['/v/out.part.mp4']);
    expect(args).toContain('libx264');
    expect(args).toContain('aac');
  });

  test('a video without audio has no audio chain', () => {
    const args = buildEditArgs({ ...base, hasAudio: false, ranges: [{ start: 1, end: 2 }, { start: 3, end: 4 }] });
    const g = graphOf(args);
    expect(g).not.toContain('atrim');
    expect(g).toContain('[v0][v1]concat=n=2:v=1:a=0[vc]');
    expect(args).not.toContain('[ac]');
    expect(args).not.toContain('aac');
  });

  test('vaapi uploads the frames to the device and uses the hardware encoder', () => {
    const args = buildEditArgs({ ...base, encoder: 'h264_vaapi', ranges: [{ start: 0, end: 1 }] });
    expect(args).toContain('-vaapi_device');
    expect(graphOf(args)).toContain('[vc]format=nv12,hwupload[vh]');
    expect(args).toContain('h264_vaapi');
    expect(args[args.indexOf('-map') + 1]).toBe('[vh]');
  });

  test('numbers stay plain decimals with at most three digits', () => {
    const g = graphOf(buildEditArgs({ ...base, ranges: [{ start: 1 / 3, end: 2.0004 }] }));
    expect(g).toContain('trim=start=0.333:end=2,');
    expect(g).not.toMatch(/e-/);
  });

  test('refuses an empty range list', () => {
    expect(() => buildEditArgs({ ...base, ranges: [] })).toThrow();
  });

  test('keeps the progress and faststart flags of the assembly', () => {
    const args = buildEditArgs({ ...base, ranges: [{ start: 0, end: 1 }] });
    expect(args).toEqual(expect.arrayContaining(['-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', '-y']));
  });
});
