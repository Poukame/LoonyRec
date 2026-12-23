/** Pure helpers for the editor's zoomable timeline and waveform (no DOM). */

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 32;

export const clampZoom = (z: number): number =>
  (Number.isFinite(z) ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) : ZOOM_MIN);

/**
 * Scroll position that keeps time `t` at `screenX` (px from the left of the visible area) after a zoom.
 * `contentX(t)` = where `t` sits in the scrolled content at the new zoom. Clamped to what can be scrolled.
 */
export function anchoredScroll(contentX: number, screenX: number, maxScroll: number): number {
  return Math.min(Math.max(contentX - screenX, 0), Math.max(maxScroll, 0));
}

/**
 * New scroll position so the playhead (at `x` in the content) stays in view, or null when it already is.
 * Like a page turn: when it leaves the view it comes back near the left edge, with room ahead.
 */
export function followScroll(x: number, scroll: number, view: number, maxScroll: number): number | null {
  const margin = Math.min(24, view / 10);
  if (x >= scroll + margin && x <= scroll + view - margin) return null;
  const next = anchoredScroll(x, view * 0.1, maxScroll);
  return Math.abs(next - scroll) < 0.5 ? null : next; // at either end there may be nowhere to scroll
}

const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

/** Ruler graduation for a scale of `pxPerSec`: labelled ticks at least ~70 px apart, 5 small ticks between them. */
export function rulerStep(pxPerSec: number): { major: number; minor: number } {
  const major = STEPS.find((s) => s * pxPerSec >= 70) ?? STEPS[STEPS.length - 1];
  return { major, minor: major / 5 };
}

/** Ruler label: `m:ss`, with tenths when the graduation is finer than a second (`0:41.5`); hours as `h:mm:ss`. */
export function formatTick(t: number, step: number): string {
  const tenths = Math.round(Math.max(0, t) * 10);
  const whole = Math.floor(tenths / 10);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = String(whole % 60).padStart(2, '0');
  const frac = step < 1 ? `.${tenths % 10}` : '';
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}${frac}` : `${m}:${s}${frac}`;
}

/**
 * Bar heights (0..1) for a waveform drawn `bars` bars wide between times `t0` and `t1`:
 * each bar takes the loudest peak it covers, so a short clap never disappears when zoomed out.
 */
export function barLevels(peaks: Uint8Array, peaksPerSec: number, t0: number, t1: number, bars: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(Math.max(0, bars));
  if (bars <= 0 || peaks.length === 0 || !(t1 > t0)) return out;
  const span = (t1 - t0) / bars;
  for (let b = 0; b < bars; b++) {
    const from = Math.max(0, Math.floor((t0 + b * span) * peaksPerSec));
    const to = Math.min(peaks.length, Math.max(from + 1, Math.ceil((t0 + (b + 1) * span) * peaksPerSec)));
    let max = 0;
    for (let i = from; i < to; i++) if (peaks[i] > max) max = peaks[i];
    out[b] = max / 255;
  }
  return out;
}

/**
 * One waveform for clips played one after the other: each clip's peaks are resampled to `peaksPerSec`
 * (loudest peak of each slot) and laid end to end, reading from `from` seconds in the clip's own sound; a clip without sound (null) is flat. null when no clip has sound.
 */
export function joinWaveforms(
  parts: Array<{ data: { peaksPerSec: number; peaks: Uint8Array } | null; duration: number; from?: number }>, peaksPerSec: number,
): { peaksPerSec: number; peaks: Uint8Array } | null {
  if (!parts.some((p) => p.data) || !(peaksPerSec > 0)) return null;
  const counts = parts.map((p) => Math.max(0, Math.round(p.duration * peaksPerSec)));
  const peaks = new Uint8Array(counts.reduce((a, b) => a + b, 0));
  let at = 0;
  parts.forEach((p, k) => {
    const n = counts[k];
    if (p.data) {
      const src = p.data.peaks;
      const ratio = p.data.peaksPerSec / peaksPerSec;
      const skip = Math.round((p.from ?? 0) * p.data.peaksPerSec);
      for (let j = 0; j < n; j++) {
        const from = skip + Math.floor(j * ratio);
        const to = Math.min(src.length, Math.max(from + 1, skip + Math.ceil((j + 1) * ratio)));
        let max = 0;
        for (let i = from; i < to; i++) if (src[i] > max) max = src[i];
        peaks[at + j] = max;
      }
    }
    at += n;
  });
  return { peaksPerSec, peaks };
}
