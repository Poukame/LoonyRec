import { access, rename, rm } from 'node:fs/promises';
import type { Range } from '../../shared/edit-model';
import type { CaptureEncoder } from '../../shared/types';
import { runAssembly } from '../assembly/run';
import { probeMedia, type MediaInfo } from '../system/ffprobe';
import { buildEditArgs } from './args';

export interface ExportDeps {
  probe(path: string): Promise<MediaInfo>;
  run(args: string[], totalSec: number, onProgress: (ratio: number) => void): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  /** The export was interrupted on purpose (app closing): no software retry. */
  aborted(): boolean;
  /** Called once the temporary files are known, so the caller can delete them if the app quits mid-export. */
  onParts?(parts: string[]): void;
}

const defaultDeps: ExportDeps = {
  probe: probeMedia,
  run: (args, totalSec, onProgress) => runAssembly(args, totalSec, onProgress),
  rename,
  remove: (p) => rm(p, { force: true }),
  exists: (p) => access(p).then(() => true, () => false),
  aborted: () => false,
};

const MAIN_WEIGHT_WITH_WEBCAM = 0.7;

export interface EditedPaths { main: string; webcam: string | null; mainPart: string; webcamPart: string | null }

const stem = (p: string): string => p.replace(/\.mp4$/, '');

/**
 * Output names next to the originals: `<name>_edited.mp4`, then `_edited-2`, `_edited-3`…
 * A number is used only when neither the main nor the webcam output already exists.
 */
export async function editedPaths(
  mainPath: string, webcamPath: string | null, exists: (p: string) => Promise<boolean>,
): Promise<EditedPaths> {
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '_edited' : `_edited-${n}`;
    const main = `${stem(mainPath)}${suffix}.mp4`;
    const webcam = webcamPath ? `${stem(webcamPath)}${suffix}.mp4` : null;
    if (await exists(main) || (webcam !== null && await exists(webcam))) continue;
    return {
      main, webcam,
      mainPart: `${stem(main)}.part.mp4`,
      webcamPart: webcam ? `${stem(webcam)}.part.mp4` : null,
    };
  }
}

/**
 * Writes the edited copy of a finished recording: the main video, then the webcam file with the same
 * ranges (progress weighted 0.7 / 0.3, 1.0 without webcam). ffmpeg writes `.part.mp4` files that are renamed
 * only once everything succeeded; on failure they are removed and the originals are left alone.
 * A failing h264_vaapi encode is retried once in software, which then also serves the next file.
 */
export async function exportEdit(
  src: { mainPath: string; webcamPath: string | null },
  ranges: Range[],
  encoder: CaptureEncoder,
  onProgress: (ratio: number) => void,
  deps: Partial<ExportDeps> = {},
): Promise<{ mainPath: string; webcamPath: string | null }> {
  if (ranges.length === 0) throw new Error('edit: nothing to export');
  const d = { ...defaultDeps, ...deps };
  const paths = await editedPaths(src.mainPath, src.webcamPath, d.exists);
  d.onParts?.(paths.webcamPart ? [paths.mainPart, paths.webcamPart] : [paths.mainPart]);
  const totalSec = ranges.reduce((sum, r) => sum + (r.end - r.start), 0);
  const jobs: Array<{ input: string; part: string }> = [{ input: src.mainPath, part: paths.mainPart }];
  if (src.webcamPath && paths.webcamPart) jobs.push({ input: src.webcamPath, part: paths.webcamPart });
  const wMain = jobs.length > 1 ? MAIN_WEIGHT_WITH_WEBCAM : 1;
  let software = false;

  const encode = async (input: string, outPath: string, hasAudio: boolean, progress: (r: number) => void): Promise<void> => {
    const enc: CaptureEncoder = software ? 'libx264' : encoder;
    try {
      await d.run(buildEditArgs({ input, ranges, hasAudio, encoder: enc, outPath }), totalSec, progress);
    } catch (e) {
      if (enc !== 'h264_vaapi' || d.aborted()) throw e;
      console.warn('[edit] h264_vaapi failed, retrying with libx264:', e);
      software = true;
      await d.remove(outPath).catch(() => undefined);
      await d.run(buildEditArgs({ input, ranges, hasAudio, encoder: 'libx264', outPath }), totalSec, progress);
    }
  };

  try {
    for (const [i, job] of jobs.entries()) {
      const hasAudio = (await d.probe(job.input)).hasAudio;
      const progress = i === 0 ? (r: number) => onProgress(r * wMain) : (r: number) => onProgress(wMain + r * (1 - wMain));
      await encode(job.input, job.part, hasAudio, progress);
    }
    await d.rename(paths.mainPart, paths.main);
    if (paths.webcam && paths.webcamPart) await d.rename(paths.webcamPart, paths.webcam);
  } catch (e) {
    for (const j of jobs) await d.remove(j.part).catch(() => undefined);
    throw e;
  }
  return { mainPath: paths.main, webcamPath: paths.webcam };
}
