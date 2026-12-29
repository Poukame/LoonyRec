// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from 'vitest';
import { mountSettings } from '../../src/renderer/home/views/settings';
import { defaultSettings } from '../../src/main/settings';

const saveSettings = vi.fn(async (_patch: unknown) => ({ ok: true }));

async function mount(micGainDb: number) {
  (window as unknown as { myloom: unknown }).myloom = { app: { version: '0' } };
  const api = { getSettings: async () => ({ ...defaultSettings('/d'), micGainDb }), captureShortcuts: async () => {}, saveSettings };
  mountSettings(document.body, { api: api as never, close: () => {}, openAbout: () => {} });
  await vi.waitFor(() => expect(document.querySelector('input[type=range]')).not.toBeNull());
  const input = document.querySelector<HTMLInputElement>('input[type=range]')!;
  const button = (text: RegExp) => [...document.querySelectorAll('button')].find((b) => text.test(b.textContent ?? ''))!;
  return { input, label: () => document.querySelector('.mic-gain .label')!.textContent, button };
}

beforeEach(() => { document.body.replaceChildren(); saveSettings.mockClear(); });

test('mic gain: the value follows the slider and is saved', async () => {
  const v = await mount(11);
  expect(v.label()).toContain('+11 dB');
  expect([v.input.min, v.input.max, v.input.step]).toEqual(['-12', '30', '1']);
  v.input.value = '-4';
  v.input.dispatchEvent(new Event('input'));
  expect(v.label()).toContain('-4 dB');
  v.button(/^Enregistrer$/).click();
  expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({ micGainDb: -4 }));
});

test('mic gain: back to the standard level', async () => {
  const v = await mount(20);
  v.button(/standard/i).click();
  expect(v.label()).toContain('+11 dB');
  expect(v.input.value).toBe('11');
  v.button(/^Enregistrer$/).click();
  expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({ micGainDb: 11 }));
});

test('theme: follows the system by default, the choice is saved', async () => {
  const v = await mount(11);
  const select = document.querySelector<HTMLSelectElement>('select[aria-label="Thème"]')!;
  expect(select.value).toBe('system');
  select.value = 'light';
  select.dispatchEvent(new Event('change'));
  v.button(/^Enregistrer$/).click();
  expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({ theme: 'light' }));
});
