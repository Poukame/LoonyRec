import { el } from '../dom';
import {
  EditHistory, RECORDING_CLIP, canExport, clipAt, formatClock, initialEdit, insertClip, keptDuration, keptRanges, moveCut,
  nextPlayableTime, pieceAt, pieces, rangesByClip, removeClip, setTrim, split, toggleRemove, type ClipRange, type EditState,
} from '../../../shared/edit-model';
import { EDIT_VOLUME_DEFAULT, EDIT_VOLUME_MAX, cleanOutputName, type AddedClipInfo, type EditExportOptions, type EditOpenInfo, type WaveformData } from '../../../shared/home-model';
import { t } from '../../../shared/i18n';
import { joinWaveforms } from '../../../shared/timeline-zoom';
import { createPlayer } from './editor-player';
import { createTimeline } from './editor-timeline';
import { createVolume } from './editor-volume';

export interface EditorCtx {
  info: EditOpenInfo;
  /** Starts the export of these ranges (the main process then switches the window to the progress view). */
  exportRanges(ranges: ClipRange[], options: EditExportOptions): Promise<void>;
  /** Back to the "Video ready" screen. */
  back(): void;
  /** Sound levels of a clip for the waveform (null: it has no sound). */
  loadWaveform(clipId: string): Promise<WaveformData | null>;
  /** Asks for a video file to add to the timeline (null: cancelled). */
  addClip(): Promise<AddedClipInfo | null>;
}

export interface EditorHandle { destroy(): void }

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Editor: video, timeline with pieces and trim handles, split / delete / undo, export. All edit logic is in shared/edit-model. */
export function mountEditor(root: HTMLElement, ctx: EditorCtx): EditorHandle {
  const history = new EditHistory(initialEdit(ctx.info.durationSec));
  let preview: EditState | null = null; // trim being dragged (committed to the history on release)
  const state = (): EditState => preview ?? history.state;
  /** Length of the whole timeline (recording and added videos). */
  const total = (): number => state().duration;
  const clamp = (x: number): number => Math.min(Math.max(x, 0), total());
  /** Where each clip is loaded from (kept for every clip ever added: undo can bring one back). */
  const clipUrls = new Map<string, string>([[RECORDING_CLIP, ctx.info.mediaUrl]]);

  const err = el('p', { class: 'banner error', role: 'alert', hidden: true });
  const showError = (message: string): void => { err.hidden = false; err.textContent = message; };

  const video = el('video', { class: 'editor-video', crossorigin: 'anonymous', src: ctx.info.mediaUrl, preload: 'auto' });
  const volume = createVolume(video);
  video.addEventListener('error', () => showError(t('editor.loadError')));
  const playerClips = (s: EditState) => s.clips.map((c) => ({ url: clipUrls.get(c.id) ?? '', duration: c.duration }));
  const player = createPlayer(video, playerClips(history.state), (playing) => {
    playBtn.textContent = playing ? '⏸' : '▶';
    playBtn.setAttribute('aria-label', t(playing ? 'editor.pause' : 'editor.play'));
  });
  /** Playhead on the whole timeline. */
  const now = (): number => clamp(player.now());

  // --- Timeline ---------------------------------------------------------
  const track = el('div', { class: 'track', role: 'group', 'aria-label': t('editor.timeline') });
  /** Pieces and shades: rebuilt on every render. Handles and playhead stay in place (a drag holds the pointer on a handle). */
  const layer = el('div', { class: 'layer' });
  const playhead = el('div', { class: 'playhead' });
  const handleStart = el('div', { class: 'handle trim-start', role: 'slider', tabindex: 0, 'aria-label': t('editor.trimStart') });
  const handleEnd = el('div', { class: 'handle trim-end', role: 'slider', tabindex: 0, 'aria-label': t('editor.trimEnd') });

  const place = (node: HTMLElement, start: number, end: number): void => {
    node.style.left = `${(start / total()) * 100}%`;
    node.style.width = `${((end - start) / total()) * 100}%`;
  };
  const placeAt = (node: HTMLElement, at: number): void => { node.style.left = `${(at / total()) * 100}%`; };
  const timeAt = (e: PointerEvent): number => {
    const r = track.getBoundingClientRect();
    return r.width > 0 ? clamp(((e.clientX - r.left) / r.width) * total()) : 0;
  };

  /** One white handle per visible split point, reused between renders (a drag holds the pointer on its handle). */
  const cutHandles: HTMLElement[] = [];
  track.append(layer, handleStart, handleEnd, playhead);

  // Waveform, ruler, overview and zoom around the timeline bar.
  const timeline = createTimeline({ duration: total, track, state, now, seek: (to) => seek(to) });
  let alive = true;
  /** Waveform of each clip, asked once per clip. */
  const waves = new Map<string, Promise<WaveformData | null>>();
  const waveOf = (id: string): Promise<WaveformData | null> => {
    let w = waves.get(id);
    if (!w) {
      w = ctx.loadWaveform(id);
      waves.set(id, w);
    }
    return w;
  };
  let waveToken = 0;
  /** Shows the waveform of the clips in timeline order (a clip whose sound cannot be read is drawn flat). */
  function loadWaveform(s: EditState): void {
    const token = ++waveToken;
    Promise.allSettled(s.clips.map((c) => waveOf(c.id))).then((results) => {
      if (!alive || token !== waveToken) return;
      if (results.every((r) => r.status === 'rejected')) {
        for (const r of results) if (r.status === 'rejected') console.warn('[editor] waveform:', r.reason);
        timeline.setWaveform('error');
        return;
      }
      const parts = s.clips.map((c, i) => {
        const r = results[i];
        return { data: r.status === 'fulfilled' ? r.value : null, duration: c.duration };
      });
      const rates = parts.flatMap((p) => (p.data ? [p.data.peaksPerSec] : []));
      timeline.setWaveform(parts.length === 1 ? parts[0].data : joinWaveforms(parts, Math.min(...rates)));
    });
  }
  let shownClips = '';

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
  const addStartBtn = el('button', { type: 'button', class: 'secondary' }, t('editor.addStart'));
  const addEndBtn = el('button', { type: 'button', class: 'secondary' }, t('editor.addEnd'));
  const removeClipBtn = el('button', { type: 'button', class: 'secondary', hidden: true }, t('editor.removeClip'));
  const backBtn = el('button', { type: 'button', class: 'secondary' }, t('editor.cancel'));

  // Volume of the whole result (heard in the preview) and name of the exported file.
  const volumeLevel = el('span', { class: 'volume-level' }, `${EDIT_VOLUME_DEFAULT}%`);
  const volumeInput = el('input', {
    type: 'range', min: 0, max: EDIT_VOLUME_MAX, step: 5, value: EDIT_VOLUME_DEFAULT,
    'aria-label': t('editor.volume'), title: t('editor.volumeHint'),
  });
  const volumePercent = (): number => Number(volumeInput.value);
  const nameInput = el('input', { type: 'text', value: ctx.info.suggestedName, spellcheck: 'false', 'aria-label': t('editor.fileName') });
  /** Something would differ from the original: cuts, added videos or volume. */
  const exportable = (s: EditState): boolean =>
    canExport(s) || (volumePercent() !== EDIT_VOLUME_DEFAULT && rangesByClip(s).length > 0);

  let lastPiece = -2;
  let shownTime = -1;

  /** Redraws the timeline and the buttons from the current state. */
  function render(): void {
    const s = state();
    const key = s.clips.map((c) => c.id).join(',');
    if (key !== shownClips) {
      // A video was added, removed, or brought back by undo / redo: new files to play and a new waveform.
      shownClips = key;
      player.setClips(playerClips(s));
      loadWaveform(s);
    }
    const cur = pieceAt(s, now());
    lastPiece = cur;
    const shadeL = el('div', { class: 'shade' });
    const shadeR = el('div', { class: 'shade' });
    place(shadeL, 0, s.trimStart);
    place(shadeR, s.trimEnd, total());
    const nodes = pieces(s).map((p, n) => {
      const { clip } = clipAt(s, p.start);
      const added = clip.source === 'added';
      const node = el('div', {
        class: `piece${added ? ' added' : ''}${p.removed ? ' removed' : ''}${p.index === cur ? ' current' : ''}`,
        role: 'img', 'aria-label': t(p.removed ? 'editor.pieceRemoved' : 'editor.piece', { n: n + 1 }),
        title: added ? t('editor.addedClip', { name: clip.name }) : null,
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
    exportBtn.disabled = !exportable(s);
    result.textContent = t('editor.result', { kept: formatClock(keptDuration(s)), total: formatClock(total()) });
    shownTime = -1;
    syncTime();
    timeline.redraw();
  }

  /** Moves the playhead and the clock, and refreshes the buttons that depend on where it is (cheap: no timeline rebuild). */
  function syncTime(): void {
    const at = now();
    if (at === shownTime) return;
    shownTime = at;
    placeAt(playhead, at);
    clock.textContent = `${formatClock(at)} / ${formatClock(total())}`;
    syncControls();
    timeline.syncTime(true);
  }

  /** Split / Delete depend on the playhead as well as on the edit, so they follow both. */
  function syncControls(): void {
    const s = state();
    const at = now();
    const cur = pieceAt(s, at);
    const removed = s.removed.includes(cur);
    const label = t(removed ? 'editor.restore' : 'editor.delete');
    if (deleteBtn.textContent !== label) deleteBtn.textContent = label;
    // Removing the last kept part would leave nothing to export.
    deleteBtn.disabled = !(at >= s.trimStart && at < s.trimEnd) || (!removed && keptRanges(toggleRemove(s, cur)).length === 0);
    splitBtn.disabled = split(s, at) === s;
    removeClipBtn.hidden = clipAt(s, at).clip.source !== 'added';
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
    player.seek(clamp(to));
    if (pieceAt(state(), now()) !== lastPiece) render(); else syncTime();
  };

  const commit = (next: EditState): void => { history.apply(next); render(); };
  const doSplit = (): void => commit(split(history.state, now()));
  const doToggle = (): void => {
    const s = history.state;
    const at = now();
    if (at >= s.trimStart && at < s.trimEnd) commit(toggleRemove(s, pieceAt(s, at)));
  };
  /** Picks a video file and puts it at the start or the end of the timeline, then shows its first frame. */
  const addClip = (where: 'start' | 'end'): void => {
    player.pause();
    err.hidden = true;
    ctx.addClip().then((c) => {
      if (!alive || !c) return;
      clipUrls.set(c.id, c.mediaUrl);
      const before = history.state;
      commit(insertClip(before, { id: c.id, duration: c.durationSec, source: 'added', name: c.name }, where));
      seek(where === 'start' ? 0 : before.duration);
    }, (e: unknown) => { if (alive) showError(errorText(e)); });
  };
  const doRemoveClip = (): void => {
    const s = history.state;
    const { clip, offset } = clipAt(s, now());
    if (clip.source !== 'added') return;
    commit(removeClip(s, clip.id));
    seek(offset);
  };
  const doUndo = (): void => { history.undo(); render(); };
  const doRedo = (): void => { history.redo(); render(); };
  const togglePlay = (): void => {
    if (player.paused) player.play(); else player.pause();
  };
  volumeInput.addEventListener('input', () => {
    volumeLevel.textContent = `${volumePercent()}%`;
    volume.set(volumePercent());
    exportBtn.disabled = !exportable(state());
  });
  // Released with the mouse: the keyboard goes back to the editor (Space, arrows…).
  volumeInput.addEventListener('pointerup', () => volumeInput.blur());
  /** Window closed to the notification area or minimized: the video stops instead of playing unseen. */
  const onVisibility = (): void => { if (document.hidden) player.pause(); };
  document.addEventListener('visibilitychange', onVisibility);

  playBtn.addEventListener('click', togglePlay);
  splitBtn.addEventListener('click', doSplit);
  deleteBtn.addEventListener('click', doToggle);
  undoBtn.addEventListener('click', doUndo);
  redoBtn.addEventListener('click', doRedo);
  addStartBtn.addEventListener('click', () => addClip('start'));
  addEndBtn.addEventListener('click', () => addClip('end'));
  removeClipBtn.addEventListener('click', doRemoveClip);
  backBtn.addEventListener('click', () => ctx.back());
  exportBtn.addEventListener('click', () => {
    if (!exportable(history.state)) return;
    let name: string | null;
    try {
      name = cleanOutputName(nameInput.value);
    } catch (e) {
      showError(errorText(e));
      nameInput.focus();
      return;
    }
    if (name === ctx.info.suggestedName) name = null;
    player.pause();
    exportBtn.disabled = true;
    err.hidden = true;
    ctx.exportRanges(rangesByClip(history.state), { name, volume: volumePercent() }).catch((e: unknown) => {
      showError(errorText(e));
      exportBtn.disabled = !exportable(history.state);
    });
  });
  video.addEventListener('seeked', () => { if (pieceAt(state(), now()) !== lastPiece) render(); else syncTime(); });

  // --- Scrubbing and trim handles (pointer) -------------------------------
  // Pressing the bar, the waveform or the time ruler above them moves the playhead; dragging scrubs.
  let scrubbing = false;
  const endScrub = (): void => { scrubbing = false; };
  for (const area of [timeline.lanes, timeline.ruler]) {
    area.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).classList.contains('handle')) return;
      scrubbing = true;
      area.setPointerCapture(e.pointerId);
      seek(timeAt(e));
    });
    area.addEventListener('pointermove', (e) => { if (scrubbing) seek(timeAt(e)); });
    area.addEventListener('pointerup', endScrub);
    area.addEventListener('pointercancel', endScrub);
  }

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
      player.seek(position(preview));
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
      player.seek(position(history.state));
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
      seek(now() + (key === 'arrowright' ? 1 : -1) * (e.shiftKey ? 1 : 0.1));
    }
  };
  document.addEventListener('keydown', onKey);

  // --- Playback preview: skip removed pieces while playing -----------------
  let raf = 0;
  const tick = (): void => {
    raf = requestAnimationFrame(tick);
    if (!player.paused) {
      player.tick();
      const at = now();
      const next = nextPlayableTime(state(), at);
      if (next === null) {
        player.pause();
        player.seek(keptRanges(state())[0]?.start ?? 0);
      } else if (next - at > 0.001) {
        player.seek(next);
      }
    }
    if (pieceAt(state(), now()) !== lastPiece) render(); else syncTime();
  };
  raf = requestAnimationFrame(tick);

  const section = el('section', { class: 'view editor' },
    el('h1', {}, t('editor.title')),
    err,
    video,
    el('div', { class: 'editor-row' }, playBtn, clock,
      el('label', { class: 'volume', title: t('editor.volumeHint') }, t('editor.volume'), volumeInput, volumeLevel),
      el('span', { class: 'spacer' }), timeline.zoomControls, fsBtn),
    timeline.overview,
    timeline.scroller,
    result,
    el('div', { class: 'editor-row wrap' }, splitBtn, deleteBtn, undoBtn, redoBtn,
      el('span', { class: 'spacer' }), addStartBtn, addEndBtn, removeClipBtn),
    el('p', { class: 'muted small' }, t('editor.hint')),
    ctx.info.hasWebcam ? el('p', { class: 'muted small' }, t('editor.webcamNote')) : null,
    el('div', { class: 'actions' },
      el('label', { class: 'output-name' }, el('span', { class: 'muted' }, t('editor.fileName')), nameInput, el('span', { class: 'muted' }, '.mp4')),
      backBtn, exportBtn));
  root.append(section);
  render();

  return {
    destroy(): void {
      alive = false;
      timeline.destroy();
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVisibility);
      if (document.fullscreenElement === section) void document.exitFullscreen().catch(() => undefined);
      player.pause();
      video.removeAttribute('src');
      video.load();
      volume.destroy();
    },
  };
}
