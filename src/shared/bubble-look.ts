/** Apparence de la bulle caméra : forme et contour coloré (filmés avec la bulle, pas dans le fichier webcam séparé). */
/** `cutout` : personne détourée sur fond transparent (fenêtre 16:9, sans contour). */
export const BUBBLE_SHAPES = ['circle', 'portrait', 'landscape', 'squircle', 'cutout'] as const;
export type BubbleShape = typeof BUBBLE_SHAPES[number];
export interface BubbleBorder { color: string; width: number }
export interface BubbleLook { shape: BubbleShape; border: BubbleBorder }

export const BORDER_WIDTH_MIN = 0;
export const BORDER_WIDTH_MAX = 16;
export const BUBBLE_SHAPE_DEFAULT: BubbleShape = 'circle';
export const BUBBLE_BORDER_DEFAULT: BubbleBorder = { color: '#ffffff', width: 0 };

export const isBubbleShape = (v: unknown): v is BubbleShape => (BUBBLE_SHAPES as readonly unknown[]).includes(v);
export const isBorderColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
export const isBorderWidth = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= BORDER_WIDTH_MIN && v <= BORDER_WIDTH_MAX;

/** Ramène n'importe quelle valeur à une épaisseur valide (0 si ce n'est pas un nombre). */
export function clampBorderWidth(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return BUBBLE_BORDER_DEFAULT.width;
  return Math.min(BORDER_WIDTH_MAX, Math.max(BORDER_WIDTH_MIN, Math.round(v)));
}

/** Contour lu d'une source non fiable ; chaque champ invalide retombe sur sa valeur par défaut. */
export function parseBubbleBorder(v: unknown): BubbleBorder {
  const o = typeof v === 'object' && v !== null ? v as Record<string, unknown> : {};
  return {
    color: isBorderColor(o['color']) ? o['color'].toLowerCase() : BUBBLE_BORDER_DEFAULT.color,
    width: clampBorderWidth(o['width']),
  };
}

/** Look lu d'une source non fiable (renderer de l'accueil). */
export function parseBubbleLook(v: unknown): BubbleLook {
  const o = typeof v === 'object' && v !== null ? v as Record<string, unknown> : {};
  return {
    shape: isBubbleShape(o['shape']) ? o['shape'] : BUBBLE_SHAPE_DEFAULT,
    border: parseBubbleBorder(o['border']),
  };
}

/**
 * La bulle laisse passer les clics : masquée, ou détourée pendant l'enregistrement (sa fenêtre
 * rectangulaire, transparente autour de la personne, bloquerait sinon les clics sur l'appli filmée).
 */
export function clickThrough(s: { concealed: boolean; shape: BubbleShape; recording: boolean }): boolean {
  return s.concealed || (s.shape === 'cutout' && s.recording);
}
