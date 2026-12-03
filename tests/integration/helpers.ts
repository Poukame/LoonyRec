import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, type Dirent } from 'node:fs';
import { join } from 'node:path';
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

/**
 * Faux fichier de capture « -copyts » (horodatages d'époque) où vidéo et audio commencent à des
 * instants différents : un flash blanc (vidéo) et un bip (audio) au même instant absolu `at`.
 */
export function makeSyncCapture(
  path: string,
  o: { epoch: number; videoStart: number; audioStart: number; at: number; dur: number },
): void {
  const v = `color=c=black:s=320x240:r=30:d=${o.dur - o.videoStart},` +
    `drawbox=c=white:t=fill:enable='between(t,${o.at - o.videoStart},${o.at - o.videoStart + 0.1})'`;
  const a = `aevalsrc='if(between(t,${o.at - o.audioStart},${o.at - o.audioStart + 0.2}),0.5*sin(2*PI*1000*t),0)'` +
    `:s=48000:d=${o.dur - o.audioStart}`;
  execFileSync('ffmpeg', [...FF, '-itsoffset', String(o.videoStart), '-f', 'lavfi', '-i', v,
    '-itsoffset', String(o.audioStart), '-f', 'lavfi', '-i', a,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'flac',
    '-output_ts_offset', String(o.epoch), path]);
}

/** Instant (s) de la première image dont la luminance moyenne dépasse 128. */
export function flashTime(video: string): number {
  const res = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', video, '-vf',
    'signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-'], { encoding: 'utf8' });
  let t = NaN;
  for (const line of res.stdout.split('\n')) {
    const pts = /pts_time:([\d.]+)/.exec(line);
    if (pts) t = Number(pts[1]);
    const y = /lavfi\.signalstats\.YAVG=([\d.]+)/.exec(line);
    if (y && Number(y[1]) > 128) return t;
  }
  throw new Error('flash introuvable');
}

/** Instant (s) de la fin du premier silence, c.-à-d. le début du bip. */
export function beepTime(media: string): number {
  const res = spawnSync('ffmpeg', ['-hide_banner', '-i', media, '-af', 'silencedetect=n=-30dB:d=0.05',
    '-f', 'null', '-'], { encoding: 'utf8' });
  const m = /silence_end: ([\d.]+)/.exec(res.stderr);
  if (!m) throw new Error(`bip introuvable : ${res.stderr.slice(-500)}`);
  return Number(m[1]);
}

/** Une police TrueType du système pour drawtext, ou null. */
export function findFont(): string | null {
  const preferred = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
  ];
  const hit = preferred.find((p) => existsSync(p));
  if (hit) return hit;
  const walk = (dir: string): string | null => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        const found = walk(p);
        if (found) return found;
      } else if (/\.ttf$/i.test(e.name)) return p;
    }
    return null;
  };
  return walk('/usr/share/fonts');
}

/** Faux fichier de capture : fond blanc, lignes de texte noir de `size` px (14 par défaut) commençant en (x, y). */
export function makeTextCapture(path: string, font: string, lines: string[], at: { x: number; y: number }, size = 14): void {
  const step = Math.round(size * 1.3);
  const draw = lines.map((l, i) =>
    `drawtext=fontfile=${font}:fontsize=${size}:fontcolor=black:x=${at.x}:y=${at.y + i * step}:text='${l}'`);
  execFileSync('ffmpeg', [...FF, '-f', 'lavfi', '-i', ['color=c=white:s=640x360:r=30', ...draw].join(','),
    '-t', '1.5', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path]);
}

/** Faux fichier webcam (VP8, horodatages à partir de 0) avec un flash blanc à `flashAt` s. */
export function makeFlashWebcam(path: string, flashAt: number, dur: number): void {
  execFileSync('ffmpeg', [...FF, '-f', 'lavfi', '-i',
    `color=c=black:s=320x240:r=30:d=${dur},drawbox=c=white:t=fill:enable='between(t,${flashAt},${flashAt + 0.1})'`,
    '-c:v', 'libvpx', '-b:v', '1M', '-deadline', 'realtime', path]);
}
