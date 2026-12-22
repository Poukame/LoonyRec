import type { CaptureEncoder, Rect } from '../../shared/types';

export interface CaptureArgsInput {
  display: string;
  rect: Rect | null;
  micSource: string | null;
  /** Gain du micro en dB ; 0 = son inchangé. */
  micGainDb: number;
  systemSource: string | null;
  encoder: CaptureEncoder;
  outPath: string;
}

const INPUT_OPTS = ['-thread_queue_size', '1024', '-use_wallclock_as_timestamps', '1'];

/**
 * Gain du micro, puis limiteur à -1 dB (0.891) pour qu'une voix forte ne sature pas. `level=0` coupe
 * la remise à niveau automatique d'alimiter, qui ramènerait les crêtes à 0 dB. Retour en 16 bits
 * (alimiter sort en flottant), sinon le FLAC passerait en 24 bits.
 */
const micGainFilter = (db: number): string => `volume=${db}dB,alimiter=limit=0.891:level=0,aformat=sample_fmts=s16`;

/** Arguments ffmpeg pour un segment (écran et/ou audio). null si rien à capturer. */
export function buildCaptureArgs(i: CaptureArgsInput): string[] | null {
  const audio = [i.micSource, i.systemSource].filter((s): s is string => !!s);
  if (!i.rect && audio.length === 0) return null;

  const args = ['-hide_banner', '-loglevel', 'warning', '-y'];
  if (i.rect && i.encoder === 'h264_vaapi') args.push('-vaapi_device', '/dev/dri/renderD128');

  let inputs = 0;
  if (i.rect) {
    args.push(
      ...INPUT_OPTS, '-f', 'x11grab', '-framerate', '30', '-draw_mouse', '1',
      '-video_size', `${i.rect.w}x${i.rect.h}`, '-i', `${i.display}+${i.rect.x},${i.rect.y}`,
    );
    inputs++;
  }
  const firstAudio = inputs;
  for (const src of audio) {
    args.push(...INPUT_OPTS, '-f', 'pulse', '-i', src);
    inputs++;
  }

  const mixed = audio.length === 2;
  const gain = i.micSource && i.micGainDb !== 0 ? micGainFilter(i.micGainDb) : null;
  if (mixed) {
    const mic = gain ? '[mic]' : `[${firstAudio}:a]`;
    args.push(
      '-filter_complex',
      `${gain ? `[${firstAudio}:a]${gain}[mic];` : ''}${mic}[${firstAudio + 1}:a]amix=inputs=2:duration=longest:normalize=0[m];[m]aresample=async=1[a]`,
    );
  }

  if (i.rect) args.push('-map', '0:v');
  if (audio.length > 0) args.push('-map', mixed ? '[a]' : `${firstAudio}:a`);

  if (i.rect) {
    if (i.encoder === 'h264_vaapi') args.push('-vf', 'format=nv12,hwupload', '-c:v', 'h264_vaapi', '-qp', '18');
    else args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18');
  }
  if (audio.length > 0) {
    args.push('-c:a', 'flac');
    if (!mixed) args.push('-af', `${gain ? `${gain},` : ''}aresample=async=1`);
  }

  args.push('-copyts', i.outPath);
  return args;
}
