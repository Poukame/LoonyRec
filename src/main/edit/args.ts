import { ffmpegHead, ffmpegTail, num } from '../assembly/args';
import type { Range } from '../../shared/edit-model';
import type { CaptureEncoder } from '../../shared/types';

export interface EditInput {
  input: string;
  /** Ranges to keep, in order (seconds, within the input). */
  ranges: Range[];
  hasAudio: boolean;
  encoder: CaptureEncoder;
  outPath: string;
}

/**
 * ffmpeg arguments that keep only `ranges` of `input`: each range is trimmed (frame accurate, re-encoded),
 * reset to start at 0, and the pieces are concatenated. Audio is cut on the same ranges so it stays in sync.
 */
export function buildEditArgs(i: EditInput): string[] {
  if (i.ranges.length === 0) throw new Error('edit: no range to keep');
  const vaapi = i.encoder === 'h264_vaapi';
  const args = [...ffmpegHead(vaapi), '-i', i.input];
  const graph: string[] = [];
  const concatIn: string[] = [];
  i.ranges.forEach((r, n) => {
    const span = `start=${num(r.start)}:end=${num(r.end)}`;
    graph.push(`[0:v]trim=${span},setpts=PTS-STARTPTS[v${n}]`);
    concatIn.push(`[v${n}]`);
    if (i.hasAudio) {
      graph.push(`[0:a]atrim=${span},asetpts=PTS-STARTPTS[a${n}]`);
      concatIn.push(`[a${n}]`);
    }
  });
  graph.push(`${concatIn.join('')}concat=n=${i.ranges.length}:v=1:a=${i.hasAudio ? 1 : 0}[vc]${i.hasAudio ? '[ac]' : ''}`);
  args.push(...ffmpegTail(graph, { vaapi, withAudio: i.hasAudio, outPath: i.outPath }));
  return args;
}
