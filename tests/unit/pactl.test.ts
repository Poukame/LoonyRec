import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parseMicSources } from '../../src/main/system/pactl';

const fixture = readFileSync(join(__dirname, '../fixtures/pactl-sources.json'), 'utf8');

describe('parseMicSources', () => {
  test('excludes monitors', () => {
    const m = parseMicSources(fixture);
    expect(m.length).toBeGreaterThan(0);
    expect(m.every((s) => !s.name.endsWith('.monitor'))).toBe(true);
    expect(m.map((s) => s.label)).toContain('USB 2.0 Camera Mono');
  });
  test('excludes sources with a monitor_source', () => {
    const json = JSON.stringify([
      { name: 'a', description: 'A', monitor_source: 'x' },
      { name: 'b', description: 'B', monitor_source: '' },
    ]);
    expect(parseMicSources(json)).toEqual([{ name: 'b', label: 'B' }]);
  });
});
