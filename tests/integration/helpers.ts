import { execFileSync, spawnSync } from 'node:child_process';
import type { Rect } from '../../src/shared/types';

const FF = ['-hide_banner', '-loglevel', 'error', '-y'];

/** Faux fichier de capture : testsrc2 (+ sine) → H.264 + FLAC en .mkv. */
export function makeCapture(path: string, o: { w: number; h: number; dur: number; audio?: boolean }): void {
  const args = [...FF, '-f', 'lavfi', '-i', `testsrc2=s=${o.w}x${o.h}:r=30`];
  if (o.audio !== false) args.push('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000');
  args.push('-t', String(o.dur), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p');
  if (o.audio !== false) args.push('-c:a', 'flac');
  args.push(path);
  execFileSync('ffmpeg', args);
}

/** Faux fichier webcam : testsrc2 → VP8 en .webm, sans audio (comme MediaRecorder). */
export function makeWebcam(path: string, o: { w: number; h: number; dur: number }): void {
  execFileSync('ffmpeg', [...FF, '-f', 'lavfi', '-i', `testsrc2=s=${o.w}x${o.h}:r=30`, '-t', String(o.dur),
    '-c:v', 'libvpx', '-b:v', '1M', '-deadline', 'realtime', path]);
}

/** Extrait l'image à t secondes en PNG. */
export function frameAt(video: string, t: number, png: string): void {
  execFileSync('ffmpeg', [...FF, '-ss', String(t), '-i', video, '-frames:v', '1', png]);
}

/** PSNR moyen (dB, moyenne R/G/B des PNG) entre deux images sur un même crop ; Infinity si identiques. */
export function psnr(a: string, b: string, r: Rect): number {
  const crop = `crop=${r.w}:${r.h}:${r.x}:${r.y}`;
  const res = spawnSync('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-lavfi',
    `[0:v]${crop}[a];[1:v]${crop}[b];[a][b]psnr`, '-f', 'null', '-'], { encoding: 'utf8' });
  const m = /average:(inf|[\d.]+)/.exec(res.stderr);
  if (!m) throw new Error(`psnr introuvable : ${res.stderr.slice(-500)}`);
  return m[1] === 'inf' ? Infinity : Number(m[1]);
}
