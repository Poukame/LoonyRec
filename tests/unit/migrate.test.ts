import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { migrateLegacyUserData } from '../../src/main/migrate';

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'loonyrec-migrate-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('migrateLegacyUserData', () => {
  test('copies settings and moves sessions from the old folder', () => {
    mkdirSync(join(root, 'my-loom', 'sessions', 's1'), { recursive: true });
    writeFileSync(join(root, 'my-loom', 'settings.json'), '{"outputDir":"/x"}');
    const done = migrateLegacyUserData(root, join(root, 'LoonyRec'));
    expect(done).toEqual(['settings.json', 'sessions']);
    expect(readFileSync(join(root, 'LoonyRec', 'settings.json'), 'utf8')).toBe('{"outputDir":"/x"}');
    expect(existsSync(join(root, 'LoonyRec', 'sessions', 's1'))).toBe(true);
  });
  test('never overwrites existing LoonyRec data', () => {
    mkdirSync(join(root, 'my-loom'), { recursive: true });
    mkdirSync(join(root, 'LoonyRec'), { recursive: true });
    writeFileSync(join(root, 'my-loom', 'settings.json'), 'old');
    writeFileSync(join(root, 'LoonyRec', 'settings.json'), 'new');
    expect(migrateLegacyUserData(root, join(root, 'LoonyRec'))).toEqual([]);
    expect(readFileSync(join(root, 'LoonyRec', 'settings.json'), 'utf8')).toBe('new');
  });
  test('does nothing without an old folder', () =>
    expect(migrateLegacyUserData(root, join(root, 'LoonyRec'))).toEqual([]));
});
