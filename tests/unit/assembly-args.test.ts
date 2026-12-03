import { describe, expect, test } from 'vitest';
import {
  blurZoneFilter, buildAssemblyArgs, segmentDurationSec,
  type AssemblyInput, type AssemblySegment,
} from '../../src/main/assembly/args';

const cap = (over: Partial<NonNullable<AssemblySegment['capture']>> = {}): NonNullable<AssemblySegment['capture']> => ({
  path: '/s/capture_0.mkv', hasVideo: true, hasAudio: true, startSec: 1_700_000_000, durationSec: 2, ...over,
});
const seg = (over: Partial<AssemblySegment> = {}): AssemblySegment => ({ capture: cap(), webcam: null, zones: [], ...over });
const input = (over: Partial<AssemblyInput> = {}): AssemblyInput => ({
  kind: 'main', mode: 'fullscreen', captureRect: { x: 0, y: 0, w: 1920, h: 1080 },
  segments: [seg()], encoder: 'libx264', outPath: '/out/x.mp4', ...over,
});

describe('blurZoneFilter', () => {
  test('200x100 zone', () =>
    expect(blurZoneFilter({ x: 0, y: 0, w: 200, h: 100 })).toBe(
      // bloc = max(16, round(100 / 6)) = 17 px
      'scale=12:6:flags=area,scale=200:100:flags=neighbor,boxblur=luma_radius=4:luma_power=1:chroma_radius=2:chroma_power=1',
    ));
  test('the block grows with the zone (large zoomed text stays unreadable), never below 16 px', () => {
    expect(blurZoneFilter({ x: 0, y: 0, w: 60, h: 40 })).toMatch(/^scale=4:3:/);        // 16 px
    expect(blurZoneFilter({ x: 0, y: 0, w: 1200, h: 600 })).toMatch(/^scale=12:6:/);    // 100 px
    const blocks = [50, 100, 200, 400, 800].map((h) => {
      const m = /^scale=(\d+):(\d+):/.exec(blurZoneFilter({ x: 0, y: 0, w: h, h }))!;
      return h / Number(m[2]);
    });
    for (let i = 1; i < blocks.length; i++) expect(blocks[i]).toBeGreaterThanOrEqual(blocks[i - 1]);
  });
  test('8x8 zone keeps a chroma blur', () =>
    expect(blurZoneFilter({ x: 10, y: 10, w: 8, h: 8 })).toMatch(/^scale=1:1:flags=area,scale=8:8:flags=neighbor,.*chroma_radius=2:chroma_power=1$/));
  test('boxblur omitted when chroma radius < 1', () =>
    expect(blurZoneFilter({ x: 0, y: 0, w: 2, h: 40 })).toBe('scale=1:3:flags=area,scale=2:40:flags=neighbor'));
});

describe('segmentDurationSec', () => {
  test('capture duration when capture', () =>
    expect(segmentDurationSec(seg({ webcam: { path: 'w', startSec: 0, durationSec: 9 } }))).toBe(2));
  test('webcam duration without capture', () =>
    expect(segmentDurationSec(seg({ capture: null, webcam: { path: 'w', startSec: 0, durationSec: 9 } }))).toBe(9));
});

describe('buildAssemblyArgs', () => {
  test('two segments are concatenated with audio', () => {
    const a = buildAssemblyArgs(input({ segments: [seg(), seg({ capture: cap({ path: '/s/capture_1.mkv', durationSec: 1 }) })] }));
    const s = a.join(' ');
    expect(s).toContain('-i /s/capture_0.mkv -i /s/capture_1.mkv');
    expect(s).toContain('concat=n=2:v=1:a=1');
    // Origine commune (début du fichier) : pas de remise à zéro par flux, sinon perte de synchro labiale.
    expect(s).toContain('[0:v]fps=30:start_time=0,tpad=stop_mode=clone:stop_duration=2,trim=end=2');
    expect(s).toContain('[1:v]fps=30:start_time=0,tpad=stop_mode=clone:stop_duration=1,trim=end=1');
    expect(s).toContain('[1:a]aresample=async=1:first_pts=0,atrim=end=1,apad=whole_dur=1');
    expect(s).not.toContain('PTS-STARTPTS');
    expect(s).toContain('-c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p');
    expect(s).toContain('-c:a aac -b:a 160k -movflags +faststart -progress pipe:1 -nostats -y /out/x.mp4');
    expect(a.at(-1)).toBe('/out/x.mp4');
  });

  test('zone inside capture is cropped, blurred and overlaid', () => {
    const s = buildAssemblyArgs(input({
      captureRect: { x: 1920, y: 0, w: 1920, h: 1080 },
      segments: [seg({ zones: [{ x: 2020, y: 100, w: 200, h: 100 }] })],
    })).join(' ');
    expect(s).toContain(`split[`);
    expect(s).toContain(`crop=200:100:100:100,${blurZoneFilter({ x: 100, y: 100, w: 200, h: 100 })}[`);
    expect(s).toContain('overlay=100:100');
  });

  test('ignores zones outside capture', () => {
    const s = buildAssemblyArgs(input({
      captureRect: { x: 0, y: 0, w: 1920, h: 1080 },
      segments: [seg({ zones: [{ x: 2100, y: 100, w: 200, h: 100 }] })],
    })).join(' ');
    expect(s).not.toContain('crop');
    expect(s).not.toContain('split');
  });

  test('zones are not applied to webcam video', () => {
    const s = buildAssemblyArgs(input({
      kind: 'webcam',
      segments: [seg({ zones: [{ x: 100, y: 100, w: 200, h: 100 }], webcam: { path: '/s/webcam_0.webm', startSec: 1_700_000_000, durationSec: 2 } })],
    })).join(' ');
    expect(s).not.toContain('crop');
  });

  test('main video scaled to fit 1080p', () =>
    expect(buildAssemblyArgs(input({ captureRect: { x: 0, y: 0, w: 2560, h: 1440 } })).join(' ')).toContain('scale=1920:1080'));

  test('webcam delayed by +0.5 s is padded at the start', () => {
    const a = buildAssemblyArgs(input({
      kind: 'webcam',
      segments: [seg({ webcam: { path: '/s/webcam_0.webm', startSec: 1_700_000_000.5, durationSec: 2, width: 1280, height: 720 } })],
    }));
    const s = a.join(' ');
    expect(s).toContain('-i /s/capture_0.mkv -i /s/webcam_0.webm');
    expect(s).toContain('[1:v]setpts=PTS-STARTPTS,tpad=start_duration=0.5:start_mode=clone,setpts=PTS-STARTPTS');
    expect(s).toContain('scale=1280:720');
    expect(s).toContain('[0:a]aresample=async=1:first_pts=0,atrim=end=2');
  });

  test('webcam started early is trimmed at the start', () => {
    const s = buildAssemblyArgs(input({
      kind: 'webcam',
      segments: [seg({ webcam: { path: '/s/webcam_0.webm', startSec: 1_699_999_999.75, durationSec: 3 } })],
    })).join(' ');
    expect(s).toContain('[1:v]setpts=PTS-STARTPTS,trim=start=0.25,setpts=PTS-STARTPTS');
  });

  test('webcam native size made even', () =>
    expect(buildAssemblyArgs(input({
      kind: 'webcam',
      segments: [seg({ webcam: { path: '/s/w.webm', startSec: 1_700_000_000, durationSec: 2, width: 641, height: 359 } })],
    })).join(' ')).toContain('scale=640:358'));

  test('mode webcam: main video is the webcam, audio from capture', () => {
    const s = buildAssemblyArgs(input({
      mode: 'webcam', captureRect: null,
      segments: [seg({ capture: cap({ hasVideo: false }), webcam: { path: '/s/webcam_0.webm', startSec: 1_700_000_000, durationSec: 2, width: 1280, height: 720 } })],
    })).join(' ');
    expect(s).toContain('[1:v]');
    expect(s).not.toContain('[0:v]');
    expect(s).toContain('[0:a]aresample=async=1:first_pts=0,atrim');
    expect(s).toContain('scale=1280:720');
  });

  test('no audio at all → no audio track', () => {
    const a = buildAssemblyArgs(input({ segments: [seg({ capture: cap({ hasAudio: false }) })] }));
    const s = a.join(' ');
    expect(s).toContain('concat=n=1:v=1:a=0');
    expect(a).not.toContain('-c:a');
    expect(s).not.toContain('anullsrc');
  });

  test('silence for segments without audio when others have it', () => {
    const s = buildAssemblyArgs(input({
      segments: [seg(), seg({ capture: cap({ path: '/s/c1.mkv', hasAudio: false, durationSec: 1.2346 }) })],
    })).join(' ');
    expect(s).toContain('anullsrc=r=48000:cl=stereo,atrim=duration=1.235');
    expect(s).toContain('concat=n=2:v=1:a=1');
  });

  test('VAAPI encoder', () => {
    const s = buildAssemblyArgs(input({ encoder: 'h264_vaapi' })).join(' ');
    expect(s).toContain('h264_vaapi -qp 20');
    expect(s).toContain('-vaapi_device /dev/dri/renderD128');
    expect(s).toContain('format=nv12,hwupload');
    expect(s).not.toContain('libx264');
  });

  test('numbers never use exponent notation', () => {
    const s = buildAssemblyArgs(input({
      kind: 'webcam',
      segments: [seg({ webcam: { path: '/s/w.webm', startSec: 1_700_000_000 + 1e-7, durationSec: 2 } })],
    })).join(' ');
    expect(s).not.toMatch(/\de-\d/);
  });

  test('throws without segments', () => expect(() => buildAssemblyArgs(input({ segments: [] }))).toThrow());
});
