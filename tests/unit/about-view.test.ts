// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from 'vitest';
import { openAbout } from '../../src/renderer/home/views/about';
import type { AboutInfo, UpdateView } from '../../src/shared/update';

const view = (over: Partial<UpdateView> = {}): UpdateView => ({ state: 'idle', release: null, progress: 0, error: '', canInstall: true, ...over });
const newer = { version: '0.2.0', notes: '- **Fast** see [doc](https://x/y)\n- <img src=x>' };

function open(update = view()) {
  const api = { openLink: vi.fn(async () => undefined), updateAction: vi.fn(async () => undefined), saveSettings: vi.fn(async () => ({ ok: true })) };
  const info: AboutInfo = {
    version: '0.1.0', electron: '1', chrome: '2', node: '3', iconDataUrl: '', checkUpdates: true,
    installed: { date: '2026-12-29', notes: '- first' }, update,
  };
  const closed = vi.fn();
  const about = openAbout(api as never, info, closed);
  const button = (re: RegExp) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent ?? ''))!;
  return { api, about, closed, button, text: () => document.querySelector('dialog')?.textContent ?? '' };
}

beforeEach(() => document.body.replaceChildren());

test('links to the repository and the changelog', () => {
  const v = open();
  v.button(/Dépôt GitHub/).click();
  v.button(/Journal des modifications/).click();
  expect(v.api.openLink.mock.calls).toEqual([['https://github.com/Poukame/LoonyRec'], ['https://github.com/Poukame/LoonyRec/releases']]);
});

test('installed notes, then those of the newer version; its text is never read as HTML', () => {
  const v = open();
  expect(v.text()).toContain('version 0.1.0 (2026-12-29)');
  v.about.update(view({ state: 'available', release: newer }));
  expect(v.text()).toContain('version 0.2.0');
  expect(document.querySelector('.notes img')).toBeNull();
  v.button(/^doc$/).click();
  expect(v.api.openLink).toHaveBeenCalledWith('https://x/y');
});

test('the button follows the state of the update', () => {
  const v = open();
  const steps: Array<[Partial<UpdateView>, RegExp, string]> = [
    [{ state: 'available' }, /Mettre à jour/, 'install'],
    [{ state: 'available', canInstall: false }, /page de téléchargement/, 'page'],
    [{ state: 'downloading', progress: 40 }, /Annuler/, 'cancel'],
    [{ state: 'ready' }, /Redémarrer/, 'restart'],
    [{ state: 'installFailed', error: 'disque plein' }, /Réessayer/, 'install'],
  ];
  for (const [u, label, action] of steps) {
    v.about.update(view({ release: newer, ...u }));
    v.button(label).click();
    expect(v.api.updateAction).toHaveBeenLastCalledWith(action);
  }
  expect(v.text()).toContain('disque plein');
});

test('close removes the window', () => {
  const v = open();
  v.button(/Fermer/).click();
  expect(document.querySelector('dialog')).toBeNull();
  expect(v.closed).toHaveBeenCalled();
});
