import { ffmpegHead, ffmpegTail, num } from '../assembly/args';
import type { Range } from '../../shared/edit-model';
import type { CaptureEncoder, Size } from '../../shared/types';

/** One input file and the ranges to keep from it, in order. `seek`: start reading there (seconds) instead of at the beginning. */
export interface EditSource { path: string; hasAudio: boolean; ranges: Range[]; seek?: number }

export interface EditInput {
  /** Inputs in timeline order. */
  sources: EditSource[];
  /**
   * Output size when videos of different sources are joined: each piece is scaled to fit inside it without
   * distortion (black bars), at 30 fps, with 48 kHz stereo sound (silence for a source without sound).
   * null: a single source, kept as it is.
   */
  size: Size | null;
  /** Volume of the sound, in percent (default 100: unchanged). */
  volume?: number;
  encoder: CaptureEncoder;
  outPath: string;
}

const fitTo = ({ w, h }: Size): string =>
  `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p`;
/** Volume change; when raised, peaks are held at -1 dB so they do not clip (same limiter as the microphone gain). */
const volumeFilter = (percent: number): string =>
  `volume=${num(percent / 100)}${percent > 100 ? ',alimiter=limit=0.891:level=0' : ''}`;
const AUDIO_FORMAT = 'aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo';

/**
 * ffmpeg arguments that keep only the given ranges of the sources: each range is trimmed (frame accurate,
 * re-encoded), reset to start at 0, and all pieces are concatenated in order. Audio is cut on the same ranges
 * so it stays in sync.
 */
export function buildEditArgs(i: EditInput): string[] {
  const total = i.sources.reduce((n, s) => n + s.ranges.length, 0);
  if (total === 0) throw new Error('edit: no range to keep');
  const vaapi = i.encoder === 'h264_vaapi';
  const args = ffmpegHead(vaapi);
  i.sources.forEach((s) => args.push(...(s.seek ? ['-ss', num(s.seek)] : []), '-i', s.path));
  const withAudio = i.sources.some((s) => s.hasAudio);
  const graph: string[] = [];
  const concatIn: string[] = [];
  let n = 0;
  i.sources.forEach((src, k) => {
    const seek = src.seek ?? 0; // times restart from 0 where the reading starts
    for (const r of src.ranges) {
      const span = `start=${num(r.start - seek)}:end=${num(r.end - seek)}`;
      graph.push(`[${k}:v]trim=${span},setpts=PTS-STARTPTS${i.size ? `,${fitTo(i.size)}` : ''}[v${n}]`);
      concatIn.push(`[v${n}]`);
      if (withAudio) {
        graph.push(src.hasAudio
          ? `[${k}:a]atrim=${span},asetpts=PTS-STARTPTS${i.size ? `,${AUDIO_FORMAT}` : ''}[a${n}]`
          : `anullsrc=r=48000:cl=stereo,atrim=duration=${num(r.end - r.start)},asetpts=PTS-STARTPTS[a${n}]`);
        concatIn.push(`[a${n}]`);
      }
      n++;
    }
  });
  const volume = i.volume ?? 100;
  const adjust = withAudio && volume !== 100;
  graph.push(`${concatIn.join('')}concat=n=${n}:v=1:a=${withAudio ? 1 : 0}[vc]${withAudio ? (adjust ? '[am]' : '[ac]') : ''}`);
  if (adjust) graph.push(`[am]${volumeFilter(volume)}[ac]`);
  args.push(...ffmpegTail(graph, { vaapi, withAudio, outPath: i.outPath }));
  return args;
}
