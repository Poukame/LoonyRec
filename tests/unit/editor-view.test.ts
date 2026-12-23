// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi, type Mock } from 'vitest';
import type { AddClipsResult } from '../../src/shared/home-model';
import { mountEditor, type EditorHandle } from '../../src/renderer/home/views/editor';

// Labels are French here (see tests/setup-locale.ts).
const SPLIT = 'Couper ici';
const DELETE = 'Supprimer';
const RESTORE = 'Restaurer';
const UNDO = 'Annuler';

let root: HTMLElement;
let handle: EditorHandle;
let exportRanges: ReturnType<typeof vi.fn>;
let video: HTMLVideoElement;
let time = 0;
let waveform: { resolve(d: { peaksPerSec: number; peaks: Uint8Array } | null): void; reject(e: Error): void };

const frame = (): Promise<void> => new Promise((r) => setTimeout(r, 40));
const btn = (label: string): HTMLButtonElement => {
  const b = Array.from(root.querySelectorAll('button')).find((x) => x.textContent === label);
  if (!b) throw new Error(`no button ${label}`);
  return b;
};
const cuts = (): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>('.handle.cut'));
const pieceCount = (): number => root.querySelectorAll('.piece').length;

/** Moves the playhead, as the video would, and lets the editor notice. */
async function seekTo(t: number): Promise<void> {
  time = t;
  await frame();
}

beforeEach(async () => {
  time = 0;
  document.body.innerHTML = '<main id="app"></main>';
  root = document.getElementById('app') as HTMLElement;
  // happy-dom has no pointer capture and no layout: the timeline is 1000 px wide, starting at x = 0.
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 44, width: 1000, height: 44, x: 0, y: 0, toJSON: () => ({}) });
  handle = mountEditor(root, {
    info: { mediaUrl: 'x://video.mp4', durationSec: 12, hasWebcam: false, suggestedName: 'clip_edited' },
    exportRanges: (exportRanges = vi.fn(async () => undefined)),
    back: vi.fn(),
    loadWaveform: () => new Promise((resolve, reject) => { waveform = { resolve, reject }; }),
    addClips: vi.fn(async () => ({ clips: [{ id: 'c1', name: 'outro.mp4', durationSec: 6, hasAudio: false, mediaUrl: 'x://clip/c1' }], failed: [] })),
  });
  video = root.querySelector('video') as HTMLVideoElement;
  Object.defineProperty(video, 'currentTime', { configurable: true, get: () => time, set: (x: number) => { time = x; } });
  Object.defineProperty(video, 'paused', { configurable: true, get: () => true });
  await frame();
});
afterEach(() => handle.destroy());

describe('editor view', () => {
  test('Split follows the playhead: disabled at the very start, enabled once it is inside the video', async () => {
    expect(btn(SPLIT).disabled).toBe(true);
    await seekTo(5);
    expect(btn(SPLIT).disabled).toBe(false);
    await seekTo(11.98);
    expect(btn(SPLIT).disabled).toBe(true);
  });

  test('splitting adds a white handle at the cut', async () => {
    await seekTo(6);
    btn(SPLIT).click();
    expect(pieceCount()).toBe(2);
    expect(cuts()).toHaveLength(1);
    expect(Number.parseFloat(cuts()[0].style.left)).toBeCloseTo(50, 1);
  });

  test('Split keeps working after a part was deleted', async () => {
    await seekTo(4); btn(SPLIT).click();
    await seekTo(8); btn(SPLIT).click();
    await seekTo(6); btn(DELETE).click(); // the middle part is now removed
    await seekTo(2);
    expect(btn(SPLIT).disabled).toBe(false);
    btn(SPLIT).click();
    expect(pieceCount()).toBe(4);
    await seekTo(10);
    expect(btn(SPLIT).disabled).toBe(false);
  });

  test('Delete cannot remove the last kept part; a removed part offers Restore', async () => {
    await seekTo(3);
    expect(btn(DELETE).disabled).toBe(true); // the whole video is one part
    btn(SPLIT).click();
    expect(btn(DELETE).disabled).toBe(false);
    await seekTo(8);
    btn(DELETE).click();
    await seekTo(1);
    expect(btn(DELETE).disabled).toBe(true); // 0–3 is now the only kept part
    await seekTo(9);
    expect(btn(RESTORE).disabled).toBe(false);
    btn(RESTORE).click();
    await seekTo(3);
    expect(btn(DELETE).disabled).toBe(false);
  });

  test('dragging the white handle of a cut moves the cut, in one undoable step', async () => {
    await seekTo(4);
    btn(SPLIT).click(); // cut at 4 s = 33.3 %
    const h = cuts()[0];
    h.dispatchEvent(new MouseEvent('pointerdown', { clientX: 333, bubbles: true }));
    h.dispatchEvent(new MouseEvent('pointermove', { clientX: 600, bubbles: true }));
    expect(Number.parseFloat(cuts()[0].style.left)).toBeCloseTo(60, 1);
    expect(time).toBeCloseTo(7.2, 1); // the preview shows the frame under the handle
    h.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    expect(cuts()[0]).toBe(h); // same element: a drag never loses its handle
    btn(UNDO).click();
    expect(Number.parseFloat(cuts()[0].style.left)).toBeCloseTo(33.3, 1);
    btn(UNDO).click();
    expect(cuts()).toHaveLength(0);
  });

  test('a cut handle moves with the arrow keys', async () => {
    await seekTo(6);
    btn(SPLIT).click();
    cuts()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(Number.parseFloat(cuts()[0].style.left)).toBeCloseTo((6.1 / 12) * 100, 1);
  });

  const zoomLevel = (): string => root.querySelector('.zoom-level')?.textContent ?? '';
  const waveMessage = (): HTMLElement => root.querySelector('.wave-msg') as HTMLElement;
  const labelled = (label: string): HTMLButtonElement => root.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
  const key = (k: string): void => { document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); };

  test('the zoom buttons and keys double, halve and reset the zoom, within ×1 to ×32', () => {
    expect(zoomLevel()).toBe('×1');
    expect(labelled('Dézoomer').disabled).toBe(true);
    labelled('Zoomer').click();
    expect(zoomLevel()).toBe('×2');
    key('+');
    key('=');
    expect(zoomLevel()).toBe('×8');
    for (let i = 0; i < 5; i++) key('+');
    expect(zoomLevel()).toBe('×32');
    expect(labelled('Zoomer').disabled).toBe(true);
    key('-');
    expect(zoomLevel()).toBe('×16');
    key('0');
    expect(zoomLevel()).toBe('×1');
  });

  test('zooming widens the scrolled timeline, so the bar and the waveform grow together', () => {
    const inner = root.querySelector('.tl-inner') as HTMLElement;
    labelled('Zoomer').click();
    labelled('Zoomer').click();
    expect(inner.style.width).toBe('400%');
    expect(inner.querySelector('.track')).not.toBeNull();
    expect(inner.querySelector('.wave')).not.toBeNull();
  });

  test('the waveform shows a message while loading, and for a video without sound', async () => {
    expect(waveMessage().hidden).toBe(false);
    expect(waveMessage().textContent).toBe('Lecture du son…');
    waveform.resolve(null);
    await frame();
    expect(waveMessage().textContent).toBe('Cette vidéo n’a pas de son');
  });

  test('the message goes away once the sound is read', async () => {
    waveform.resolve({ peaksPerSec: 10, peaks: new Uint8Array(120).fill(128) });
    await frame();
    expect(waveMessage().hidden).toBe(true);
  });

  test('a waveform that cannot be read says so', async () => {
    waveform.reject(new Error('boom'));
    await frame();
    expect(waveMessage().textContent).toBe('La forme d’onde n’a pas pu être lue.');
  });

  test('pressing on the time ruler above the bar moves the playhead too', async () => {
    const ruler = root.querySelector('.ruler') as HTMLElement;
    ruler.dispatchEvent(new PointerEvent('pointerdown', { clientX: 250, bubbles: true, pointerId: 1 }));
    expect(time).toBeCloseTo(3, 5);
    ruler.dispatchEvent(new PointerEvent('pointermove', { clientX: 750, bubbles: true, pointerId: 1 }));
    expect(time).toBeCloseTo(9, 5);
  });

  test('pressing on the overview strip moves the playhead', async () => {
    const ov = root.querySelector('.overview') as HTMLElement;
    ov.dispatchEvent(new PointerEvent('pointerdown', { clientX: 500, bubbles: true, pointerId: 1 }));
    expect(time).toBeCloseTo(6, 5);
  });

  test('pressing on the waveform moves the playhead, like the timeline bar', async () => {
    const wave = root.querySelector('.wave') as HTMLElement;
    wave.dispatchEvent(new PointerEvent('pointerdown', { clientX: 500, bubbles: true, pointerId: 1 }));
    expect(time).toBeCloseTo(6, 5);
  });

  test('a video added at the end is a new part of the timeline, exported after the recording, and can be taken out', async () => {
    btn('+ Vidéos à la fin').click();
    await frame();
    expect(pieceCount()).toBe(2);
    const added = root.querySelector('.piece.added') as HTMLElement;
    expect(added.title).toBe('Vidéo ajoutée : outro.mp4');
    expect(Number.parseFloat(added.style.left)).toBeCloseTo((12 / 18) * 100, 1);
    expect(video.getAttribute('src')).toBe('x://clip/c1'); // the preview shows the added video
    const remove = btn('Retirer cette vidéo');
    expect(remove.hidden).toBe(false);
    btn('Exporter').click();
    expect(exportRanges).toHaveBeenCalledWith([{ clipId: 'rec', start: 0, end: 12 }, { clipId: 'c1', start: 0, end: 6 }], { name: null, volume: 100 });
    remove.click();
    await frame();
    expect(pieceCount()).toBe(1);
    btn(UNDO).click();
    expect(pieceCount()).toBe(2);
  });

  const input = (label: string): HTMLInputElement => root.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;
  const setVolume = (v: number): void => { input('Volume').value = String(v); input('Volume').dispatchEvent(new Event('input', { bubbles: true })); };

  test('changing the volume alone can be exported, and is heard in the preview', () => {
    expect(btn('Exporter').disabled).toBe(true);
    setVolume(50);
    expect(video.volume).toBeCloseTo(0.5, 5);
    expect(root.querySelector('.volume-level')?.textContent).toBe('50%');
    btn('Exporter').click();
    expect(exportRanges).toHaveBeenCalledWith([{ clipId: 'rec', start: 0, end: 12 }], { name: null, volume: 50 });
  });

  test('back at 100 % with no cut there is nothing to export', () => {
    setVolume(50);
    setVolume(100);
    expect(btn('Exporter').disabled).toBe(true);
  });

  test('the file name can be changed before the export; an impossible one is refused with a message', () => {
    setVolume(80);
    expect(input('Nom du fichier').value).toBe('clip_edited');
    input('Nom du fichier').value = 'a/b';
    btn('Exporter').click();
    expect(exportRanges).not.toHaveBeenCalled();
    expect(root.querySelector('.banner.error')?.textContent).toContain('nom de fichier');
    input('Nom du fichier').value = 'Ma démo.mp4';
    btn('Exporter').click();
    expect(exportRanges).toHaveBeenCalledWith(expect.anything(), { name: 'Ma démo', volume: 80 });
  });

  test('typing in the name field does not trigger the editor shortcuts', async () => {
    await seekTo(5);
    input('Nom du fichier').dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true }));
    expect(pieceCount()).toBe(1);
  });

  const at = (type: string, x: number): PointerEvent => new PointerEvent(type, { clientX: x, bubbles: true, pointerId: 1 });
  const press = (n: number, x: number): void => { root.querySelectorAll('.piece')[n].dispatchEvent(at('pointerdown', x)); };
  const lanes = (): HTMLElement => root.querySelector('.lanes') as HTMLElement;
  const mark = (): HTMLElement => root.querySelector('.drop-mark') as HTMLElement;

  test('dragging a part of the bar moves it, in one undoable step', async () => {
    await seekTo(3);
    btn(SPLIT).click(); // 0-3 | 3-12
    press(0, 100);
    lanes().dispatchEvent(at('pointermove', 900));
    expect(mark().hidden).toBe(false);
    expect(Number.parseFloat(mark().style.left)).toBeCloseTo(100, 1);
    lanes().dispatchEvent(at('pointerup', 900));
    expect(mark().hidden).toBe(true);
    btn('Exporter').click();
    expect(exportRanges).toHaveBeenCalledWith([{ clipId: 'rec', start: 3, end: 12 }, { clipId: 'rec', start: 0, end: 3 }], { name: null, volume: 100 });
    expect(time).toBeCloseTo(0, 5); // the preview shows the moved part
    btn(UNDO).click();
    expect(cuts()).toHaveLength(1);
    expect(btn('Exporter').disabled).toBe(true);
  });

  test('a simple press on a part only moves the playhead; Escape puts a held part back', async () => {
    await seekTo(3);
    btn(SPLIT).click();
    press(1, 500);
    lanes().dispatchEvent(at('pointermove', 502));
    lanes().dispatchEvent(at('pointerup', 502));
    expect(time).toBeCloseTo(6, 5);
    press(0, 100);
    lanes().dispatchEvent(at('pointermove', 900));
    key('Escape');
    lanes().dispatchEvent(at('pointerup', 900));
    expect(btn('Exporter').disabled).toBe(true);
  });

  test('with a single part, dragging the bar scrubs', () => {
    press(0, 100);
    lanes().dispatchEvent(at('pointermove', 750));
    expect(time).toBeCloseTo(9, 5);
    expect(mark().hidden).toBe(true);
  });
});

describe('standalone editor', () => {
  const clips = ['1', '2', '3'].map((n) => ({ id: `c${n}`, name: `${n}.mp4`, durationSec: 4, hasAudio: false, mediaUrl: `x://clip/c${n}` }));
  let addClips: Mock<(files?: File[]) => Promise<AddClipsResult>>;

  beforeEach(() => {
    handle.destroy();
    root.replaceChildren();
    addClips = vi.fn(async () => ({ clips, failed: ['notes.txt', 'x.zip'] }));
    handle = mountEditor(root, {
      info: { mediaUrl: null, durationSec: 0, hasWebcam: false, suggestedName: 'montage' },
      exportRanges: (exportRanges = vi.fn(async () => undefined)), back: vi.fn(), loadWaveform: async () => null, addClips,
    });
  });
  const zone = (): HTMLElement => root.querySelector('.drop-zone') as HTMLElement;

  test('opens empty, takes several files at once and names those it cannot use', async () => {
    expect(zone().hidden).toBe(false);
    expect((root.querySelector('video') as HTMLElement).hidden).toBe(true);
    expect(btn('Exporter').disabled).toBe(true);
    btn('Choisir des fichiers').click();
    await frame();
    expect(zone().hidden).toBe(true);
    expect(Array.from(root.querySelectorAll('.piece-name')).map((x) => x.textContent)).toEqual(['1.mp4', '2.mp4', '3.mp4']);
    expect(root.querySelector('.banner.error')?.textContent).toContain('notes.txt, x.zip');
    btn('Exporter').click();
    expect(exportRanges).toHaveBeenCalledWith(clips.map((c) => ({ clipId: c.id, start: 0, end: 4 })), { name: null, volume: 100 });
    btn(UNDO).click(); // all of them in one step
    await frame();
    expect(zone().hidden).toBe(false);
    btn('Rétablir').click();
    expect(pieceCount()).toBe(3);
  });

  test('files dropped on the editor are added', async () => {
    const file = new File(['x'], '1.mp4');
    const e = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'dataTransfer', { value: { types: ['Files'], files: [file] } });
    zone().dispatchEvent(e);
    await frame();
    expect(e.defaultPrevented).toBe(true);
    expect(addClips).toHaveBeenCalledWith([file]);
    expect(pieceCount()).toBe(3);
  });
});
