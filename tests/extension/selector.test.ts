// @vitest-environment happy-dom
import { beforeEach, expect, test } from 'vitest';
import { cssPath } from '../../extension/src/selector';

beforeEach(() => {
  document.body.innerHTML = '';
});

test('cssPath is unique for siblings', () => {
  document.body.innerHTML = '<ul><li>a</li><li>b</li><li>c</li></ul>';
  for (const li of Array.from(document.querySelectorAll('li'))) {
    expect(document.querySelector(cssPath(li))).toBe(li);
  }
});

test('cssPath uses unique id', () => {
  document.body.innerHTML = '<div id="card"><span>x</span></div>';
  const span = document.querySelector('span')!;
  expect(cssPath(span).startsWith('#card')).toBe(true);
  expect(document.querySelector(cssPath(span))).toBe(span);
});

test('cssPath escapes ids', () => {
  document.body.innerHTML = '<div id="1:a"><p>x</p></div><div id="2 b"></div>';
  const el = document.getElementById('1:a')!;
  expect(() => cssPath(el)).not.toThrow();
  expect(document.querySelector(cssPath(el))).toBe(el);
  const p = document.querySelector('p')!;
  expect(document.querySelector(cssPath(p))).toBe(p);
});

test('cssPath ignores duplicated ids', () => {
  document.body.innerHTML = '<div id="d"><b>1</b></div><div id="d"><b>2</b></div>';
  for (const b of Array.from(document.querySelectorAll('b'))) {
    expect(document.querySelector(cssPath(b))).toBe(b);
  }
});

test('cssPath stops at body and handles deep nesting', () => {
  document.body.innerHTML = '<main><section><div><p>a</p><p>b</p></div></section></main>';
  const p = document.querySelectorAll('p')[1];
  expect(document.querySelector(cssPath(p))).toBe(p);
  expect(cssPath(document.body)).toBe('body');
});
