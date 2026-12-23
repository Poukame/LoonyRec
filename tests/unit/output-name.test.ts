import { describe, expect, test } from 'vitest';
import { cleanOutputName } from '../../src/shared/home-model';

describe('cleanOutputName', () => {
  test.each([
    ['Ma vidéo', 'Ma vidéo'], ['  demo.MP4 ', 'demo'], ['v1.2 finale', 'v1.2 finale'], ['', null], ['   ', null], ['.mp4', null],
  ])('%j → %j', (raw, expected) => expect(cleanOutputName(raw)).toBe(expected));

  test.each(['a/b', '..', '../x', '.hidden', 'a\\b', 'a\nb', 'a\0b', 'é'.repeat(101)])('refuses %j', (raw) => {
    expect(() => cleanOutputName(raw)).toThrow();
  });
});
