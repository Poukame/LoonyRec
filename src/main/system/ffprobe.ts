import { run } from './exec';

export interface MediaInfo {
  durationSec: number; startSec: number; hasVideo: boolean; hasAudio: boolean;
  width: number | null; height: number | null;
}

interface Probe {
  format?: { duration?: string; start_time?: string };
  streams?: { codec_type?: string; width?: number; height?: number }[];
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
  return {
    durationSec: Number.isFinite(duration) ? duration : 0,
    startSec,
    hasVideo: !!video,
    hasAudio: p.streams.some((s) => s.codec_type === 'audio'),
    width: video?.width ?? null,
    height: video?.height ?? null,
  };
}
