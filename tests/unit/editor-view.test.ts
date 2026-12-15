// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mountEditor, type EditorHandle } from '../../src/renderer/home/views/editor';

// Labels are French here (see tests/setup-locale.ts).
const SPLIT = 'Couper ici';
const DELETE = 'Supprimer';
const RESTORE = 'Restaurer';
const UNDO = 'Annuler';

let root: HTMLElement;
let handle: EditorHandle;
let video: HTMLVideoElement;
let time = 0;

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
    info: { mediaUrl: 'x://video.mp4', durationSec: 12, hasWebcam: false },
    exportRanges: vi.fn(async () => undefined),
    back: vi.fn(),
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
});
