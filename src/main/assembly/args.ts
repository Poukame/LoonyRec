import { evenRect, fitWithin1080, toLocalRect } from '../../shared/geometry';
import type { CaptureEncoder, CaptureMode, Rect, Size } from '../../shared/types';

export interface AssemblySegment {
  capture: { path: string; hasVideo: boolean; hasAudio: boolean; startSec: number; durationSec: number } | null;
  /** width/height : taille native sondée (sert à la taille de sortie webcam ; 1280×720 si inconnue). */
  webcam: { path: string; startSec: number; durationSec: number; width?: number | null; height?: number | null } | null;
  zones: Rect[]; // coordonnées écran
}

export interface AssemblyInput {
  kind: 'main' | 'webcam';
  mode: CaptureMode;
  captureRect: Rect | null;
  segments: AssemblySegment[];
  encoder: CaptureEncoder;
  outPath: string;
}

const WEBCAM_DEFAULT: Size = { w: 1280, h: 720 };

/** Nombre pour une chaîne de filtres : au plus 3 décimales, jamais de notation exponentielle. */
export const num = (v: number): string => String(Number(v.toFixed(3)));

/**
 * Pixellisation puis flou : appliqué au crop de la zone (yuv420p). Le bloc grandit avec la zone
 * (au moins 16 px, environ un sixième du petit côté) : un texte agrandi reste illisible.
 */
export function blurZoneFilter(local: Rect): string {
  const { w, h } = local;
  const block = Math.max(16, Math.round(Math.min(w, h) / 6));
  const parts = [
    `scale=${Math.ceil(w / block)}:${Math.ceil(h / block)}:flags=area`,
    `scale=${w}:${h}:flags=neighbor`,
  ];
  const r = Math.min(4, Math.floor(Math.min(w, h) / 2));
  const c = Math.floor(r / 2); // le plan chroma yuv420p est moitié moins grand
  if (c >= 1) parts.push(`boxblur=luma_radius=${r}:luma_power=1:chroma_radius=${c}:chroma_power=1`);
  return parts.join(',');
}

export function segmentDurationSec(s: AssemblySegment): number {
  if (s.capture) return s.capture.durationSec;
  return s.webcam ? s.webcam.durationSec : 0;
}

function webcamSize(segments: AssemblySegment[]): Size {
  const cam = segments.find((s) => s.webcam?.width && s.webcam?.height)?.webcam;
  if (!cam) return WEBCAM_DEFAULT;
  const r = evenRect({ x: 0, y: 0, w: cam.width!, h: cam.height! });
  return { w: r.w, h: r.h };
}

/** Start of every ffmpeg command: quiet logs, plus the VAAPI device when encoding in hardware. */
export function ffmpegHead(vaapi: boolean): string[] {
  const args = ['-hide_banner', '-loglevel', 'error'];
  if (vaapi) args.push('-vaapi_device', '/dev/dri/renderD128');
  return args;
}

/**
 * End of every ffmpeg command: expects the graph to end on `[vc]` (and `[ac]` when `withAudio`);
 * adds the hardware upload when needed, then the mappings, encoder, audio codec and output flags.
 */
export function ffmpegTail(graph: string[], o: { vaapi: boolean; withAudio: boolean; outPath: string }): string[] {
  const g = [...graph];
  let vOut = 'vc';
  if (o.vaapi) {
    g.push('[vc]format=nv12,hwupload[vh]');
    vOut = 'vh';
  }
  const args = ['-filter_complex', g.join(';'), '-map', `[${vOut}]`];
  if (o.withAudio) args.push('-map', '[ac]');
  if (o.vaapi) args.push('-c:v', 'h264_vaapi', '-qp', '20');
  else args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p');
  if (o.withAudio) args.push('-c:a', 'aac', '-b:a', '160k');
  args.push('-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', '-y', o.outPath);
  return args;
}

export function buildAssemblyArgs(i: AssemblyInput): string[] {
  if (i.segments.length === 0) throw new Error('assemblage : aucun segment à assembler');
  const screen = i.kind === 'main' && i.mode !== 'webcam';
  if (screen && !i.captureRect) throw new Error('assemblage : rectangle de capture manquant');
  const size = screen ? fitWithin1080(i.captureRect!.w, i.captureRect!.h) : webcamSize(i.segments);
  const scale = `scale=${size.w}:${size.h},setsar=1`;
  const vaapi = i.encoder === 'h264_vaapi';

  const args = ffmpegHead(vaapi);

  let next = 0;
  const idx = i.segments.map((s) => {
    const cap = s.capture ? (args.push('-i', s.capture.path), next++) : null;
    const cam = s.webcam ? (args.push('-i', s.webcam.path), next++) : null;
    return { cap, cam };
  });

  const withAudio = i.segments.some((s) => s.capture?.hasAudio);
  const graph: string[] = [];
  const concatIn: string[] = [];

  i.segments.forEach((s, si) => {
    const D = num(segmentDurationSec(s));
    const { cap, cam } = idx[si];
    const v = `v${si}`;

    if (screen && s.capture?.hasVideo && cap !== null) {
      let cur = `s${si}`;
      // Sans -copyts, ffmpeg recale l'entrée sur le début du fichier (flux le plus précoce) : on coupe
      // sur cette origine commune (et non sur la première image du flux) pour garder la synchro A/V.
      graph.push(`[${cap}:v]fps=30:start_time=0,tpad=stop_mode=clone:stop_duration=${D},trim=end=${D}[${cur}]`);
      s.zones.forEach((zone, zi) => {
        const l = toLocalRect(zone, i.captureRect!);
        if (!l) return;
        const t = `${si}_${zi}`;
        graph.push(
          `[${cur}]split[b${t}][z${t}];` +
          `[z${t}]crop=${l.w}:${l.h}:${l.x}:${l.y},${blurZoneFilter(l)}[zb${t}];` +
          `[b${t}][zb${t}]overlay=${l.x}:${l.y}[o${t}]`,
        );
        cur = `o${t}`;
      });
      graph.push(`[${cur}]${scale}[${v}]`);
    } else if (!screen && s.webcam && cam !== null) {
      const offset = s.capture ? Number((s.webcam.startSec - s.capture.startSec).toFixed(3)) : 0;
      const align =
        offset > 0 ? `tpad=start_duration=${num(offset)}:start_mode=clone,`
        : offset < 0 ? `trim=start=${num(-offset)},`
        : '';
      graph.push(
        `[${cam}:v]setpts=PTS-STARTPTS,${align}setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${D},` +
        `trim=duration=${D},setpts=PTS-STARTPTS,fps=30,${scale}[${v}]`,
      );
    } else {
      // Pas de vidéo pour ce segment (fichier manquant) : image noire de la bonne durée.
      graph.push(`color=c=black:s=${size.w}x${size.h}:r=30,trim=duration=${D},setpts=PTS-STARTPTS,setsar=1[${v}]`);
    }
    concatIn.push(`[${v}]`);

    if (withAudio) {
      const a = `a${si}`;
      if (s.capture?.hasAudio && cap !== null) {
        graph.push(
          `[${cap}:a]aresample=async=1:first_pts=0,atrim=end=${D},apad=whole_dur=${D},` +
          `aformat=sample_rates=48000:channel_layouts=stereo[${a}]`,
        );
      } else {
        graph.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${D}[${a}]`);
      }
      concatIn.push(`[${a}]`);
    }
  });

  const n = i.segments.length;
  graph.push(`${concatIn.join('')}concat=n=${n}:v=1:a=${withAudio ? 1 : 0}[vc]${withAudio ? '[ac]' : ''}`);
  args.push(...ffmpegTail(graph, { vaapi, withAudio, outPath: i.outPath }));
  return args;
}
