import type { CaptureEncoder } from '../../shared/types';
import { run } from './exec';

export async function detectEncoder(): Promise<CaptureEncoder> {
  try {
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-vaapi_device', '/dev/dri/renderD128',
      '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30', '-frames:v', '1',
      '-vf', 'format=nv12,hwupload', '-c:v', 'h264_vaapi', '-f', 'null', '-'], 10_000);
    return 'h264_vaapi';
  } catch {
    return 'libx264';
  }
}
