import { blurPx2d } from './blur-math';
/** Sortie par défaut ; en 1080p (Webcam seule) le canvas est plus grand, au même format 16:9. */
export const OUT_W = 1280;
export const OUT_H = 720;
/** Taille du masque de segmentation (même cadrage 16:9 que la sortie). */
export const MASK_W = 320;
export const MASK_H = 180;

/** Zone source (recadrage centré « cover ») pour remplir dstW×dstH sans déformation. */
export function coverCrop(vw: number, vh: number, dstW: number, dstH: number): { sx: number; sy: number; sw: number; sh: number } {
  const scale = Math.max(dstW / vw, dstH / vh);
  const sw = dstW / scale;
  const sh = dstH / scale;
  return { sx: (vw - sw) / 2, sy: (vh - sh) / 2, sw, sh };
}

interface Scratch { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D }
const scratch = (w: number, h: number): Scratch => {
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('contexte 2D indisponible');
  return { canvas, ctx };
};
let maskLayer: Scratch | null = null;
let maskPixels: ImageData | null = null;
let personLayer: Scratch | null = null;

/**
 * Dessine une image dans le canvas. Flou activé : fond flouté puis personne (vidéo
 * découpée par le masque de confiance MASK_W×MASK_H) par-dessus ; sans masque, toute l'image
 * reste floutée (jamais d'arrière-plan net quand le flou est demandé).
 */
export function drawFrame(ctx: CanvasRenderingContext2D, video: HTMLVideoElement, mask: Float32Array | null, blurOn: boolean, strength: number): void {
  const { width: W, height: H } = ctx.canvas;
  const BLUR_PX = blurPx2d(strength) * (H / OUT_H);
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return;
  const { sx, sy, sw, sh } = coverCrop(vw, vh, W, H);
  if (!blurOn) {
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, W, H);
    return;
  }
  // Fond : vidéo floutée, débordant du cadre pour éviter un liseré sombre sur les bords.
  try {
    ctx.filter = `blur(${BLUR_PX}px)`;
    ctx.drawImage(video, sx, sy, sw, sh, -2 * BLUR_PX, -2 * BLUR_PX, W + 4 * BLUR_PX, H + 4 * BLUR_PX);
  } finally {
    ctx.filter = 'none'; // jamais de filtre résiduel sur les images suivantes
  }
  if (!mask || mask.length !== MASK_W * MASK_H) return;

  if (!maskLayer || !maskPixels) {
    maskLayer = scratch(MASK_W, MASK_H);
    maskPixels = new ImageData(MASK_W, MASK_H);
  }
  const px = maskPixels.data;
  for (let i = 0, j = 3; i < mask.length; i++, j += 4) px[j] = mask[i] * 255;
  maskLayer.ctx.putImageData(maskPixels, 0, 0);

  if (personLayer?.canvas.width !== W || personLayer.canvas.height !== H) personLayer = scratch(W, H);
  const p = personLayer.ctx;
  try {
    p.globalCompositeOperation = 'copy';
    p.imageSmoothingQuality = 'high'; // masque agrandi ×4 : bords adoucis
    p.drawImage(maskLayer.canvas, 0, 0, W, H);
    p.globalCompositeOperation = 'source-in';
    p.drawImage(video, sx, sy, sw, sh, 0, 0, W, H);
  } finally {
    p.globalCompositeOperation = 'source-over';
  }
  ctx.drawImage(personLayer.canvas, 0, 0);
}
