import { frameRect, isDrawableZone, rectFromPoints, type Point } from '../../shared/geometry';
import type { OverlayView } from '../../shared/ipc';
import { t } from '../../shared/i18n';
import type { Rect } from '../../shared/types';
import { initI18n } from '../i18n';

initI18n();

// Tout est en coordonnées page : le main convertit vers/depuis les coordonnées écran.
const api = window.myloom.overlay;
const body = document.body;
const layer = document.getElementById('layer') as HTMLDivElement;
const draft = document.getElementById('draft') as HTMLDivElement;
const dims = document.getElementById('dims') as HTMLSpanElement;
const banner = document.getElementById('banner') as HTMLDivElement;
const digit = document.getElementById('digit') as HTMLDivElement;
const clearBtn = document.getElementById('clear') as HTMLButtonElement;
const doneBtn = document.getElementById('done') as HTMLButtonElement;

const DIMS_ROOM = 28; // px nécessaires au-dessus du tracé pour y afficher ses dimensions

let view: OverlayView = { mode: 'hidden', seq: 0 };
let zones: Rect[] = [];          // zones Blur en cours d'édition
let answered = false;            // une seule réponse par vue
let drag: { start: Point; pointerId: number } | null = null;

const place = (el: HTMLElement, r: Rect): void => {
  el.style.left = `${r.x}px`;
  el.style.top = `${r.y}px`;
  el.style.width = `${r.w}px`;
  el.style.height = `${r.h}px`;
};

function frameEl(zone: Rect): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'frame';
  place(el, frameRect(zone));
  return el;
}

function zoneEl(zone: Rect, index: number): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'zone';
  place(el, zone);
  const frame = document.createElement('div');
  frame.className = 'frame';
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'remove';
  remove.textContent = '×';
  remove.dataset['i18nTitle'] = 'overlay.removeZone';
  remove.title = t('overlay.removeZone');
  remove.addEventListener('click', () => {
    zones.splice(index, 1);
    render();
  });
  el.append(frame, remove);
  return el;
}

function render(): void {
  body.dataset.mode = view.mode;
  switch (view.mode) {
    case 'frames':
      layer.replaceChildren(...view.zones.map(frameEl));
      break;
    case 'countdown':
      layer.replaceChildren(...view.zones.map(frameEl));
      digit.textContent = String(view.digit);
      digit.style.left = `${view.center.x}px`;
      digit.style.top = `${view.center.y}px`;
      break;
    case 'blur':
      layer.replaceChildren(...zones.map(zoneEl));
      banner.style.left = `${view.banner.x + view.banner.w / 2}px`;
      banner.style.top = `${view.banner.y + 16}px`;
      break;
    default:
      layer.replaceChildren();
  }
}

function endDrag(): void {
  drag = null;
  body.classList.remove('dragging');
}

api.onView((v) => {
  view = v;
  answered = false;
  endDrag();
  if (v.mode === 'blur') zones = v.zones.map((z) => ({ ...z }));
  if (v.mode === 'select' || v.mode === 'blur') window.focus();
  render();
});

function finish(): void {
  if (answered) return;
  if (view.mode === 'select') api.selected(view.seq, null);
  else if (view.mode === 'blur') api.blurDone(view.seq, zones);
  else return;
  answered = true;
}

// --- Tracé ----------------------------------------------------------------
const interactive = (): boolean => (view.mode === 'select' || view.mode === 'blur') && !answered;

body.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !interactive()) return;
  if ((e.target as HTMLElement).closest('#banner, .remove')) return;
  body.setPointerCapture(e.pointerId);
  drag = { start: { x: e.clientX, y: e.clientY }, pointerId: e.pointerId };
});

body.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const r = rectFromPoints(drag.start, { x: e.clientX, y: e.clientY });
  body.classList.add('dragging');
  place(draft, r);
  draft.classList.toggle('near-top', r.y < DIMS_ROOM);
  dims.textContent = `${r.w} × ${r.h}`;
});

body.addEventListener('pointerup', (e) => {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const r = rectFromPoints(drag.start, { x: e.clientX, y: e.clientY });
  endDrag();
  if (!isDrawableZone(r) || !interactive()) return; // < 8×8 : ignoré
  if (view.mode === 'select') {
    answered = true;
    api.selected(view.seq, r);
  } else {
    zones.push(r);
    render();
  }
});
body.addEventListener('pointercancel', endDrag);
body.addEventListener('lostpointercapture', endDrag);
window.addEventListener('blur', endDrag);

// --- Clavier et bandeau ------------------------------------------------------
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  if (drag) endDrag();
  finish();
});

clearBtn.addEventListener('click', () => {
  zones = [];
  render();
});
doneBtn.addEventListener('click', finish);
