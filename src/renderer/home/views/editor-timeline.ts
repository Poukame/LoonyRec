import { el } from '../dom';
import { pieces, type EditState } from '../../../shared/edit-model';
import type { WaveformData } from '../../../shared/home-model';
import { t } from '../../../shared/i18n';
import {
  ZOOM_MAX, ZOOM_MIN, anchoredScroll, barLevels, clampZoom, followScroll, formatTick, rulerStep,
} from '../../../shared/timeline-zoom';

/** What the zoomable timeline needs from the editor. */
export interface TimelineCtx {
  /** Length of the whole timeline (it changes when a video is added or removed). */
  duration(): number;
  /** The editor's timeline bar (pieces, handles, playhead); it is placed above the waveform. */
  track: HTMLElement;
  /** Current edit (for the colours of removed and trimmed parts, and the cut lines). */
  state(): EditState;
  /** Playhead time. */
  now(): number;
  /** Moves the playhead (pressing the overview strip). */
  seek(t: number): void;
}

export interface TimelineView {
  /** Zoom −, slider, +, level, "Show all": goes in the row above the timeline. */
  zoomControls: HTMLElement;
  /** Whole-video strip showing which part is displayed. */
  overview: HTMLElement;
  /** Scrolling area: ruler, timeline bar and waveform, zoomed together. */
  scroller: HTMLElement;
  /** Timeline bar + waveform: pressing anywhere on them moves the playhead. */
  lanes: HTMLElement;
  /** Time ruler above the bar: pressing it moves the playhead too. */
  ruler: HTMLElement;
  /** Waveform data arrived (null: the video has no sound; 'error': it could not be read). */
  setWaveform(data: WaveformData | null | 'error'): void;
  /** The edit changed: repaint the colours and cut lines. */
  redraw(): void;
  /** The playhead moved: keep it in view (when `follow`) and repaint. */
  syncTime(follow: boolean): void;
  zoomIn(): void;
  zoomOut(): void;
  fit(): void;
  destroy(): void;
}

const BAR = 2;
const GAP = 1;
// Canvases do not follow the CSS theme by themselves: read at each drawing.
const DARK_SCHEME = matchMedia('(prefers-color-scheme: dark)');
const DARK = {
  kept: '#8f8ab8', played: '#b9b2ff', out: '#4a4d5a', cut: 'rgba(255, 255, 255, 0.45)', mid: 'rgba(255, 255, 255, 0.08)',
  minor: '#4a4d5a', major: '#9096a6',
};
const LIGHT: typeof DARK = {
  kept: '#8d86c9', played: '#4b3bc4', out: '#c3c7d1', cut: 'rgba(0, 0, 0, 0.45)', mid: 'rgba(0, 0, 0, 0.08)',
  minor: '#b3b8c4', major: '#5d6373',
};
const colors = (): typeof DARK => (DARK_SCHEME.matches ? DARK : LIGHT);

/** Waveform, time ruler, overview and zoom of the editor's timeline. */
export function createTimeline(ctx: TimelineCtx): TimelineView {
  const D = (): number => ctx.duration() || 1; // empty timeline (hidden): any length will do
  let zoom = ZOOM_MIN;
  let data: WaveformData | null = null;

  // --- DOM -------------------------------------------------------------------
  const zoomOut = el('button', { type: 'button', class: 'secondary', 'aria-label': t('editor.zoomOut'), title: t('editor.zoomOut') }, '−');
  const zoomIn = el('button', { type: 'button', class: 'secondary', 'aria-label': t('editor.zoomIn'), title: t('editor.zoomIn') }, '+');
  const range = el('input', {
    type: 'range', min: '0', max: String(Math.log2(ZOOM_MAX)), step: '0.01', value: '0', 'aria-label': t('editor.zoom'),
  }) as HTMLInputElement;
  const level = el('span', { class: 'zoom-level' });
  const fitBtn = el('button', { type: 'button', class: 'secondary' }, t('editor.zoomFit'));
  const zoomControls = el('div', { class: 'zoom', title: t('editor.zoomHint') },
    el('span', { class: 'muted small' }, t('editor.zoom')), zoomOut, range, zoomIn, level, fitBtn);

  const ovCanvas = el('canvas');
  const ovWin = el('div', { class: 'ov-win' });
  const ovHead = el('div', { class: 'ov-head' });
  const overview = el('div', { class: 'overview', title: t('editor.overview') }, ovCanvas, ovWin, ovHead);

  const rulerCanvas = el('canvas');
  const ruler = el('div', { class: 'ruler', 'aria-hidden': 'true' }, rulerCanvas);
  const waveCanvas = el('canvas');
  const message = el('span', { class: 'wave-msg muted small' }, t('editor.waveLoading'));
  const wave = el('div', { class: 'wave', role: 'img', 'aria-label': t('editor.waveform') }, waveCanvas, message);
  const lanes = el('div', { class: 'lanes' }, ctx.track, wave);
  const inner = el('div', { class: 'tl-inner' }, ruler, lanes);
  const scroller = el('div', { class: 'tl-scroll' }, inner);

  // --- Geometry --------------------------------------------------------------
  const timeX = (r: DOMRect, x: number): number => (r.width > 0 ? ((x - r.left) / r.width) * D() : 0);
  /** Where time `t` is in the scrolled content (px from its left edge). */
  const contentX = (at: number): number => {
    const tr = ctx.track.getBoundingClientRect();
    const sr = scroller.getBoundingClientRect();
    return tr.left - sr.left + scroller.scrollLeft + (at / D()) * tr.width;
  };
  const maxScroll = (): number => scroller.scrollWidth - scroller.clientWidth;
  /** Part of `node` visible in the scroller: offset in it (px), width, and the times at both edges. */
  const visible = (node: HTMLElement): { offset: number; width: number; t0: number; t1: number } => {
    const r = node.getBoundingClientRect();
    const sr = scroller.getBoundingClientRect();
    const left = Math.max(r.left, sr.width > 0 ? sr.left : r.left);
    const right = Math.min(r.right, sr.width > 0 ? sr.right : r.right);
    const width = Math.max(0, right - left);
    return { offset: left - r.left, width, t0: timeX(r, left), t1: timeX(r, right) };
  };

  /** Sizes a canvas for `w` × `h` CSS px and returns its context (null where there is no canvas, as in tests). */
  const prepare = (c: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D | null => {
    const g = c.getContext('2d');
    if (!g || w <= 0 || h <= 0) return null;
    const dpr = window.devicePixelRatio || 1;
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (c.width !== pw) c.width = pw;
    if (c.height !== ph) c.height = ph;
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    return g;
  };

  /** Is time `at` outside what will be exported (trimmed end or removed part)? */
  const outside = (s: EditState): ((at: number) => boolean) => {
    const removed = pieces(s).filter((p) => p.removed);
    return (at) => at < s.trimStart || at > s.trimEnd || removed.some((p) => at >= p.start && at < p.end);
  };

  // --- Waveform --------------------------------------------------------------
  let view = { offset: 0, width: 0, t0: 0, t1: 0 };
  let bars = new Float32Array(0);
  let barsEnd = 0; // time at the right edge of the last bar (the bars may stop just short of the view's edge)
  let overviewBars = new Float32Array(0);

  function drawBars(g: CanvasRenderingContext2D, levels: Float32Array, t0: number, t1: number, h: number, bar: number, gap: number): void {
    const s = ctx.state();
    const isOut = outside(s);
    const now = ctx.now();
    const mid = h / 2;
    const COLOR = colors();
    g.fillStyle = COLOR.mid;
    g.fillRect(0, Math.floor(mid), levels.length * (bar + gap), 1);
    const span = (t1 - t0) / Math.max(1, levels.length);
    for (let b = 0; b < levels.length; b++) {
      const at = t0 + (b + 0.5) * span;
      const half = Math.max(0.5, levels[b] * (mid - 2));
      g.fillStyle = isOut(at) ? COLOR.out : at < now ? COLOR.played : COLOR.kept;
      g.fillRect(b * (bar + gap), mid - half, bar, half * 2);
    }
  }

  function paintWave(): void {
    const h = wave.clientHeight;
    const g = prepare(waveCanvas, view.width, h);
    if (!g || !data) return;
    drawBars(g, bars, view.t0, barsEnd, h, BAR, GAP);
    // Cut lines and trim edges, as on the timeline bar.
    const s = ctx.state();
    const COLOR = colors();
    g.fillStyle = COLOR.cut;
    for (const at of [s.trimStart, s.trimEnd, ...s.cuts.filter((c) => c > s.trimStart && c < s.trimEnd)]) {
      if (at < view.t0 || at > view.t1) continue;
      g.fillRect(Math.round(((at - view.t0) / (view.t1 - view.t0)) * view.width), 0, 1, h);
    }
  }

  function paintOverview(): void {
    const w = overview.clientWidth;
    const g = prepare(ovCanvas, w, overview.clientHeight);
    if (g && data) drawBars(g, overviewBars, 0, D(), overview.clientHeight, 1, 1);
  }

  function paintRuler(): void {
    const r = visible(ruler);
    const h = ruler.clientHeight;
    rulerCanvas.style.left = `${r.offset}px`;
    const g = prepare(rulerCanvas, r.width, h);
    if (!g || !(r.t1 > r.t0)) return;
    const pxPerSec = r.width / (r.t1 - r.t0);
    const { major, minor } = rulerStep(pxPerSec);
    const COLOR = colors();
    g.font = '10px ui-monospace, monospace';
    g.textBaseline = 'bottom';
    for (let k = Math.ceil(r.t0 / minor - 1e-6); k * minor <= r.t1 + 1e-6; k++) {
      const at = k * minor;
      const x = Math.round((at - r.t0) * pxPerSec);
      const isMajor = Math.abs(at / major - Math.round(at / major)) < 1e-6;
      g.fillStyle = isMajor ? COLOR.major : COLOR.minor;
      g.fillRect(x, isMajor ? h - 8 : h - 4, 1, isMajor ? 8 : 4);
      if (isMajor) {
        g.fillStyle = COLOR.major;
        g.fillText(formatTick(at, major), x + 3, h - 6);
      }
    }
  }

  function syncOverview(): void {
    const total = scroller.scrollWidth;
    const zoomed = zoom > ZOOM_MIN + 1e-3 && total > 0;
    ovWin.hidden = !zoomed;
    if (zoomed) {
      ovWin.style.left = `${(scroller.scrollLeft / total) * 100}%`;
      ovWin.style.width = `${(scroller.clientWidth / total) * 100}%`;
    }
    ovHead.style.left = `${(Math.min(Math.max(ctx.now(), 0), D()) / D()) * 100}%`;
  }

  /** Recomputes what is visible (after a scroll, a zoom or a resize) and repaints everything. */
  function layout(): void {
    view = visible(wave);
    waveCanvas.style.left = `${view.offset - wave.clientLeft}px`;
    const n = Math.floor(view.width / (BAR + GAP));
    barsEnd = view.t0 + ((n * (BAR + GAP)) / Math.max(1, view.width)) * (view.t1 - view.t0);
    bars = data ? barLevels(data.peaks, data.peaksPerSec, view.t0, barsEnd, n) : new Float32Array(0);
    const on = Math.floor(overview.clientWidth / 2);
    if (data && overviewBars.length !== on) overviewBars = barLevels(data.peaks, data.peaksPerSec, 0, D(), on);
    paintWave();
    paintOverview();
    paintRuler();
    syncOverview();
  }

  DARK_SCHEME.addEventListener('change', layout);

  // --- Zoom ------------------------------------------------------------------
  function setZoom(z: number, at: number, screenX: number): void {
    zoom = clampZoom(z);
    inner.style.width = `${zoom * 100}%`;
    scroller.scrollLeft = anchoredScroll(contentX(at), screenX, maxScroll());
    range.value = String(Math.log2(zoom));
    level.textContent = `×${zoom < 10 ? Math.round(zoom * 10) / 10 : Math.round(zoom)}`;
    zoomOut.disabled = zoom <= ZOOM_MIN;
    zoomIn.disabled = zoom >= ZOOM_MAX;
    fitBtn.disabled = zoom <= ZOOM_MIN;
    layout();
  }

  /** Zooms around the playhead when it is in view, else around the middle of the view. */
  function zoomAround(z: number): void {
    const sr = scroller.getBoundingClientRect();
    const px = contentX(ctx.now()) - scroller.scrollLeft;
    if (px >= 0 && px <= sr.width) setZoom(z, ctx.now(), px);
    else setZoom(z, timeX(ctx.track.getBoundingClientRect(), sr.left + sr.width / 2), sr.width / 2);
  }

  zoomIn.addEventListener('click', () => zoomAround(zoom * 2));
  zoomOut.addEventListener('click', () => zoomAround(zoom / 2));
  fitBtn.addEventListener('click', () => zoomAround(ZOOM_MIN));
  range.addEventListener('input', () => zoomAround(2 ** Number(range.value)));

  scroller.addEventListener('scroll', layout);
  scroller.addEventListener('wheel', (e) => {
    if (e.ctrlKey) {
      // Ctrl + wheel: zoom around the mouse.
      e.preventDefault();
      const sr = scroller.getBoundingClientRect();
      const at = Math.min(Math.max(timeX(ctx.track.getBoundingClientRect(), e.clientX), 0), D());
      setZoom(zoom * (e.deltaY < 0 ? 1.25 : 0.8), at, e.clientX - sr.left);
    } else if (zoom > ZOOM_MIN && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      // Plain wheel on a zoomed timeline scrolls it sideways.
      e.preventDefault();
      scroller.scrollLeft += e.deltaY;
    }
  }, { passive: false });

  // Overview: press or drag to move the playhead there and show that part of the video.
  let panning = false;
  const panTo = (e: PointerEvent): void => {
    const at = Math.min(Math.max(timeX(overview.getBoundingClientRect(), e.clientX), 0), D());
    scroller.scrollLeft = anchoredScroll(contentX(at), scroller.clientWidth / 2, maxScroll());
    ctx.seek(at);
  };
  overview.addEventListener('pointerdown', (e) => { panning = true; overview.setPointerCapture(e.pointerId); panTo(e); });
  overview.addEventListener('pointermove', (e) => { if (panning) panTo(e); });
  overview.addEventListener('pointerup', () => { panning = false; });
  overview.addEventListener('pointercancel', () => { panning = false; });

  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { overviewBars = new Float32Array(0); layout(); });
  resize?.observe(scroller);
  resize?.observe(overview);

  setZoom(ZOOM_MIN, 0, 0);

  return {
    zoomControls, overview, scroller, lanes, ruler,
    setWaveform(d) {
      data = d === 'error' ? null : d;
      message.hidden = d !== null && d !== 'error';
      message.textContent = d === 'error' ? t('editor.waveError') : d === null ? t('editor.waveSilent') : '';
      overviewBars = new Float32Array(0);
      layout();
    },
    redraw() { paintWave(); paintOverview(); },
    syncTime(follow) {
      if (follow) {
        const next = followScroll(contentX(ctx.now()), scroller.scrollLeft, scroller.clientWidth, maxScroll());
        if (next !== null) { scroller.scrollLeft = next; layout(); return; }
      }
      paintWave();
      paintOverview();
      syncOverview();
    },
    zoomIn: () => zoomAround(zoom * 2),
    zoomOut: () => zoomAround(zoom / 2),
    fit: () => zoomAround(ZOOM_MIN),
    destroy() { resize?.disconnect(); DARK_SCHEME.removeEventListener('change', layout); },
  };
}
