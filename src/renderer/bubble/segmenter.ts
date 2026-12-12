import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import { MASK_H, MASK_W, OUT_H, OUT_W, coverCrop } from './compositor';
import { personFromBackground } from './blur-math';

export interface Segmenter {
  /**
   * Masque de confiance « personne » (0–1) de MASK_W×MASK_H, dans le cadrage de l'image de sortie
   * (16:9, recadrage « cover »), ou null si indisponible.
   */
  segment(video: HTMLVideoElement, tsMs: number): Float32Array | null;
  /** Libère le modèle (changement de qualité). */
  close(): void;
}

/**
 * `binary` : un seul masque, la personne (selfie_segmenter).
 * `multiclass` : six masques dont le premier est le fond (selfie_multiclass_256x256) ; personne = 1 − fond.
 */
export type SegmenterKind = 'binary' | 'multiclass';

export async function createSegmenter(wasmBase: string, modelPath: string, kind: SegmenterKind = 'binary'): Promise<Segmenter> {
  const fileset = await FilesetResolver.forVisionTasks(wasmBase);
  const make = (delegate: 'GPU' | 'CPU'): Promise<ImageSegmenter> =>
    ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelPath, delegate },
      runningMode: 'VIDEO',
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    });
  let seg: ImageSegmenter;
  try {
    seg = await make('GPU');
    console.info('[bubble] segmentation : délégué GPU');
  } catch (e) {
    console.warn('[bubble] délégué GPU indisponible, repli CPU :', e);
    seg = await make('CPU');
  }
  // Le modèle travaille en 256×256 : on lui donne une image réduite déjà recadrée en 16:9,
  // ce qui rend aussi la relecture du masque (GPU → CPU) quasi gratuite.
  const small = new OffscreenCanvas(MASK_W, MASK_H);
  const sctx = small.getContext('2d');
  if (!sctx) throw new Error('contexte 2D indisponible');
  let lastTs = -1;
  return {
    segment(video, tsMs) {
      if (!video.videoWidth || !video.videoHeight) return null;
      const { sx, sy, sw, sh } = coverCrop(video.videoWidth, video.videoHeight, OUT_W, OUT_H);
      sctx.drawImage(video, sx, sy, sw, sh, 0, 0, MASK_W, MASK_H);
      const ts = Math.max(tsMs, lastTs + 1); // horodatages strictement croissants exigés
      lastTs = ts;
      let out: Float32Array | null = null;
      seg.segmentForVideo(small, ts, (result) => {
        const mask = result.confidenceMasks?.[0];
        // Le masque n'est valide que dans le callback : on en garde une copie.
        if (mask) out = kind === 'multiclass' ? personFromBackground(mask.getAsFloat32Array().slice()) : mask.getAsFloat32Array().slice();
      });
      return out;
    },
    close() { seg.close(); },
  };
}
