import { el } from '../dom';
import {
  EditHistory, canExport, formatClock, initialEdit, keptDuration, keptRanges, moveCut, nextPlayableTime, pieceAt, pieces,
  setTrim, split, toggleRemove, type EditState, type Range,
} from '../../../shared/edit-model';
import type { EditOpenInfo, WaveformData } from '../../../shared/home-model';
import { t } from '../../../shared/i18n';
import { createTimeline } from './editor-timeline';

export interface EditorCtx {
  info: EditOpenInfo;
  /** Starts the export of these ranges (the main process then switches the window to the progress view). */
  exportRanges(ranges: Range[]): Promise<void>;
  /** Back to the "Video ready" screen. */
  back(): void;
  /** Sound levels for the waveform (null: the video has no sound). */
  loadWaveform(): Promise<WaveformData | null>;
}

export interface EditorHandle { destroy(): void }

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Editor: video, timeline with pieces and trim handles, split / delete / undo, export. All edit logic is in shared/edit-model. */
export function mountEditor(root: HTMLElement, ctx: EditorCtx): EditorHandle {
  const duration = ctx.info.durationSec;
  const history = new EditHistory(initialEdit(duration));
  let preview: EditState | null = null; // trim being dragged (committed to the history on release)
  const state = (): EditState => preview ?? history.state;
  const clamp = (x: number): number => Math.min(Math.max(x, 0), duration);

  const err = el('p', { class: 'banner error', role: 'alert', hidden: true });
  const showError = (message: string): void => { err.hidden = false; err.textContent = message; };

  const video = el('video', { class: 'editor-video', src: ctx.info.mediaUrl, preload: 'auto' });
  video.addEventListener('error', () => showError(t('editor.loadError')));

  // --- Timeline ---------------------------------------------------------
  const track = el('div', { class: 'track', role: 'group', 'aria-label': t('editor.timeline') });
  /** Pieces and shades: rebuilt on every render. Handles and playhead stay in place (a drag holds the pointer on a handle). */
  const layer = el('div', { class: 'layer' });
  const playhead = el('div', { class: 'playhead' });
  const handleStart = el('div', { class: 'handle trim-start', role: 'slider', tabindex: 0, 'aria-label': t('editor.trimStart') });
  const handleEnd = el('div', { class: 'handle trim-end', role: 'slider', tabindex: 0, 'aria-label': t('editor.trimEnd') });

  const place = (node: HTMLElement, start: number, end: number): void => {
    node.style.left = `${(start / duration) * 100}%`;
    node.style.width = `${((end - start) / duration) * 100}%`;
  };
  const placeAt = (node: HTMLElement, at: number): void => { node.style.left = `${(at / duration) * 100}%`; };
  const timeAt = (e: PointerEvent): number => {
    const r = track.getBoundingClientRect();
    return r.width > 0 ? clamp(((e.clientX - r.left) / r.width) * duration) : 0;
  };

  /** One white handle per visible split point, reused between renders (a drag holds the pointer on its handle). */
  const cutHandles: HTMLElement[] = [];
  track.append(layer, handleStart, handleEnd, playhead);

  // Waveform, ruler, overview and zoom around the timeline bar.
  const timeline = createTimeline({ duration, track, state, now: () => clamp(video.currentTime) });
  let alive = true;
  ctx.loadWaveform().then(
    (d) => { if (alive) timeline.setWaveform(d); },
    (e: unknown) => { console.warn('[editor] waveform:', e); if (alive) timeline.setWaveform('error'); },
  );

  // --- Controls -----------------------------------------------------------
  const playBtn = el('button', { type: 'button', class: 'secondary', 'aria-label': t('editor.play') }, '▶');
  const clock = el('span', { class: 'muted clock' });
  const fsBtn = el('button', { type: 'button', class: 'secondary', 'aria-label': t('editor.fullscreen'), title: t('editor.fullscreen') }, '⛶');
  const splitBtn = el('button', { type: 'button', class: 'secondary' }, t('editor.split'));
  const deleteBtn = el('button', { type: 'button', class: 'secondary' }, t('editor.delete'));
  const undoBtn = el('button', { type: 'button', class: 'secondary' }, t('editor.undo'));
  const redoBtn = el('button', { type: 'button', class: 'secondary' }, t('editor.redo'));
  const result = el('p', { class: 'muted result' });
  const exportBtn = el('button', { type: 'button', class: 'primary' }, t('editor.export'));
  const backBtn = el('button', { type: 'button', class: 'secondary' }, t('editor.cancel'));

  let lastPiece = -2;
  let shownTime = -1;

  /** Redraws the timeline and the buttons from the current state. */
  function render(): void {
    const s = state();
    const now = clamp(video.currentTime);
    const cur = pieceAt(s, now);
    lastPiece = cur;
    const shadeL = el('div', { class: 'shade' });
    const shadeR = el('div', { class: 'shade' });
    place(shadeL, 0, s.trimStart);
    place(shadeR, s.trimEnd, duration);
    const nodes = pieces(s).map((p, n) => {
      const node = el('div', {
        class: `piece${p.removed ? ' removed' : ''}${p.index === cur ? ' current' : ''}`,
        role: 'img', 'aria-label': t(p.removed ? 'editor.pieceRemoved' : 'editor.piece', { n: n + 1 }),
      });
      place(node, p.start, p.end);
      return node;
    });
    placeAt(handleStart, s.trimStart);
    placeAt(handleEnd, s.trimEnd);
    layer.replaceChildren(shadeL, shadeR, ...nodes);

    syncCutHandles(s);
    undoBtn.disabled = !history.canUndo;
    redoBtn.disabled = !history.canRedo;
    exportBtn.disabled = !canExport(s);
    result.textContent = t('editor.result', { kept: formatClock(keptDuration(s)), total: formatClock(duration) });
    shownTime = -1;
    syncTime();
    timeline.redraw();
  }

  /** Moves the playhead and the clock, and refreshes the buttons that depend on where it is (cheap: no timeline rebuild). */
  function syncTime(): void {
    const now = clamp(video.currentTime);
    if (now === shownTime) return;
    shownTime = now;
    placeAt(playhead, now);
    clock.textContent = `${formatClock(now)} / ${formatClock(duration)}`;
    syncControls();
    timeline.syncTime(true);
  }

  /** Split / Delete depend on the playhead as well as on the edit, so they follow both. */
  function syncControls(): void {
    const s = state();
    const now = clamp(video.currentTime);
    const cur = pieceAt(s, now);
    const removed = s.removed.includes(cur);
    const label = t(removed ? 'editor.restore' : 'editor.delete');
    if (deleteBtn.textContent !== label) deleteBtn.textContent = label;
    // Removing the last kept part would leave nothing to export.
    deleteBtn.disabled = !(now >= s.trimStart && now < s.trimEnd) || (!removed && keptRanges(toggleRemove(s, cur)).length === 0);
    splitBtn.disabled = split(s, now) === s;
  }

  function syncCutHandles(s: EditState): void {
    const visible = s.cuts.map((at, index) => ({ at, index })).filter(({ at }) => at > s.trimStart && at < s.trimEnd);
    while (cutHandles.length < visible.length) {
      const h = makeCutHandle();
      cutHandles.push(h);
      track.insertBefore(h, handleStart);
    }
    while (cutHandles.length > visible.length) cutHandles.pop()?.remove();
    visible.forEach(({ at, index }, j) => {
      cutHandles[j].dataset['cut'] = String(index);
      placeAt(cutHandles[j], at);
    });
  }

  const seek = (to: number): void => {
    video.currentTime = clamp(to);
    if (pieceAt(state(), video.currentTime) !== lastPiece) render(); else syncTime();
  };

  const commit = (next: EditState): void => { history.apply(next); render(); };
  const doSplit = (): void => commit(split(history.state, video.currentTime));
  const doToggle = (): void => {
    const s = history.state;
    const now = video.currentTime;
    if (now >= s.trimStart && now < s.trimEnd) commit(toggleRemove(s, pieceAt(s, now)));
  };
  const doUndo = (): void => { history.undo(); render(); };
  const doRedo = (): void => { history.redo(); render(); };
  const togglePlay = (): void => {
    if (video.paused) video.play().catch(() => undefined); else video.pause();
  };

  playBtn.addEventListener('click', togglePlay);
  splitBtn.addEventListener('click', doSplit);
  deleteBtn.addEventListener('click', doToggle);
  undoBtn.addEventListener('click', doUndo);
  redoBtn.addEventListener('click', doRedo);
  backBtn.addEventListener('click', () => ctx.back());
  exportBtn.addEventListener('click', () => {
    if (!canExport(history.state)) return;
    video.pause();
    exportBtn.disabled = true;
    err.hidden = true;
    ctx.exportRanges(keptRanges(history.state)).catch((e: unknown) => {
      showError(errorText(e));
      exportBtn.disabled = !canExport(history.state);
    });
  });
  video.addEventListener('play', () => { playBtn.textContent = '⏸'; playBtn.setAttribute('aria-label', t('editor.pause')); });
  video.addEventListener('pause', () => { playBtn.textContent = '▶'; playBtn.setAttribute('aria-label', t('editor.play')); });
  video.addEventListener('seeked', () => { if (pieceAt(state(), video.currentTime) !== lastPiece) render(); else syncTime(); });

  // --- Scrubbing and trim handles (pointer) -------------------------------
  let scrubbing = false;
  const lanes = timeline.lanes;
  lanes.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).classList.contains('handle')) return;
    scrubbing = true;
    lanes.setPointerCapture(e.pointerId);
    seek(timeAt(e));
  });
  lanes.addEventListener('pointermove', (e) => { if (scrubbing) seek(timeAt(e)); });
  const endScrub = (): void => { scrubbing = false; };
  lanes.addEventListener('pointerup', endScrub);
  lanes.addEventListener('pointercancel', endScrub);

  /**
   * Makes a handle draggable (and movable with the arrow keys). `edit` gives the edit with the handle at time `at`,
   * `position` where the handle sits in a state. The preview video follows the handle, to see the frame being cut.
   */
  const draggable = (
    handle: HTMLElement,
    edit: (s: EditState, at: number) => EditState,
    position: (s: EditState) => number,
  ): void => {
    let base: EditState | null = null;
    handle.addEventListener('pointerdown', (e) => {
      base = history.state;
      handle.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    handle.addEventListener('pointermove', (e) => {
      if (!base) return;
      preview = edit(base, timeAt(e));
      video.currentTime = clamp(position(preview));
      render();
    });
    const release = (): void => {
      if (!base) return;
      const done = preview;
      base = null;
      preview = null;
      if (done) history.apply(done);
      render();
    };
    handle.addEventListener('pointerup', release);
    handle.addEventListener('pointercancel', release);
    handle.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowLeft' ? -0.1 : e.key === 'ArrowRight' ? 0.1 : 0;
      if (step === 0) return;
      e.preventDefault();
      e.stopPropagation();
      const s = history.state;
      const next = edit(s, position(s) + step);
      commit(next);
      video.currentTime = clamp(position(history.state));
    });
  };
  draggable(handleStart, (s, at) => setTrim(s, at, s.trimEnd), (s) => s.trimStart);
  draggable(handleEnd, (s, at) => setTrim(s, s.trimStart, at), (s) => s.trimEnd);

  function makeCutHandle(): HTMLElement {
    const h = el('div', { class: 'handle cut', role: 'slider', tabindex: 0, 'aria-label': t('editor.cutHandle') });
    const index = (): number => Number(h.dataset['cut']);
    draggable(h, (s, at) => moveCut(s, index(), at), (s) => s.cuts[index()] ?? 0);
    return h;
  }

  const toggleFullscreen = (): void => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void section.requestFullscreen().catch(() => undefined);
  };
  fsBtn.addEventListener('click', toggleFullscreen);

  // --- Keyboard -------------------------------------------------------------
  const onKey = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (ctrl && key === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return; }
    if (ctrl && key === 'y') { e.preventDefault(); doRedo(); return; }
    if (ctrl || e.altKey) return;
    if (key === ' ' && target?.tagName !== 'BUTTON') { e.preventDefault(); togglePlay(); }
    else if (key === 's') { e.preventDefault(); doSplit(); }
    else if (key === 'f') { e.preventDefault(); toggleFullscreen(); }
    else if (key === '+' || key === '=') { e.preventDefault(); timeline.zoomIn(); }
    else if (key === '-') { e.preventDefault(); timeline.zoomOut(); }
    else if (key === '0') { e.preventDefault(); timeline.fit(); }
    else if (key === 'delete' || key === 'backspace') { e.preventDefault(); doToggle(); }
    else if (key === 'arrowleft' || key === 'arrowright') {
      e.preventDefault();
      seek(video.currentTime + (key === 'arrowright' ? 1 : -1) * (e.shiftKey ? 1 : 0.1));
    }
  };
  document.addEventListener('keydown', onKey);

  // --- Playback preview: skip removed pieces while playing -----------------
  let raf = 0;
  const tick = (): void => {
    raf = requestAnimationFrame(tick);
    if (!video.paused) {
      const now = video.currentTime;
      const next = nextPlayableTime(state(), now);
      if (next === null) {
        video.pause();
        video.currentTime = keptRanges(state())[0]?.start ?? 0;
      } else if (next - now > 0.001) {
        video.currentTime = next;
      }
    }
    if (pieceAt(state(), video.currentTime) !== lastPiece) render(); else syncTime();
  };
  raf = requestAnimationFrame(tick);

  const section = el('section', { class: 'view editor' },
    el('h1', {}, t('editor.title')),
    err,
    video,
    el('div', { class: 'editor-row' }, playBtn, clock, el('span', { class: 'spacer' }), timeline.zoomControls, fsBtn),
    timeline.overview,
    timeline.scroller,
    result,
    el('div', { class: 'editor-row wrap' }, splitBtn, deleteBtn, undoBtn, redoBtn),
    el('p', { class: 'muted small' }, t('editor.hint')),
    ctx.info.hasWebcam ? el('p', { class: 'muted small' }, t('editor.webcamNote')) : null,
    el('div', { class: 'actions' }, backBtn, exportBtn));
  root.append(section);
  render();

  return {
    destroy(): void {
      alive = false;
      timeline.destroy();
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey);
      if (document.fullscreenElement === section) void document.exitFullscreen().catch(() => undefined);
      video.pause();
      video.removeAttribute('src');
      video.load();
    },
  };
}
