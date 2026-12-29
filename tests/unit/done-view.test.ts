// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from 'vitest';
import { mountDone } from '../../src/renderer/home/views/done';

function mount(publishYoutube: (path: string) => Promise<void>) {
  const api = { openFolder: vi.fn(async () => undefined), publishYoutube };
  mountDone(document.body, { api: api as never, result: { mainPath: '/v/a.mp4', webcamPath: null }, edit: () => {}, again: () => {} });
  return {
    button: [...document.querySelectorAll('button')].find((b) => /YouTube/.test(b.textContent ?? ''))!,
    hint: document.querySelector<HTMLElement>('[role=status]')!,
    error: document.querySelector<HTMLElement>('[role=alert]')!,
  };
}

beforeEach(() => document.body.replaceChildren());

test('publish to YouTube: sends the main video and explains the next step', async () => {
  const publish = vi.fn(async () => undefined);
  const v = mount(publish);
  expect(v.hint.hidden).toBe(true);
  v.button.click();
  await vi.waitFor(() => expect(v.hint.hidden).toBe(false));
  expect(publish).toHaveBeenCalledWith('/v/a.mp4');
  expect(v.error.hidden).toBe(true);
});

test('publish to YouTube: a failure is shown, without the hint', async () => {
  const v = mount(async () => { throw new Error('missing'); });
  v.button.click();
  await vi.waitFor(() => expect(v.error.hidden).toBe(false));
  expect(v.error.textContent).toBe('missing');
  expect(v.hint.hidden).toBe(true);
});
