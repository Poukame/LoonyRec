import { access, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { RECORDING_CLIP, type ClipRange } from '../../shared/edit-model';
import type { EditExportOptions } from '../../shared/home-model';
import { evenRect } from '../../shared/geometry';
import type { CaptureEncoder, Size } from '../../shared/types';
import { runAssembly } from '../assembly/run';
import { probeMedia, type MediaInfo } from '../system/ffprobe';
import { buildEditArgs, type EditSource } from './args';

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
 * With a chosen `name`: `<name>.mp4` and `<name>_webcam.mp4`, then `<name>-2`…
 * A number is used only when neither the main nor the webcam output already exists.
 */
export async function editedPaths(
  mainPath: string, webcamPath: string | null, exists: (p: string) => Promise<boolean>, name: string | null = null,
): Promise<EditedPaths> {
  for (let n = 1; ; n++) {
    const number = n === 1 ? '' : `-${n}`;
    const chosen = name === null ? null : join(dirname(mainPath), `${name}${number}`);
    const main = chosen ? `${chosen}.mp4` : `${stem(mainPath)}_edited${number}.mp4`;
    const webcam = !webcamPath ? null : chosen ? `${chosen}_webcam.mp4` : `${stem(webcamPath)}_edited${number}.mp4`;
    if (await exists(main) || (webcam !== null && await exists(webcam))) continue;
    return {
      main, webcam,
      mainPart: `${stem(main)}.part.mp4`,
      webcamPart: webcam ? `${stem(webcam)}.part.mp4` : null,
    };
  }
}

/** The recording, its webcam file, and the videos added in the editor (clip id → path). */
export interface EditSourceFiles {
  mainPath: string; webcamPath: string | null; clips?: Record<string, string>;
  /** Standalone editor: there is no recording, `mainPath` only says in which folder to write (it is never read). */
  standalone?: boolean;
}

interface Job { part: string; ranges: ClipRange[]; totalSec: number; isWebcam: boolean }

const seconds = (ranges: ClipRange[]): number => ranges.reduce((sum, r) => sum + (r.end - r.start), 0);

/**
 * Writes the edited copy of a finished recording: the main video (recording and added videos, in timeline
 * order), then the webcam file cut on the recording's own ranges (progress weighted 0.7 / 0.3, 1.0 without
 * webcam). ffmpeg writes `.part.mp4` files that are renamed only once everything succeeded; on failure they are
 * removed and the originals are left alone.
 * A failing h264_vaapi encode is retried once in software, which then also serves the next file.
 */
export async function exportEdit(
  src: EditSourceFiles,
  ranges: ClipRange[],
  encoder: CaptureEncoder,
  onProgress: (ratio: number) => void,
  deps: Partial<ExportDeps> = {},
  options: Partial<EditExportOptions> = {},
): Promise<{ mainPath: string; webcamPath: string | null }> {
  if (ranges.length === 0) throw new Error('edit: nothing to export');
  const pathOf = (id: string): string => {
    const p = id !== RECORDING_CLIP ? src.clips?.[id] : src.standalone ? undefined : src.mainPath;
    if (!p) throw new Error(`edit: unknown clip ${id}`);
    return p;
  };
  ranges.forEach((r) => pathOf(r.clipId));
  const d = { ...defaultDeps, ...deps };
  const recRanges = ranges.filter((r) => r.clipId === RECORDING_CLIP);
  const webcamPath = recRanges.length > 0 ? src.webcamPath : null;
  const paths = await editedPaths(src.mainPath, webcamPath, d.exists, options.name ?? null);
  d.onParts?.(paths.webcamPart ? [paths.mainPart, paths.webcamPart] : [paths.mainPart]);
  const jobs: Job[] = [{ part: paths.mainPart, ranges, totalSec: seconds(ranges), isWebcam: false }];
  if (webcamPath && paths.webcamPart) jobs.push({ part: paths.webcamPart, ranges: recRanges, totalSec: seconds(recRanges), isWebcam: true });
  const wMain = jobs.length > 1 ? MAIN_WEIGHT_WITH_WEBCAM : 1;
  let software = false;

  /**
   * Inputs of a job: ranges of a clip that follow each other in it share one input. A piece moved elsewhere gets an
   * input of its own, read from just before the piece: with one input ffmpeg would keep in memory every decoded
   * image between a late piece and an earlier one played after it.
   */
  const sourcesOf = async (job: Job): Promise<{ sources: EditSource[]; size: Size | null }> => {
    const sources: Array<EditSource & { width: number | null; height: number | null }> = [];
    const used = new Set<string>();
    let last: ClipRange | null = null;
    for (const r of job.ranges) {
      if (r.clipId !== last?.clipId || r.start < last.end - 1e-6) {
        const path = job.isWebcam ? webcamPath! : pathOf(r.clipId);
        const info = await d.probe(path);
        const seek = used.has(path) ? Math.max(0, r.start - 1) : 0;
        used.add(path);
        sources.push({ path, hasAudio: info.hasAudio, ranges: [], ...(seek > 0 ? { seek } : {}), width: info.width, height: info.height });
      }
      last = r;
      sources[sources.length - 1].ranges.push({ start: r.start, end: r.end });
    }
    // The recording (or its webcam file) alone is kept as it is; anything else is fitted to the recording's size.
    if (job.ranges.every((r) => r.clipId === RECORDING_CLIP)) return { sources, size: null };
    // Several videos: the output takes the recording's size (or the first video's in the standalone editor).
    const main = src.standalone ? null : await d.probe(src.mainPath).catch(() => null);
    const w = main?.width ?? sources[0].width ?? 1280;
    const h = main?.height ?? sources[0].height ?? 720;
    const even = evenRect({ x: 0, y: 0, w, h });
    return { sources, size: { w: even.w, h: even.h } };
  };

  const encode = async (job: Job, progress: (r: number) => void): Promise<void> => {
    const { sources, size } = await sourcesOf(job);
    const args = (e: CaptureEncoder): string[] => buildEditArgs({ sources, size, volume: options.volume, encoder: e, outPath: job.part });
    const enc: CaptureEncoder = software ? 'libx264' : encoder;
    try {
      await d.run(args(enc), job.totalSec, progress);
    } catch (e) {
      if (enc !== 'h264_vaapi' || d.aborted()) throw e;
      console.warn('[edit] h264_vaapi failed, retrying with libx264:', e);
      software = true;
      await d.remove(job.part).catch(() => undefined);
      await d.run(args('libx264'), job.totalSec, progress);
    }
  };

  try {
    for (const [i, job] of jobs.entries()) {
      const progress = i === 0 ? (r: number) => onProgress(r * wMain) : (r: number) => onProgress(wMain + r * (1 - wMain));
      await encode(job, progress);
    }
    await d.rename(paths.mainPart, paths.main);
    if (paths.webcam && paths.webcamPart) await d.rename(paths.webcamPart, paths.webcam);
  } catch (e) {
    for (const j of jobs) await d.remove(j.part).catch(() => undefined);
    throw e;
  }
  return { mainPath: paths.main, webcamPath: paths.webcam };
}
