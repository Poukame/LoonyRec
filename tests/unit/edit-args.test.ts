import { describe, expect, test } from 'vitest';
import { buildEditArgs } from '../../src/main/edit/args';

type R = Array<{ start: number; end: number }>;
const one = (ranges: R, hasAudio = true, encoder: 'libx264' | 'h264_vaapi' = 'libx264') =>
  ({ sources: [{ path: '/v/in.mp4', hasAudio, ranges }], size: null, encoder, outPath: '/v/out.part.mp4' });
const graphOf = (args: string[]): string => args[args.indexOf('-filter_complex') + 1];

describe('buildEditArgs', () => {
  test('trims each range from the input and concatenates video and audio', () => {
    const args = buildEditArgs(one([{ start: 0, end: 3 }, { start: 6.5, end: 10 }]));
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
    const args = buildEditArgs(one([{ start: 1, end: 2 }, { start: 3, end: 4 }], false));
    const g = graphOf(args);
    expect(g).not.toContain('atrim');
    expect(g).toContain('[v0][v1]concat=n=2:v=1:a=0[vc]');
    expect(args).not.toContain('[ac]');
    expect(args).not.toContain('aac');
  });

  test('vaapi uploads the frames to the device and uses the hardware encoder', () => {
    const args = buildEditArgs(one([{ start: 0, end: 1 }], true, 'h264_vaapi'));
    expect(args).toContain('-vaapi_device');
    expect(graphOf(args)).toContain('[vc]format=nv12,hwupload[vh]');
    expect(args).toContain('h264_vaapi');
    expect(args[args.indexOf('-map') + 1]).toBe('[vh]');
  });

  test('numbers stay plain decimals with at most three digits', () => {
    const g = graphOf(buildEditArgs(one([{ start: 1 / 3, end: 2.0004 }])));
    expect(g).toContain('trim=start=0.333:end=2,');
    expect(g).not.toMatch(/e-/);
  });

  test('refuses an empty range list', () => {
    expect(() => buildEditArgs(one([]))).toThrow();
  });

  test('keeps the progress and faststart flags of the assembly', () => {
    const args = buildEditArgs(one([{ start: 0, end: 1 }]));
    expect(args).toEqual(expect.arrayContaining(['-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', '-y']));
  });

  test('several videos: one input each, scaled with black bars to the output size, a silent one gets silence', () => {
    const args = buildEditArgs({
      sources: [
        { path: '/v/intro.mov', hasAudio: false, ranges: [{ start: 0, end: 2 }] },
        { path: '/v/rec.mp4', hasAudio: true, ranges: [{ start: 1, end: 4 }, { start: 5, end: 6 }] },
      ],
      size: { w: 1280, h: 720 }, encoder: 'libx264', outPath: '/v/out.part.mp4',
    });
    expect(args.filter((a) => a === '-i')).toHaveLength(2);
    expect(args.slice(args.indexOf('-i'), args.indexOf('-i') + 4)).toEqual(['-i', '/v/intro.mov', '-i', '/v/rec.mp4']);
    const g = graphOf(args);
    const fit = 'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p';
    expect(g).toContain(`[0:v]trim=start=0:end=2,setpts=PTS-STARTPTS,${fit}[v0]`);
    expect(g).toContain(`[1:v]trim=start=5:end=6,setpts=PTS-STARTPTS,${fit}[v2]`);
    expect(g).toContain('anullsrc=r=48000:cl=stereo,atrim=duration=2,asetpts=PTS-STARTPTS[a0]');
    expect(g).toContain('[1:a]atrim=start=1:end=4,asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo[a1]');
    expect(g).toContain('[v0][a0][v1][a1][v2][a2]concat=n=3:v=1:a=1[vc][ac]');
  });

  test('several videos, none with sound: no audio track', () => {
    const g = graphOf(buildEditArgs({
      sources: [{ path: '/a', hasAudio: false, ranges: [{ start: 0, end: 1 }] }, { path: '/b', hasAudio: false, ranges: [{ start: 0, end: 1 }] }],
      size: { w: 640, h: 360 }, encoder: 'libx264', outPath: '/o',
    }));
    expect(g).not.toContain('anullsrc');
    expect(g).toContain('[v0][v1]concat=n=2:v=1:a=0[vc]');
  });

  test('volume: applied to the joined sound, limited only when raised, absent at 100 % or without sound', () => {
    const base = one([{ start: 0, end: 1 }]);
    expect(graphOf(buildEditArgs({ ...base, volume: 100 }))).not.toContain('volume=');
    expect(graphOf(buildEditArgs({ ...base, volume: 50 }))).toContain('[vc][am];[am]volume=0.5[ac]');
    expect(graphOf(buildEditArgs({ ...base, volume: 0 }))).toContain('[am]volume=0[ac]');
    expect(graphOf(buildEditArgs({ ...base, volume: 250 }))).toContain('[am]volume=2.5,alimiter=limit=0.891:level=0[ac]');
    expect(graphOf(buildEditArgs({ ...one([{ start: 0, end: 1 }], false), volume: 50 }))).not.toContain('volume=');
  });
});
