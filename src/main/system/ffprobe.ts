import { run } from './exec';

export interface MediaInfo {
  durationSec: number; startSec: number; hasVideo: boolean; hasAudio: boolean;
  /** Size as displayed: a phone video filmed upright is taller than wide, even when stored on its side. */
  width: number | null; height: number | null;
}

interface Probe {
  format?: { duration?: string; start_time?: string };
  streams?: { codec_type?: string; width?: number; height?: number; side_data_list?: { rotation?: number }[] }[];
}

export async function probeMedia(path: string): Promise<MediaInfo> {
  const out = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path], 30_000);
  const p = JSON.parse(out) as Probe;
  if (!p.format || !p.streams) throw new Error(`ffprobe: fichier illisible (${path})`);
  const video = p.streams.find((s) => s.codec_type === 'video');
  const rawDuration = Number(p.format.duration);
  const startSec = Number(p.format.start_time ?? 0) || 0;
  // Un mkv écrit avec -copyts (timestamps d'époque) déclare une durée = date de fin absolue : on retire le début.
  const duration = startSec > 1e9 && rawDuration >= startSec ? rawDuration - startSec : rawDuration;
  const rotation = video?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0;
  const [width, height] = Math.abs(rotation) % 180 === 90 ? [video?.height, video?.width] : [video?.width, video?.height];
  return {
    durationSec: Number.isFinite(duration) ? duration : 0,
    startSec,
    hasVideo: !!video,
    hasAudio: p.streams.some((s) => s.codec_type === 'audio'),
    width: width ?? null,
    height: height ?? null,
  };
}
