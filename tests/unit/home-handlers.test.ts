import { beforeEach, describe, expect, test, vi } from 'vitest';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('electron', () => ({ BrowserWindow: class {}, desktopCapturer: {}, dialog: {}, screen: {}, shell: {} }));

const { createHomeHandlers, toDisplayInfos, toWindowInfos } = await import('../../src/main/windows/home');
const { defaultSettings } = await import('../../src/main/settings');

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'home-')); });

function setup(over: Record<string, unknown> = {}) {
  const calls: string[] = [];
  let zones = [{ x: 1, y: 2, w: 3, h: 4 }];
  const deps = {
    settingsFile: join(dir, 'settings.json'), desktopDir: dir,
    bubble: { setCamera: vi.fn(), setBackgroundBlur: vi.fn(), show: vi.fn(), hide: vi.fn() },
    overlay: {
      selectRegion: vi.fn(async () => ({ x: 0, y: 0, w: 5, h: 5 })),
      editBlur: vi.fn(async (z: unknown[]) => { calls.push(`edit:${z.length}`); return [...z, { x: 9, y: 9, w: 9, h: 9 }] as never; }),
      showFrames: vi.fn((z: unknown[]) => { calls.push(`frames:${z.length}`); }),
    },
    store: {
      listUnfinished: vi.fn(async () => [{ id: 'a', createdAt: 'x' }] as never),
      remove: vi.fn(async () => undefined),
    },
    zones: { get: () => zones, set: (z: typeof zones) => { zones = z; } },
    checkShortcuts: vi.fn(() => [] as never[]),
    startRecording: vi.fn(async () => undefined),
    finalizeSession: vi.fn(async () => undefined),
    ...over,
  };
  const system = { listDisplays: () => [], listWindows: async () => [], pickDirectory: async () => null, openFolder: async () => undefined };
  return { deps, h: createHomeHandlers(deps as never, system), calls, getZones: () => zones };
}

describe('home handlers', () => {
  test('editBlur : édite les zones courantes puis montre les cadres du résultat', async () => {
    const { h, calls, getZones } = setup();
    expect(await h.editBlur()).toHaveLength(2);
    expect(calls).toEqual(['edit:1', 'frames:2']);
    expect(getZones()).toHaveLength(2);
  });

  test('setCamera relaie à la bulle et l\'affiche seulement si une caméra est choisie', () => {
    const { h, deps } = setup();
    h.setCamera('cam');
    expect(deps.bubble.setCamera).toHaveBeenCalledWith('cam');
    expect(deps.bubble.show).toHaveBeenCalledTimes(1);
    h.setCamera(null);
    expect(deps.bubble.show).toHaveBeenCalledTimes(1);
  });

  test('discardSession supprime réellement la session, mais seulement un id connu', async () => {
    const { h, deps } = setup();
    await h.discardSession('a');
    expect(deps.store.remove).toHaveBeenCalledWith('a');
    await expect(h.discardSession('../../etc')).rejects.toThrow(/inconnue/);
    expect(deps.store.remove).toHaveBeenCalledTimes(1);
  });

  test('finalizeSession : id connu uniquement', async () => {
    const { h, deps } = setup();
    await h.finalizeSession('a');
    expect(deps.finalizeSession).toHaveBeenCalledWith('a');
    await expect(h.finalizeSession('zz')).rejects.toThrow();
  });

  test('saveSettings : écrit, puis refuse doublons, dossier invalide et raccourci pris', async () => {
    const { h, deps } = setup();
    const s = defaultSettings(dir);
    expect(await h.saveSettings(s)).toEqual({ ok: true });
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).outputDir).toBe(dir);

    const dup = { ...s, shortcuts: { ...s.shortcuts, blur: s.shortcuts.startStop } };
    const r1 = await h.saveSettings(dup);
    expect(r1.ok).toBe(false);
    expect(!r1.ok && r1.failedShortcuts.sort()).toEqual(['blur', 'startStop']);

    const badDir = await h.saveSettings({ ...s, outputDir: join(dir, 'nope') });
    expect(!badDir.ok && badDir.error).toMatch(/introuvable/);

    deps.checkShortcuts.mockReturnValueOnce(['blur'] as never);
    const taken = await h.saveSettings({ ...s, shortcuts: { ...s.shortcuts, blur: 'Alt+F9' } });
    expect(taken).toEqual({ ok: false, error: 'Ce raccourci est déjà utilisé par une autre application', failedShortcuts: ['blur'] });
    expect(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).shortcuts.blur).toBe(s.shortcuts.blur);
  });

  test('saveSettings : les raccourcis inchangés ne sont pas revérifiés', async () => {
    const { h, deps } = setup();
    await h.saveSettings(defaultSettings(dir));
    await h.saveSettings({ ...defaultSettings(dir), last: { ...defaultSettings(dir).last, mode: 'zone' } });
    expect(deps.checkShortcuts).not.toHaveBeenCalled();
  });

  test('saveSettings : des enregistrements simultanés se suivent et le dernier gagne', async () => {
    const { h } = setup();
    const s = defaultSettings(dir);
    const modes = ['zone', 'window', 'webcam', 'fullscreen', 'zone'] as const;
    const rs = await Promise.all(modes.map((mode) => h.saveSettings({ ...s, last: { ...s.last, mode } })));
    expect(rs.every((r) => r.ok)).toBe(true);
    expect((await h.getSettings()).last.mode).toBe('zone');
  });

  test('saveSettings : rejette une forme invalide', async () => {
    const { h } = setup();
    expect((await h.saveSettings({ outputDir: 3 } as never)).ok).toBe(false);
    await writeFile(join(dir, 'x'), '');
  });
});

describe('conversions', () => {
  test('toDisplayInfos : libellé de repli « Écran N »', () => {
    const r = toDisplayInfos([
      { id: 7, label: '', internal: false, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
      { id: 8, label: 'eDP-1', internal: true, bounds: { x: 1920, y: 0, width: 1920, height: 1080 } },
    ]);
    expect(r[0]).toEqual({ id: 7, label: 'Écran 1', internal: false, bounds: { x: 0, y: 0, w: 1920, h: 1080 } });
    expect(r[1].label).toBe('eDP-1');
    expect(r[1].internal).toBe(true);
  });

  test('toWindowInfos : exclut les fenêtres de my-loom, sans xid ou sans titre', () => {
    const t = { toDataURL: () => 'data:image/png;base64,AA' };
    const r = toWindowInfos([
      { id: 'window:10:0', name: 'Autre', thumbnail: t },
      { id: 'window:11:0', name: 'my-loom', thumbnail: t },
      { id: 'screen:0:0', name: 'Écran', thumbnail: t },
      { id: 'window:12:0', name: '  ', thumbnail: t },
    ], new Set(['window:11:0']));
    expect(r).toEqual([{ xid: 10, title: 'Autre', thumbnailDataUrl: 'data:image/png;base64,AA' }]);
  });
});
