import { beforeEach, describe, expect, test, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

vi.mock('electron', () => ({ BrowserWindow: class {}, desktopCapturer: {}, dialog: {}, screen: {}, shell: {} }));

const { createHomeHandlers, toDisplayInfos, toWindowInfos } = await import('../../src/main/windows/home');
const { defaultSettings } = await import('../../src/main/settings');
const { createSettingsService } = await import('../../src/main/settings-service');

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'home-')); });

function setup(over: Record<string, unknown> = {}) {
  const calls: string[] = [];
  let zones = [{ x: 1, y: 2, w: 3, h: 4 }];
  const deps = {
    settings: createSettingsService(join(dir, 'settings.json'), dir),
    bubble: { setCamera: vi.fn(), setBackgroundBlur: vi.fn(), show: vi.fn(), hide: vi.fn(), setSuspended: vi.fn() },
    overlay: {
      selectRegion: vi.fn(async () => ({ x: 0, y: 0, w: 5, h: 5 })),
      editBlur: vi.fn(async (z: unknown[]) => { calls.push(`edit:${z.length}`); return [...z, { x: 9, y: 9, w: 9, h: 9 }] as never; }),
      showFrames: vi.fn((z: unknown[]) => { calls.push(`frames:${z.length}`); }),
    },
    store: {
      listUnfinished: vi.fn(async () => [{ id: 'a', createdAt: 'x' }, { id: 'active', createdAt: 'y' }] as never),
      remove: vi.fn(async () => undefined),
    },
    zones: { get: () => zones, set: (z: typeof zones) => { zones = z; } },
    checkShortcuts: vi.fn(() => [] as never[]),
    isActiveSession: vi.fn((id: string) => id === 'active'),
    startRecording: vi.fn(async () => undefined),
    finalizeSession: vi.fn(async () => undefined),
    captureShortcuts: vi.fn(),
    ...over,
  };
  const system = { listDisplays: () => [], listWindows: async () => [], pickDirectory: async () => null, openFolder: vi.fn(async () => undefined), openUrl: vi.fn(async () => undefined) };
  return { deps, system, h: createHomeHandlers(deps as never, system), calls, getZones: () => zones };
}

describe('home handlers', () => {
  test('editBlur : édite les zones courantes puis montre les cadres du résultat', async () => {
    const { h, calls, getZones } = setup();
    expect(await h.editBlur()).toHaveLength(2);
    expect(calls).toEqual(['edit:1', 'frames:2']);
    expect(getZones()).toHaveLength(2);
  });

  test('publishYoutube: shows the file, then opens the YouTube upload page', async () => {
    const { h, system } = setup();
    await h.publishYoutube('/v/a.mp4');
    expect(system.openFolder).toHaveBeenCalledWith('/v/a.mp4');
    expect(system.openUrl).toHaveBeenCalledWith('https://www.youtube.com/upload');
  });

  test('publishYoutube: a missing file does not open the browser', async () => {
    const { h, system } = setup();
    system.openFolder.mockRejectedValueOnce(new Error('missing'));
    await expect(h.publishYoutube('/v/gone.mp4')).rejects.toThrow('missing');
    expect(system.openUrl).not.toHaveBeenCalled();
  });

  test('openLink: web links only', async () => {
    const { h, system } = setup();
    await h.openLink('https://github.com/Poukame/LoonyRec');
    expect(system.openUrl).toHaveBeenCalledTimes(1);
    for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', '', null]) await expect(h.openLink(bad)).rejects.toThrow();
    expect(system.openUrl).toHaveBeenCalledTimes(1);
  });

  test('updateAction: known actions only', async () => {
    const updateAction = vi.fn(async () => undefined);
    const { h } = setup({ updateAction });
    await h.updateAction('install');
    await h.updateAction('rm -rf');
    expect(updateAction.mock.calls).toEqual([['install']]);
  });

  test('saveSettings: theme and automatic checks, unknown values refused', async () => {
    const { h } = setup();
    expect(await h.saveSettings({ theme: 'dark', checkUpdates: false })).toEqual({ ok: true });
    expect(await h.getSettings()).toMatchObject({ theme: 'dark', checkUpdates: false });
    expect((await h.saveSettings({ theme: 'pink' as never })).ok).toBe(false);
    expect((await h.saveSettings({ checkUpdates: 1 as never })).ok).toBe(false);
  });

  test('captureShortcuts relaie la suspension des raccourcis (seul true suspend)', () => {
    const { h, deps } = setup();
    h.captureShortcuts(true);
    h.captureShortcuts('yes' as never);
    h.captureShortcuts(false);
    expect(deps.captureShortcuts.mock.calls).toEqual([[true], [false], [false]]);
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

  test('listUnfinished et discard/finalize ignorent la session en cours', async () => {
    const { h, deps } = setup();
    expect((await h.listUnfinished()).map((j) => j.id)).toEqual(['a']);
    await expect(h.discardSession('active')).rejects.toThrow(/inconnue/);
    await expect(h.finalizeSession('active')).rejects.toThrow();
    expect(deps.store.remove).not.toHaveBeenCalled();
  });

  const stored = async () => JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8'));

  test('saveSettings : écrit un patch, puis refuse doublons, dossier invalide et raccourci pris', async () => {
    const { h, deps } = setup();
    const s = defaultSettings(dir);
    expect(await h.saveSettings({ outputDir: dir, last: { mode: 'zone' } })).toEqual({ ok: true });
    expect((await stored()).last.mode).toBe('zone');

    const r1 = await h.saveSettings({ shortcuts: { blur: s.shortcuts.startStop } });
    expect(!r1.ok && r1.failedShortcuts.sort()).toEqual(['blur', 'startStop']);

    const badDir = await h.saveSettings({ outputDir: join(dir, 'nope') });
    expect(!badDir.ok && badDir.error).toMatch(/introuvable/);

    deps.checkShortcuts.mockReturnValueOnce(['blur'] as never);
    const taken = await h.saveSettings({ shortcuts: { blur: 'Alt+F9' } });
    expect(taken).toEqual({ ok: false, error: 'Ce raccourci est déjà utilisé par une autre application', failedShortcuts: ['blur'] });
    expect(deps.checkShortcuts).toHaveBeenLastCalledWith(expect.anything(), ['blur']);
    expect((await stored()).shortcuts.blur).toBe(s.shortcuts.blur);
  });

  test('saveSettings : pas de revalidation du dossier ni des raccourcis pour un simple choix', async () => {
    const { h, deps } = setup();
    const out = join(dir, 'videos');
    await mkdir(out);
    expect(await h.saveSettings({ outputDir: out })).toEqual({ ok: true });
    await rm(out, { recursive: true });           // le dossier de sortie disparaît
    expect(await h.saveSettings({ last: { systemAudio: true } })).toEqual({ ok: true });
    expect(deps.checkShortcuts).not.toHaveBeenCalled();
  });

  test('une écriture de la bulle entre la lecture et l\'enregistrement du renderer est conservée', async () => {
    const { h, deps } = setup();
    await h.saveSettings({ last: { mode: 'window' } });
    // la bulle écrit sa géométrie (autre chemin d'écriture) ; le renderer n'envoie qu'un patch
    await deps.settings.update((c) => ({ ...c, last: { ...c.last, bubble: { x: 7, y: 8, size: 300 } } }));
    await h.saveSettings({ last: { systemAudio: true } });
    const st = await stored();
    expect(st.last.bubble).toEqual({ x: 7, y: 8, size: 300 });
    expect(st.last.systemAudio).toBe(true);
    expect(st.last.mode).toBe('window');
  });

  test('saveSettings : écritures simultanées (accueil + bulle) sérialisées, rien de perdu', async () => {
    const { h, deps } = setup();
    const writes = [
      h.saveSettings({ last: { mode: 'zone' } }),
      deps.settings.update((c) => ({ ...c, last: { ...c.last, bubble: { x: 1, y: 2, size: 150 } } })),
      h.saveSettings({ last: { systemAudio: true } }),
      h.saveSettings({ last: { mode: 'webcam' } }),
    ];
    await Promise.all(writes);
    const st = await stored();
    expect(st.last).toMatchObject({ mode: 'webcam', systemAudio: true, bubble: { x: 1, y: 2, size: 150 } });
  });

  test('saveSettings : patchs invalides refusés en français, clés inconnues ignorées', async () => {
    const { h } = setup();
    for (const bad of [
      null, 'x', { last: { mode: 'plein' } }, { last: { bubble: { x: 'a' } , mode: 3 } }, { last: { systemAudio: 'oui' } },
      { last: { cameraId: 5 } }, { last: { displayId: 'x' } }, { singleScreenBar: 'nope' }, { shortcuts: { blur: '' } },
      { shortcuts: { blur: 4 } }, { outputDir: 'relatif' }, { outputDir: 3 }, { language: 'de_DE' }, { language: null },
    ]) {
      const r = await h.saveSettings(bad as never);
      expect(r.ok, JSON.stringify(bad)).toBe(false);
      expect(!r.ok && r.error).toMatch(/^Réglage invalide/);
    }
    expect(await h.saveSettings({ last: { mode: 'zone', bubble: { x: 99, y: 99, size: 9 }, evil: 1 }, extra: 1, __proto__: { x: 1 } } as never)).toEqual({ ok: true });
    const st = await stored();
    expect(st.last.bubble).toEqual({ x: 40, y: 40, size: 220 });   // jamais modifiable par un patch
    expect(st.last.evil).toBeUndefined();
    expect(st.extra).toBeUndefined();
    expect(st.last.mode).toBe('zone');
  });

  test('saveSettings : dernière zone enregistrée, effacée, ou refusée si invalide', async () => {
    const { h } = setup();
    const zone = { x: 0, y: 0, w: 800, h: 600 };
    expect(await h.saveSettings({ last: { zone } })).toEqual({ ok: true });
    expect((await stored()).last.zone).toEqual(zone);
    for (const bad of [{ x: 0, y: 0, w: 2, h: 600 }, { x: 0.5, y: 0, w: 800, h: 600 }, 'x', 5]) {
      expect((await h.saveSettings({ last: { zone: bad } } as never)).ok, JSON.stringify(bad)).toBe(false);
    }
    expect((await stored()).last.zone).toEqual(zone);
    expect(await h.saveSettings({ last: { zone: null } })).toEqual({ ok: true });
    expect((await stored()).last.zone).toBeNull();
  });

  test('saveSettings : vidéo webcam séparée (booléen seulement)', async () => {
    const { h } = setup();
    expect(await h.saveSettings({ separateWebcamFile: false })).toEqual({ ok: true });
    expect((await stored()).separateWebcamFile).toBe(false);
    expect(await h.saveSettings({ micGainDb: 5 })).toEqual({ ok: true });
    for (const v of [31, -13, 1.5, '5', null]) expect((await h.saveSettings({ micGainDb: v } as never)).ok, String(v)).toBe(false);
    expect((await stored()).micGainDb).toBe(5);
    expect((await h.saveSettings({ separateWebcamFile: 'non' } as never)).ok).toBe(false);
    expect((await stored()).separateWebcamFile).toBe(false);
  });

  test('saveSettings : langue enregistrée', async () => {
    const { h } = setup();
    expect(await h.saveSettings({ language: 'fr_FR' })).toEqual({ ok: true });
    expect((await stored()).language).toBe('fr_FR');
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

  test('toWindowInfos : exclut les fenêtres de LoonyRec, sans xid ou sans titre', () => {
    const t = { toDataURL: () => 'data:image/png;base64,AA' };
    const r = toWindowInfos([
      { id: 'window:10:0', name: 'Autre', thumbnail: t },
      { id: 'window:11:0', name: 'LoonyRec', thumbnail: t },
      { id: 'screen:0:0', name: 'Écran', thumbnail: t },
      { id: 'window:12:0', name: '  ', thumbnail: t },
    ], new Set(['window:11:0']));
    expect(r).toEqual([{ xid: 10, title: 'Autre', thumbnailDataUrl: 'data:image/png;base64,AA' }]);
  });
});

describe('home handlers : éditeur', () => {
  const info = { mediaUrl: 'loonyrec-media://last/video.mp4', durationSec: 10, hasWebcam: false, suggestedName: 'v_edited' };
  const options = { name: null, volume: 100 };
  const editSetup = (busy = false) => {
    const editExport = vi.fn(async (_ranges: unknown, _options: unknown) => undefined);
    const { h } = setup({ busy: vi.fn(() => busy), editOpen: vi.fn(async () => info), editExport, editClipDurations: () => ({ rec: 10, a: 3 }) });
    return { h, editExport };
  };

  test('editOpen relaie la réponse du processus principal', async () => {
    expect(await editSetup().h.editOpen(false)).toEqual(info);
  });

  test('editExport transmet les plages validées', async () => {
    const { h, editExport } = editSetup();
    const ranges = [{ clipId: 'rec', start: 0, end: 2 }, { clipId: 'rec', start: 5, end: 10 }, { clipId: 'a', start: 0, end: 3 }];
    await h.editExport(ranges, options);
    expect(editExport).toHaveBeenCalledWith(ranges, options);
  });

  test('editExport refuse des plages invalides sans rien exporter', async () => {
    const { h, editExport } = editSetup();
    await expect(h.editExport([{ clipId: 'rec', start: 0, end: 99 }], options)).rejects.toThrow('pas valides');
    await expect(h.editExport([{ clipId: 'other', start: 0, end: 1 }], options)).rejects.toThrow('pas valides');
    await expect(h.editExport('nope', options)).rejects.toThrow('pas valides');
    expect(editExport).not.toHaveBeenCalled();
  });

  test('editExport est refusé pendant un enregistrement ou un assemblage', async () => {
    const { h, editExport } = editSetup(true);
    await expect(h.editExport([{ clipId: 'rec', start: 0, end: 2 }], options)).rejects.toThrow('déjà en cours');
    expect(editExport).not.toHaveBeenCalled();
  });

  test('editExport nettoie le nom et refuse un nom ou un volume invalide', async () => {
    const { h, editExport } = editSetup();
    const ranges = [{ clipId: 'rec', start: 0, end: 2 }];
    await h.editExport(ranges, { name: ' Ma démo.mp4 ', volume: 150 });
    expect(editExport).toHaveBeenCalledWith(ranges, { name: 'Ma démo', volume: 150 });
    editExport.mockClear();
    await expect(h.editExport(ranges, { name: '../ailleurs', volume: 100 })).rejects.toThrow('nom de fichier');
    await expect(h.editExport(ranges, { name: null, volume: 900 })).rejects.toThrow('Volume');
    await expect(h.editExport(ranges, undefined)).rejects.toThrow();
    expect(editExport).not.toHaveBeenCalled();
  });
});
