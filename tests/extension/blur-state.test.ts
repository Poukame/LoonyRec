// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from 'vitest';
import { BLUR_ATTR, BLUR_CSS, BlurState } from '../../extension/src/blur-state';

const LIST = '<ul><li>1</li><li>2</li><li>3</li></ul>';

beforeEach(() => {
  document.body.innerHTML = LIST;
});

test('BLUR_CSS blurs 12px', () => {
  expect(BLUR_CSS).toBe('[data-myloom-blur]{filter:blur(12px)!important}');
});

test('toggle adds then removes blur', () => {
  const state = new BlurState(document);
  const li = document.querySelectorAll('li')[1];
  state.toggle(li);
  expect(li.hasAttribute(BLUR_ATTR)).toBe(true);
  expect(state.selectors.length).toBe(1);
  state.toggle(li);
  expect(li.hasAttribute(BLUR_ATTR)).toBe(false);
  expect(state.selectors.length).toBe(0);
});

test('clear removes all', () => {
  const state = new BlurState(document);
  document.querySelectorAll('li').forEach((li) => state.toggle(li));
  expect(state.selectors.length).toBe(3);
  state.clear();
  expect(state.selectors.length).toBe(0);
  expect(document.querySelectorAll(`[${BLUR_ATTR}]`).length).toBe(0);
});

test('reapplies blur after re-render', () => {
  const state = new BlurState(document);
  state.toggle(document.querySelectorAll('li')[1]);
  document.querySelector('ul')!.innerHTML = '<li>1</li><li>2</li><li>3</li>';
  expect(document.querySelectorAll(`[${BLUR_ATTR}]`).length).toBe(0);
  state.applyAll();
  const lis = document.querySelectorAll('li');
  expect(lis[1].hasAttribute(BLUR_ATTR)).toBe(true);
  expect(lis[0].hasAttribute(BLUR_ATTR)).toBe(false);
});

test('applyAll ignores selectors without match or invalid', () => {
  const state = new BlurState(document, ['#nope', 'li:nth-of-type(2)', ':::bad']);
  expect(() => state.applyAll()).not.toThrow();
  expect(document.querySelectorAll(`[${BLUR_ATTR}]`).length).toBe(1);
  expect(state.selectors.length).toBe(3);
});

test('initial selectors are applied by applyAll', () => {
  const state = new BlurState(document, ['li:nth-of-type(3)']);
  state.applyAll();
  expect(document.querySelectorAll('li')[2].hasAttribute(BLUR_ATTR)).toBe(true);
});

test('onChange fires with selectors', () => {
  const state = new BlurState(document);
  const cb = vi.fn();
  state.onChange(cb);
  const li = document.querySelectorAll('li')[0];
  state.toggle(li);
  expect(cb).toHaveBeenLastCalledWith(state.selectors);
  expect(cb.mock.calls[0][0].length).toBe(1);
  state.clear();
  expect(cb).toHaveBeenLastCalledWith([]);
});

test('un-toggle after a sibling was inserted leaves no stale selector', () => {
  const state = new BlurState(document);
  const li = document.querySelectorAll('li')[1];
  state.toggle(li); // li:nth-of-type(2)
  const extra = document.createElement('li');
  document.querySelector('ul')!.insertBefore(extra, document.querySelector('li'));
  state.toggle(li); // path is now nth-of-type(3)
  expect(state.selectors).toEqual([]);
  state.applyAll();
  expect(document.querySelectorAll(`[${BLUR_ATTR}]`).length).toBe(0);
});

test('toggling an already-listed selector adds no duplicate', () => {
  const state = new BlurState(document, ['li:nth-of-type(2)']);
  const lis = document.querySelectorAll('li');
  state.toggle(lis[1]);
  state.toggle(lis[1]);
  state.toggle(lis[1]);
  expect(state.selectors.filter((s) => s === 'ul > li:nth-of-type(2)').length).toBeLessThanOrEqual(1);
  const a = new BlurState(document);
  a.toggle(lis[0]);
  lis[0].removeAttribute(BLUR_ATTR);
  a.toggle(lis[0]);
  expect(a.selectors.length).toBe(1);
});
