import { existsSync } from 'node:fs';
import { extname, join } from 'node:path';
import { run } from '../system/exec';
import type { MediaInfo } from '../system/ffprobe';
import type { JournalSegment, SessionJournal } from '../session/store';
import type { AssemblyInput, AssemblySegment } from './args';

type Probe = (p: string) => Promise<MediaInfo>;
export type Remux = (input: string, output: string) => Promise<void>;

/**
 * Réécrit le conteneur (sans réencodage) d'un fichier tronqué par un crash, pour retrouver sa durée.
 * -copyts conserve les horodatages d'époque (alignement webcam).
 */
export const remuxCopy: Remux = async (input, output) => {
  await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-c', 'copy', '-copyts', output], 120_000);
};

/** `capture_0.mkv` → `capture_0.fixed.mkv` */
const fixedPath = (p: string): string => {
  const ext = extname(p);
  return `${p.slice(0, p.length - ext.length)}.fixed${ext}`;
};

/** Sonde un fichier ; null s'il est absent, illisible, sans flux ou sans durée même après remux. */
async function readable(path: string, probe: Probe, remux: Remux): Promise<{ path: string; info: MediaInfo } | null> {
  if (!existsSync(path)) return null;
  let info: MediaInfo;
  try {
    info = await probe(path);
  } catch {
    return null;
  }
  if (!info.hasVideo && !info.hasAudio) return null;
  if (info.durationSec > 0) return { path, info };
  const fixed = fixedPath(path);
  try {
    await remux(path, fixed);
    const again = await probe(fixed);
    if ((again.hasVideo || again.hasAudio) && again.durationSec > 0) return { path: fixed, info: again };
  } catch { /* remux ou sonde impossible : fichier illisible */ }
  return null;
}

async function toSegment(s: JournalSegment, dir: string, probe: Probe, remux: Remux): Promise<AssemblySegment | null> {
  const cap = s.captureFile ? await readable(join(dir, s.captureFile), probe, remux) : null;
  const camFile = s.webcamFile ? await readable(join(dir, s.webcamFile), probe, remux) : null;
  const cam = camFile?.info.hasVideo ? camFile : null;
  if (!cap && !cam) return null;

  const webcamStart = s.webcamStartEpochMs != null ? s.webcamStartEpochMs / 1000 : null;
  let captureStart = 0;
  if (cap) {
    if (cap.info.startSec > 1e9) captureStart = cap.info.startSec;
    else if (s.captureSpawnEpochMs != null) captureStart = s.captureSpawnEpochMs / 1000;
    else captureStart = webcamStart ?? 0;
  }
  return {
    capture: cap && {
      path: cap.path, hasVideo: cap.info.hasVideo, hasAudio: cap.info.hasAudio,
      startSec: captureStart, durationSec: cap.info.durationSec,
    },
    webcam: cam && {
      path: cam.path, startSec: webcamStart ?? captureStart, durationSec: cam.info.durationSec,
      width: cam.info.width, height: cam.info.height,
    },
    zones: s.zones,
  };
}

export async function toAssemblyInputs(
  j: SessionJournal,
  dir: string,
  probe: Probe,
  remux: Remux = remuxCopy,
): Promise<{ main: AssemblyInput; webcam: AssemblyInput | null }> {
  const segments: AssemblySegment[] = [];
  for (const s of j.segments) {
    const seg = await toSegment(s, dir, probe, remux);
    if (seg) segments.push(seg);
  }
  const common = { mode: j.mode, captureRect: j.captureRect, segments, encoder: j.encoder };
  const main: AssemblyInput = { ...common, kind: 'main', outPath: `${j.outputBase}.mp4` };
  const webcam: AssemblyInput | null =
    j.hasWebcam && j.mode !== 'webcam' && segments.some((s) => s.webcam)
      ? { ...common, kind: 'webcam', outPath: `${j.outputBase}_webcam.mp4` }
      : null;
  return { main, webcam };
}
