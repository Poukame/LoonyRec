import { describe, test, expect, afterEach } from 'vitest';
import { mkdtemp, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  defaultSettings, loadSettings, saveSettings, validateOutputDir, outputBaseName,
  nextOutputBase, keyEventToAccelerator, findDuplicateShortcuts,
} from '../../src/main/settings';

const dirs: string[] = [];
async function tmp() { const d = await mkdtemp(join(tmpdir(), 'myloom-')); dirs.push(d); return d; }
afterEach(async () => {
  for (const d of dirs.splice(0)) { await chmod(d, 0o755).catch(() => {}); await rm(d, { recursive: true, force: true }); }
});
const ev = (key: string, o: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }> = {}) =>
  ({ key, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...o });

describe('settings', () => {
  test('defaults', () => {
    const s = defaultSettings('/home/u/Desktop');
    expect(s.outputDir).toBe('/home/u/Desktop');
    expect(s.shortcuts).toEqual({ startStop: 'CommandOrControl+Shift+R', pauseResume: 'CommandOrControl+Shift+P', blur: 'CommandOrControl+Shift+B', camera: 'CommandOrControl+Shift+C' });
    expect(s.singleScreenBar).toBe('hidden');
    expect(s.last.bubble.size).toBe(220);
    expect(s.last.mode).toBe('fullscreen');
    expect(s.language).toBe('en_US');
  });
  test('langue : gardée si connue, en_US sinon (fichier ancien ou valeur inconnue)', async () => {
    const d = await tmp();
    for (const [c, want] of [['{"language":"es_ES"}', 'es_ES'], ['{"language":"de_DE"}', 'en_US'], ['{"language":3}', 'en_US'], ['{}', 'en_US']]) {
      const f = join(d, 'l.json');
      await writeFile(f, c);
      expect((await loadSettings(f, '/d')).language, c).toBe(want);
    }
  });
  test('load merges partial file with defaults', async () => {
    const f = join(await tmp(), 's.json');
    await writeFile(f, '{"outputDir":"/tmp/x"}');
    const s = await loadSettings(f, '/d');
    expect(s.outputDir).toBe('/tmp/x');
    expect(s.shortcuts).toEqual(defaultSettings('/d').shortcuts);
  });
  test('deep merge of nested partial', async () => {
    const f = join(await tmp(), 's.json');
    await writeFile(f, '{"last":{"bubble":{"size":300}}}');
    const s = await loadSettings(f, '/d');
    expect(s.last.bubble).toEqual({ x: 40, y: 40, size: 300 });
  });
  test('load returns defaults on corrupt json and missing file', async () => {
    const d = await tmp();
    await writeFile(join(d, 'bad.json'), '{oops');
    expect(await loadSettings(join(d, 'bad.json'), '/d')).toEqual(defaultSettings('/d'));
    expect(await loadSettings(join(d, 'none.json'), '/d')).toEqual(defaultSettings('/d'));
  });
  test('load falls back to defaults on wrong-shaped content', async () => {
    const d = await tmp();
    const def = defaultSettings('/d');
    for (const c of ['null', '[]', '{"shortcuts":null}', '{"outputDir":5}', '{"last":{"mode":"bogus"}}', '{"last":"x"}', '{"singleScreenBar":"x"}']) {
      const f = join(d, 'w.json');
      await writeFile(f, c);
      expect(await loadSettings(f, '/d'), c).toEqual(def);
    }
  });
  test('vidéo webcam séparée : activée par défaut, booléen relu tel quel', async () => {
    const d = await tmp();
    const f = join(d, 'w.json');
    for (const [c, want] of [['{}', true], ['{"separateWebcamFile":false}', false], ['{"separateWebcamFile":"no"}', true]] as const) {
      await writeFile(f, c);
      expect((await loadSettings(f, '/d')).separateWebcamFile, c).toBe(want);
    }
  });
  test('gain du micro : +11 dB par défaut (fichier ancien compris), relu si valide', async () => {
    const f = join(await tmp(), 'g.json');
    for (const [c, want] of [
      ['{}', 11], ['{"micGainDb":0}', 0], ['{"micGainDb":-12}', -12], ['{"micGainDb":30}', 30],
      ['{"micGainDb":31}', 11], ['{"micGainDb":-13}', 11], ['{"micGainDb":2.5}', 11], ['{"micGainDb":"5"}', 11],
    ] as const) {
      await writeFile(f, c);
      expect((await loadSettings(f, '/d')).micGainDb, c).toBe(want);
    }
  });
  test('dernière zone : relue si valide, null sinon', async () => {
    const d = await tmp();
    const f = join(d, 'z.json');
    for (const [c, want] of [
      ['{"last":{"zone":{"x":10,"y":20,"w":640,"h":480}}}', { x: 10, y: 20, w: 640, h: 480 }],
      ['{"last":{"zone":null}}', null],
      ['{}', null],
      ['{"last":{"zone":{"x":10,"y":20,"w":4,"h":480}}}', null],     // trop petite
      ['{"last":{"zone":{"x":1.5,"y":20,"w":640,"h":480}}}', null],  // pas entière
      ['{"last":{"zone":[1,2,3,4]}}', null],
      ['{"last":{"zone":"x"}}', null],
    ] as const) {
      await writeFile(f, c);
      expect((await loadSettings(f, '/d')).last.zone, c).toEqual(want);
    }
  });
  test('save then load roundtrip', async () => {
    const f = join(await tmp(), 's.json');
    const s = defaultSettings('/d'); s.outputDir = '/zz';
    await saveSettings(f, s);
    expect(await loadSettings(f, '/d')).toEqual(s);
  });
  test('validateOutputDir', async () => {
    const d = await tmp();
    expect(await validateOutputDir(d)).toBeNull();
    expect(await validateOutputDir(join(d, 'nope'))).toContain('introuvable');
    const ro = join(d, 'ro');
    await (await import('node:fs/promises')).mkdir(ro);
    await chmod(ro, 0o555);
    try {
      if (process.getuid?.() !== 0) expect(await validateOutputDir(ro)).toContain('écrire');
    } finally { await chmod(ro, 0o755); }
  });
  test('outputBaseName', () => {
    expect(outputBaseName(new Date(2026, 11, 2, 14, 30, 5))).toBe('LoonyRec_2026-12-02_14-30-05');
  });
  test('nextOutputBase adds suffix on collision', async () => {
    const date = new Date(2026, 11, 2, 14, 30, 5);
    expect(await nextOutputBase('/d', date, async () => false)).toBe('/d/LoonyRec_2026-12-02_14-30-05');
    const taken = new Set(['/d/LoonyRec_2026-12-02_14-30-05.mp4', '/d/LoonyRec_2026-12-02_14-30-05-2.mp4']);
    expect(await nextOutputBase('/d', date, async p => taken.has(p))).toBe('/d/LoonyRec_2026-12-02_14-30-05-3');
    expect(await nextOutputBase('/d', date, async p => p === '/d/LoonyRec_2026-12-02_14-30-05.mp4')).toBe('/d/LoonyRec_2026-12-02_14-30-05-2');
  });
  test('keyEventToAccelerator', () => {
    expect(keyEventToAccelerator(ev('r', { ctrlKey: true, shiftKey: true }))).toBe('CommandOrControl+Shift+R');
    expect(keyEventToAccelerator(ev('F9'))).toBe('F9');
    expect(keyEventToAccelerator(ev('F24'))).toBe('F24');
    expect(keyEventToAccelerator(ev('r'))).toBeNull();
    expect(keyEventToAccelerator(ev('5'))).toBeNull();
    expect(keyEventToAccelerator(ev(' '))).toBeNull();
    expect(keyEventToAccelerator(ev('Shift', { shiftKey: true }))).toBeNull();
    expect(keyEventToAccelerator(ev('Control', { ctrlKey: true }))).toBeNull();
    expect(keyEventToAccelerator(ev(' ', { altKey: true }))).toBe('Alt+Space');
    expect(keyEventToAccelerator(ev('ArrowUp', { ctrlKey: true, altKey: true, metaKey: true }))).toBe('CommandOrControl+Alt+Super+Up');
    expect(keyEventToAccelerator(ev('5', { metaKey: true }))).toBe('Super+5');
    expect(keyEventToAccelerator(ev('ArrowLeft', { shiftKey: true, ctrlKey: true }))).toBe('CommandOrControl+Shift+Left');
  });
  test('keyEventToAccelerator: Shift alone does not make a global shortcut (it would steal typing)', () => {
    expect(keyEventToAccelerator(ev('R', { shiftKey: true }))).toBeNull();       // capital R
    expect(keyEventToAccelerator(ev('ArrowLeft', { shiftKey: true }))).toBeNull(); // text selection
    expect(keyEventToAccelerator(ev('!', { shiftKey: true }))).toBeNull();
    expect(keyEventToAccelerator(ev('F5', { shiftKey: true }))).toBe('Shift+F5'); // F1–F24 stay allowed
    expect(keyEventToAccelerator(ev('r', { altKey: true, shiftKey: true }))).toBe('Alt+Shift+R');
  });
  test('keyEventToAccelerator: "+" is written Plus (it is the separator of accelerators)', () => {
    expect(keyEventToAccelerator(ev('+', { ctrlKey: true, shiftKey: true }))).toBe('CommandOrControl+Shift+Plus');
    expect(keyEventToAccelerator(ev('+', { shiftKey: true }))).toBeNull();
  });
  test('findDuplicateShortcuts', () => {
    expect(findDuplicateShortcuts({ startStop: 'F9', pauseResume: 'F9', blur: 'F10', camera: 'F11' })).toEqual(['startStop', 'pauseResume']);
    expect(findDuplicateShortcuts({ startStop: 'F8', pauseResume: 'F9', blur: 'F10', camera: 'F11' })).toEqual([]);
  });
});
