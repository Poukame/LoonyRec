import { describe, expect, test } from 'vitest';
import { buildCaptureArgs } from '../../src/main/capture/args';

const base = { display: ':0', encoder: 'libx264' as const, outPath: '/s/capture_0.mkv', micGainDb: 0 };

describe('buildCaptureArgs', () => {
  test('screen + mic', () => {
    const a = buildCaptureArgs({ ...base, rect: { x: 0, y: 0, w: 1920, h: 1080 }, micSource: 'mic', systemSource: null })!;
    expect(a.join(' ')).toContain('-use_wallclock_as_timestamps 1 -f x11grab -framerate 30 -draw_mouse 1 -video_size 1920x1080 -i :0+0,0');
    expect(a.join(' ')).toContain('-use_wallclock_as_timestamps 1 -f pulse -i mic');
    expect(a.join(' ')).toContain('-map 0:v -map 1:a');
    expect(a).toContain('-copyts');
    expect(a.at(-1)).toBe('/s/capture_0.mkv');
    expect(a.slice(0, 4)).toEqual(['-hide_banner', '-loglevel', 'warning', '-y']);
    expect(a.join(' ')).toContain('-c:a flac -af aresample=async=1');
  });
  test('mic + system are mixed', () => {
    const a = buildCaptureArgs({ ...base, rect: { x: 0, y: 0, w: 1920, h: 1080 }, micSource: 'mic', systemSource: 'sink.monitor' })!.join(' ');
    expect(a).toContain('amix=inputs=2:duration=longest:normalize=0');
    expect(a).toContain('-map [a]');
  });
  test('mic gain: amplified then limited, before the resync', () => {
    const a = buildCaptureArgs({ ...base, micGainDb: 11, rect: null, micSource: 'mic', systemSource: null })!;
    expect(a[a.indexOf('-af') + 1]).toMatch(/^volume=11dB,alimiter=.*level=0.*,aresample=async=1$/);
  });
  test('mic gain: only the mic is amplified when mixed with the computer audio', () => {
    const a = buildCaptureArgs({ ...base, micGainDb: -6, rect: { x: 0, y: 0, w: 64, h: 64 }, micSource: 'mic', systemSource: 's' })!;
    const g = a[a.indexOf('-filter_complex') + 1];
    expect(g).toMatch(/^\[1:a\]volume=-6dB,[^;]*\[mic\];\[mic\]\[2:a\]amix=/);
    expect(g.match(/volume=/g)).toHaveLength(1);
  });
  test('mic gain: never applied to the computer audio alone', () =>
    expect(buildCaptureArgs({ ...base, micGainDb: 11, rect: null, micSource: null, systemSource: 's' })!.join(' ')).not.toContain('volume='));
  test('zone offset on second display', () =>
    expect(buildCaptureArgs({ ...base, rect: { x: 1980, y: 40, w: 800, h: 600 }, micSource: null, systemSource: null })!.join(' '))
      .toContain('-video_size 800x600 -i :0+1980,40'));
  test('audio only (webcam mode)', () => {
    const a = buildCaptureArgs({ ...base, rect: null, micSource: 'mic', systemSource: null })!.join(' ');
    expect(a).not.toContain('x11grab');
    expect(a).toContain('-map 0:a');
  });
  test('nothing to capture', () =>
    expect(buildCaptureArgs({ ...base, rect: null, micSource: null, systemSource: null })).toBeNull());
  test('x264 settings', () =>
    expect(buildCaptureArgs({ ...base, rect: { x: 0, y: 0, w: 640, h: 480 }, micSource: null, systemSource: null })!.join(' '))
      .toContain('-c:v libx264 -preset ultrafast -crf 18'));
  test('vaapi settings', () => {
    const a = buildCaptureArgs({ ...base, encoder: 'h264_vaapi', rect: { x: 0, y: 0, w: 640, h: 480 }, micSource: null, systemSource: null })!.join(' ');
    expect(a).toContain('-vaapi_device /dev/dri/renderD128');
    expect(a).toContain('-vf format=nv12,hwupload -c:v h264_vaapi -qp 18');
  });
  test('thread_queue_size before every input', () => {
    const a = buildCaptureArgs({ ...base, rect: { x: 0, y: 0, w: 64, h: 64 }, micSource: 'm', systemSource: 's' })!;
    const idx = a.reduce<number[]>((r, v, i) => (v === '-i' ? [...r, i] : r), []);
    expect(idx).toHaveLength(3);
    let prev = -1;
    for (const i of idx) {
      const q = a.indexOf('-thread_queue_size', prev + 1);
      expect(q).toBeGreaterThan(prev);
      expect(q).toBeLessThan(i);
      prev = i;
    }
    expect(a.filter((v) => v === '-thread_queue_size')).toHaveLength(3);
  });
});
