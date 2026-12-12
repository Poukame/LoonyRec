/** Intensité du flou d'arrière-plan réglable dans l'accueil : 0 (léger) à 100 (très fort). */
export const BLUR_STRENGTH_MIN = 0;
export const BLUR_STRENGTH_MAX = 100;
export const BLUR_STRENGTH_DEFAULT = 50;

export function isBlurStrength(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= BLUR_STRENGTH_MIN && v <= BLUR_STRENGTH_MAX;
}

/** Ramène n'importe quelle valeur à une intensité valide (défaut si ce n'est pas un nombre). */
export function clampBlurStrength(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return BLUR_STRENGTH_DEFAULT;
  return Math.min(BLUR_STRENGTH_MAX, Math.max(BLUR_STRENGTH_MIN, Math.round(v)));
}

/** Qualité du détourage : standard (modèle léger) ou haute (modèle multiclass, plus précis et plus gourmand). */
export const BLUR_QUALITIES = ['standard', 'high'] as const;
export type BlurQuality = typeof BLUR_QUALITIES[number];
export const BLUR_QUALITY_DEFAULT: BlurQuality = 'standard';
export const isBlurQuality = (v: unknown): v is BlurQuality => (BLUR_QUALITIES as readonly unknown[]).includes(v);
