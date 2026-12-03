// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BLUR_ATTR, BlurState } from '../../extension/src/blur-state';
import { createToolbar } from '../../extension/src/toolbar';

beforeEach(() => {
  document.querySelectorAll('[data-myloom-toolbar]').forEach((h) => h.remove());
  document.body.innerHTML = '<a id="lnk" href="https://example.com/x">mail@example.com</a><button id="btn">Go</button><p id="p">hi</p>';
});

function btn(host: HTMLElement, label: string): HTMLButtonElement {
  const b = Array.from(host.shadowRoot!.querySelectorAll('button')).find((x) => x.textContent === label);
  if (!b) throw new Error(`no button ${label}`);
  return b as HTMLButtonElement;
}

const created: ReturnType<typeof createToolbar>[] = [];
afterEach(() => created.forEach((t) => t.close()));

function setup() {
  const state = new BlurState(document);
  const onClose = vi.fn();
  const tb = createToolbar(document, state, onClose);
  created.push(tb);
  return { state, onClose, tb };
}

test('open shows French labels and fixed host', () => {
  const { tb } = setup();
  tb.open();
  expect(tb.isOpen).toBe(true);
  expect(document.documentElement.contains(tb.host)).toBe(true);
  const labels = Array.from(tb.host.shadowRoot!.querySelectorAll('button')).map((b) => b.textContent);
  expect(labels).toEqual(['Sélectionner', 'Effacer', 'Terminé']);
  expect(tb.host.style.position).toBe('fixed');
  expect(tb.host.style.zIndex).toBe('2147483647');
});

test('select mode swallows page clicks', () => {
  const { tb, state } = setup();
  const pageListener = vi.fn();
  const b = document.getElementById('btn')!;
  b.addEventListener('click', pageListener);
  tb.open();
  const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
  b.dispatchEvent(ev);
  expect(pageListener).not.toHaveBeenCalled();
  expect(ev.defaultPrevented).toBe(true);
  expect(b.hasAttribute(BLUR_ATTR)).toBe(true);
  expect(state.selectors.length).toBe(1);
});

test('link click is prevented and blurred', () => {
  const { tb } = setup();
  tb.open();
  const a = document.getElementById('lnk')!;
  const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
  a.dispatchEvent(ev);
  expect(ev.defaultPrevented).toBe(true);
  expect(a.hasAttribute(BLUR_ATTR)).toBe(true);
});

test('clicking a blurred element again unblurs it', () => {
  const { tb } = setup();
  tb.open();
  const p = document.getElementById('p')!;
  p.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  p.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(p.hasAttribute(BLUR_ATTR)).toBe(false);
});

test('toolbar clicks never blur', () => {
  const { tb } = setup();
  tb.open();
  btn(tb.host, 'Effacer').click();
  btn(tb.host, 'Sélectionner').click();
  tb.host.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(document.querySelectorAll(`[${BLUR_ATTR}]`).length).toBe(0);
  expect(tb.host.hasAttribute(BLUR_ATTR)).toBe(false);
});

test('clear button removes blurs', () => {
  const { tb, state } = setup();
  tb.open();
  document.getElementById('p')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  btn(tb.host, 'Effacer').click();
  expect(document.querySelectorAll(`[${BLUR_ATTR}]`).length).toBe(0);
  expect(state.selectors).toEqual([]);
});

test('done keeps blur and removes toolbar', () => {
  const { tb, onClose } = setup();
  tb.open();
  const p = document.getElementById('p')!;
  p.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  btn(tb.host, 'Terminé').click();
  expect(document.documentElement.contains(tb.host)).toBe(false);
  expect(tb.isOpen).toBe(false);
  expect(p.hasAttribute(BLUR_ATTR)).toBe(true);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('after close, page clicks are no longer swallowed', () => {
  const { tb } = setup();
  const l = vi.fn();
  const b = document.getElementById('btn')!;
  b.addEventListener('click', l);
  tb.open();
  tb.close();
  b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  expect(l).toHaveBeenCalledTimes(1);
  expect(b.hasAttribute(BLUR_ATTR)).toBe(false);
});

test('escape closes toolbar', () => {
  const { tb, onClose } = setup();
  tb.open();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(tb.isOpen).toBe(false);
  expect(document.documentElement.contains(tb.host)).toBe(false);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('hover highlight follows element, is pointer-events none and inside the host', () => {
  const { tb } = setup();
  tb.open();
  const p = document.getElementById('p')!;
  p.getBoundingClientRect = () => ({ left: 10, top: 20, width: 100, height: 30, right: 110, bottom: 50, x: 10, y: 20, toJSON() {} }) as DOMRect;
  p.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
  const hl = tb.host.shadowRoot!.querySelector('.hl') as HTMLElement;
  expect(hl).toBeTruthy();
  expect(hl.style.display).not.toBe('none');
  expect(hl.style.width).toBe('100px');
  expect(hl.style.top).toBe('20px');
  expect(getComputedStyle(hl).pointerEvents).toBe('none');
  expect(p.hasAttribute(BLUR_ATTR)).toBe(false);
});

test('open twice is idempotent and close removes listeners', () => {
  const { tb } = setup();
  tb.open();
  tb.open();
  expect(document.querySelectorAll('[data-myloom-toolbar]').length).toBe(1);
  tb.close();
  tb.close();
  expect(document.querySelectorAll('[data-myloom-toolbar]').length).toBe(0);
});

test('clicking <html> or <body> is a no-op and never blurs the toolbar', () => {
  const { tb, state } = setup();
  tb.open();
  for (const t of [document.documentElement, document.body]) {
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
    t.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  }
  expect(state.selectors).toEqual([]);
  expect(document.querySelectorAll(`[${BLUR_ATTR}]`).length).toBe(0);
});

test('touch events are swallowed in select mode', () => {
  const { tb } = setup();
  const l = vi.fn();
  const b = document.getElementById('btn')!;
  b.addEventListener('touchstart', l);
  tb.open();
  const ev = new Event('touchstart', { bubbles: true, cancelable: true });
  b.dispatchEvent(ev);
  expect(l).not.toHaveBeenCalled();
  expect(ev.defaultPrevented).toBe(true);
});

test('listeners are on window in capture phase (beat page capture listeners on document)', () => {
  const { tb } = setup();
  const l = vi.fn();
  document.addEventListener('click', l, true);
  tb.open();
  document.getElementById('btn')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  document.removeEventListener('click', l, true);
  expect(l).not.toHaveBeenCalled();
});
