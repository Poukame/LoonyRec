import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { defaultSettings, loadSettings } from '../../src/main/settings';
import { applyPatch } from '../../src/main/settings-service';

let d: string;
beforeEach(() => { d = mkdtempSync(join(tmpdir(), 'loonyrec-blur-')); });
afterEach(() => rmSync(d, { recursive: true, force: true }));

describe('blurStrength setting', () => {
  test('defaults to 50', () => expect(defaultSettings('/d').last.blurStrength).toBe(50));
  test('an old settings file without it gets the default', async () => {
    const f = join(d, 's.json');
    writeFileSync(f, JSON.stringify({ last: { backgroundBlur: false } }));
    const s = await loadSettings(f, '/d');
    expect(s.last.blurStrength).toBe(50);
    expect(s.last.backgroundBlur).toBe(false);
  });
  test('an out-of-range value on disk falls back to the default', async () => {
    const f = join(d, 's.json');
    writeFileSync(f, JSON.stringify({ last: { blurStrength: 400 } }));
    expect((await loadSettings(f, '/d')).last.blurStrength).toBe(50);
  });
  test('a valid patch is stored', () => {
    const r = applyPatch(defaultSettings('/d'), { last: { blurStrength: 80 } });
    expect(r.ok && r.settings.last.blurStrength).toBe(80);
  });
  test('invalid patches are refused', () => {
    for (const v of [-1, 101, 12.5, '80', null]) {
      const r = applyPatch(defaultSettings('/d'), { last: { blurStrength: v } });
      expect(r.ok, String(v)).toBe(false);
    }
  });
});
