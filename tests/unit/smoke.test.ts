import { describe, expect, it } from 'vitest';
import type { Rect } from '../../src/shared/types';

describe('smoke', () => {
  it('importe les types partagés', () => {
    const r: Rect = { x: 0, y: 0, w: 1, h: 1 };
    expect(r.w).toBe(1);
  });
});
