/** Paramètres et calculs purs du flou d'arrière-plan (testables hors WebGL). */

/** Rayon (en texels, au quart de la résolution de sortie) et écart-type du flou gaussien du fond. */
export const BG_RADIUS = 10;
export const BG_SIGMA = 5;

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
