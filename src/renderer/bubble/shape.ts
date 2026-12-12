import type { BubbleShape } from '../../shared/bubble-look';

/** Exposant de la superellipse du squircle (2 = ellipse, plus grand = plus carré). */
const SQUIRCLE_N = 5;
const SQUIRCLE_POINTS = 96;
/** Rayon des coins des rectangles (portrait, paysage), en fraction du plus petit côté. */
const PORTRAIT_RADIUS = 0.1;

const f = (v: number): string => String(Math.round(v * 100) / 100);

/**
 * Contour de la bulle (chemin SVG fermé, en px, dans le rectangle `w×h`) : sert à la fois de
 * découpe de la bulle (`clip-path`) et de tracé du contour coloré.
 */
export function shapePath(shape: BubbleShape, w: number, h: number): string {
  if (w <= 0 || h <= 0) return 'M0 0Z';
  if (shape === 'cutout') return `M0 0H${f(w)}V${f(h)}H0Z`; // pas de découpe : la transparence vient du masque
  if (shape === 'portrait' || shape === 'landscape') {
    const r = Math.min(w, h) * PORTRAIT_RADIUS;
    return `M${f(r)} 0H${f(w - r)}A${f(r)} ${f(r)} 0 0 1 ${f(w)} ${f(r)}V${f(h - r)}`
      + `A${f(r)} ${f(r)} 0 0 1 ${f(w - r)} ${f(h)}H${f(r)}A${f(r)} ${f(r)} 0 0 1 0 ${f(h - r)}`
      + `V${f(r)}A${f(r)} ${f(r)} 0 0 1 ${f(r)} 0Z`;
  }
  const a = w / 2;
  const b = h / 2;
  if (shape === 'circle') {
    return `M${f(a)} 0A${f(a)} ${f(b)} 0 1 1 ${f(a)} ${f(h)}A${f(a)} ${f(b)} 0 1 1 ${f(a)} 0Z`;
  }
  const e = 2 / SQUIRCLE_N;
  const pts: string[] = [];
  for (let i = 0; i < SQUIRCLE_POINTS; i++) {
    const t = (i / SQUIRCLE_POINTS) * 2 * Math.PI;
    const c = Math.cos(t);
    const s = Math.sin(t);
    pts.push(`${f(a + a * Math.sign(c) * Math.abs(c) ** e)} ${f(b + b * Math.sign(s) * Math.abs(s) ** e)}`);
  }
  return `M${pts.join('L')}Z`;
}
