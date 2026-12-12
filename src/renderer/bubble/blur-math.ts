/** Paramètres et calculs purs du flou d'arrière-plan (testables hors WebGL). */

/** Rayon maximal (en texels, au quart de la résolution de sortie) du flou gaussien du fond. */
export const BG_RADIUS = 18;

/**
 * Écart-type du flou du fond (texels au quart de résolution) selon l'intensité 0–100 :
 * 1 (léger) → 9 (très fort) ; 50 donne 5, le réglage d'origine.
 */
export function bgSigma(strength: number): number {
  return 1 + (8 * Math.min(100, Math.max(0, strength))) / 100;
}

/** Rayon du flou CSS du rendu 2D de secours selon l'intensité : 4 px → 24 px (50 → 14 px). */
export function blurPx2d(strength: number): number {
  return Math.round(4 + (20 * Math.min(100, Math.max(0, strength))) / 100);
}

/** Demi-noyau gaussien normalisé : poids[0] = centre, poids[i] = décalage ±i (somme totale = 1). */
export function gaussianHalfKernel(radius: number, sigma: number): Float32Array {
  const w = new Float32Array(radius + 1);
  let total = 0;
  for (let i = 0; i <= radius; i++) {
    w[i] = Math.exp(-(i * i) / (2 * sigma * sigma));
    total += i === 0 ? w[i] : 2 * w[i];
  }
  for (let i = 0; i <= radius; i++) w[i] /= total;
  return w;
}

/**
 * Lissage temporel du masque : on suit vite quand il change beaucoup (mouvement réel), lentement
 * quand il change peu (bruit, scintillement des bords). Renvoie le poids de la nouvelle valeur.
 */
export function temporalWeight(diff: number): number {
  return Math.min(0.9, Math.max(0.35, Math.abs(diff) * 2));
}

/** Modèle multiclass : son premier masque est la confiance « fond » ; la personne est le reste (1 − fond), en place. */
export function personFromBackground(mask: Float32Array): Float32Array {
  for (let i = 0; i < mask.length; i++) mask[i] = 1 - mask[i]!;
  return mask;
}
