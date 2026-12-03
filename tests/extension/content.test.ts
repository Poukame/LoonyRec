// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { BLUR_ATTR } from '../../extension/src/blur-state';
import type { KV } from '../../extension/src/blur-store';
import { startContent } from '../../extension/src/content-core';

const LIST = '<ul><li>1</li><li>2</li><li>3</li></ul>';

function fakeKV(initial: Record<string, string[]> = {}) {
  const m = new Map(Object.entries(initial));
  const kv: KV = {
    get: async (k) => m.get(k),
    set: vi.fn(async (k: string, v: string[]) => void m.set(k, v)),
    remove: vi.fn(async (k: string) => void m.delete(k)),
  };
  return { kv, m };
}

const started: Array<{ stop(): void }> = [];

function setup(initial: Record<string, string[]> = {}, loc = { origin: 'https://a.com', pathname: '/x' }) {
  const { kv, m } = fakeKV(initial);
  let handler: (msg: { type?: string }) => void = () => {};
  const content = startContent({
    doc: document,
    kv,
    getLocation: () => loc,
    runtime: { onMessage: { addListener: (cb) => (handler = cb) } },
  });
  started.push(content);
  return { kv, m, content, loc, send: (type: string) => handler({ type }) };
}

const blurred = () => document.querySelectorAll(`[${BLUR_ATTR}]`).length;

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = LIST;
});
afterEach(() => {
  for (const c of started.splice(0)) c.stop();
  vi.useRealTimers();
  document.head.innerHTML = '';
  document.querySelectorAll('style').forEach((e) => e.remove());
});

test('saved selectors are loaded and applied', async () => {
  const { content } = setup({ 'https://a.com/x': ['ul > li:nth-of-type(2)'] });
  await content.ready;
  expect(document.querySelectorAll('li')[1].hasAttribute(BLUR_ATTR)).toBe(true);
  expect(document.head.querySelector('style')!.textContent).toContain('blur(12px)');
});

test('onChange saves under the current key, removes when empty', async () => {
  const { content, kv } = setup();
  await content.ready;
  content.state.toggle(document.querySelectorAll('li')[0]);
  expect(kv.set).toHaveBeenCalledWith('https://a.com/x', expect.any(Array));
  content.state.clear();
  expect(kv.remove).toHaveBeenCalledWith('https://a.com/x');
});

test('message toggles the toolbar', async () => {
  const { content, send } = setup();
  await content.ready;
  send('toggle-toolbar');
  await vi.advanceTimersByTimeAsync(0);
  expect(content.toolbar.isOpen).toBe(true);
  send('toggle-toolbar');
  await vi.advanceTimersByTimeAsync(0);
  expect(content.toolbar.isOpen).toBe(false);
  send('other');
  await vi.advanceTimersByTimeAsync(0);
  expect(content.toolbar.isOpen).toBe(false);
});

test('reapplies blur after re-render', async () => {
  const { content } = setup({ 'https://a.com/x': ['ul > li:nth-of-type(2)'] });
  await content.ready;
  document.querySelector('ul')!.innerHTML = '<li>1</li><li>2</li><li>3</li>';
  await vi.advanceTimersByTimeAsync(0);
  expect(blurred()).toBe(0);
  await vi.advanceTimersByTimeAsync(350);
  expect(document.querySelectorAll('li')[1].hasAttribute(BLUR_ATTR)).toBe(true);
  expect(blurred()).toBe(1);
});

test('continuous mutations still re-apply (max wait)', async () => {
  const { content } = setup({ 'https://a.com/x': ['ul > li:nth-of-type(2)'] });
  await content.ready;
  document.querySelector('ul')!.innerHTML = '<li>1</li><li>2</li><li>3</li>';
  // une mutation toutes les 100 ms : l'anti-rebond seul ne se déclencherait jamais
  for (let i = 0; i < 15; i++) {
    await vi.advanceTimersByTimeAsync(100);
    document.body.appendChild(document.createElement('i'));
  }
  expect(document.querySelectorAll('li')[1].hasAttribute(BLUR_ATTR)).toBe(true);
});

test('own attribute changes do not trigger re-application loops', async () => {
  const { content } = setup();
  await content.ready;
  const spy = vi.spyOn(content.state, 'applyAll');
  content.state.toggle(document.querySelectorAll('li')[0]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(spy).not.toHaveBeenCalled();
});

test('URL change (pushState) loads the selectors of the new key and saves under it', async () => {
  const { content, loc, kv } = setup({
    'https://a.com/x': ['ul > li:nth-of-type(1)'],
    'https://a.com/y': ['ul > li:nth-of-type(3)'],
  });
  await content.ready;
  expect(document.querySelectorAll('li')[0].hasAttribute(BLUR_ATTR)).toBe(true);
  loc.pathname = '/y';
  document.body.appendChild(document.createElement('i'));
  await vi.advanceTimersByTimeAsync(400);
  const lis = document.querySelectorAll('li');
  expect(lis[0].hasAttribute(BLUR_ATTR)).toBe(false);
  expect(lis[2].hasAttribute(BLUR_ATTR)).toBe(true);
  content.state.toggle(lis[1]);
  expect(kv.set).toHaveBeenLastCalledWith('https://a.com/y', expect.arrayContaining([expect.stringContaining('li:nth-of-type(2)')]));
});

/** Règle injectée (feuille de style construite à partir des sélecteurs), '' si aucune. */
const sheetText = (): string => document.querySelector('style[data-myloom-blur-sheet]')?.textContent ?? '';

test('a re-rendered node is blurred at once by the stylesheet, without waiting for the debounce', async () => {
  const { content } = setup({ 'https://a.com/x': ['ul > li:nth-of-type(2)'] });
  await content.ready;
  document.querySelector('ul')!.innerHTML = '<li>1</li><li>2</li><li>3</li>';
  const li = document.querySelectorAll('li')[1];
  expect(li.hasAttribute(BLUR_ATTR)).toBe(false); // attribute only after the debounce
  const rule = sheetText();
  expect(rule).toBe('ul > li:nth-of-type(2){filter:blur(12px)!important}');
  expect(li.matches(rule.slice(0, rule.indexOf('{')))).toBe(true);
  expect(getComputedStyle(li).filter).toBe('blur(12px)');
  expect(getComputedStyle(document.querySelectorAll('li')[0]).filter).not.toBe('blur(12px)');
});

test('an invalid saved selector does not stop the others from being blurred', async () => {
  const { content } = setup({ 'https://a.com/x': ['li:::bad', 'ul > li:nth-of-type(3)'] });
  await content.ready;
  expect(sheetText()).toBe('ul > li:nth-of-type(3){filter:blur(12px)!important}');
});

test('the stylesheet follows toggles, clear and page changes', async () => {
  const { content, loc } = setup({ 'https://a.com/y': ['ul > li:nth-of-type(3)'] });
  await content.ready;
  expect(sheetText()).toBe('');
  content.state.toggle(document.querySelectorAll('li')[0]);
  expect(sheetText()).toContain('li:nth-of-type(1)');
  content.state.clear();
  expect(sheetText()).toBe('');
  loc.pathname = '/y';
  await content.checkKey();
  expect(sheetText()).toBe('ul > li:nth-of-type(3){filter:blur(12px)!important}');
});

test('document_start: the stylesheet is installed before <body> exists and put back if removed', async () => {
  const body = document.body;
  body.remove();
  const { content } = setup({ 'https://a.com/x': ['ul > li:nth-of-type(2)'] });
  await content.ready;
  const sheet = document.querySelector('style[data-myloom-blur-sheet]')!;
  expect(sheet.isConnected).toBe(true);
  expect(sheetText()).toContain('li:nth-of-type(2)');
  document.documentElement.appendChild(body);
  sheet.remove();
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector('style[data-myloom-blur-sheet]')).not.toBeNull();
});

test('works when document.body is null', async () => {
  const body = document.body;
  body.remove();
  expect(() => setup()).not.toThrow();
  document.documentElement.appendChild(body);
});
