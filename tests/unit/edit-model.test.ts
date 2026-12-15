import { describe, expect, test } from 'vitest';
import {
  EditHistory, MIN_PIECE, canExport, formatClock, initialEdit, keptDuration, keptRanges, moveCut, nextPlayableTime, pieceAt, pieces,
  setTrim, split, toggleRemove,
} from '../../src/shared/edit-model';

describe('edit model', () => {
  test('a fresh edit is one kept piece and cannot be exported (nothing changed)', () => {
    const s = initialEdit(10);
    expect(pieces(s)).toEqual([{ index: 0, start: 0, end: 10, removed: false }]);
    expect(keptRanges(s)).toEqual([{ start: 0, end: 10 }]);
    expect(keptDuration(s)).toBe(10);
    expect(canExport(s)).toBe(false);
  });

  test('split cuts a piece in two, in order', () => {
    const s = split(split(initialEdit(10), 6), 3);
    expect(s.cuts).toEqual([3, 6]);
    expect(pieces(s).map((p) => [p.start, p.end])).toEqual([[0, 3], [3, 6], [6, 10]]);
  });

  test('split is a no-op on an existing cut, near a boundary or outside the trim', () => {
    const s = split(initialEdit(10), 5);
    expect(split(s, 5 + MIN_PIECE / 2)).toBe(s);
    expect(split(s, MIN_PIECE / 2)).toBe(s);
    expect(split(s, 10 - MIN_PIECE / 2)).toBe(s);
    expect(split(s, -1)).toBe(s);
    expect(split(s, 11)).toBe(s);
    expect(split(s, Number.NaN)).toBe(s);
    const trimmed = setTrim(s, 2, 8);
    expect(split(trimmed, 1)).toBe(trimmed);
    expect(split(trimmed, 9)).toBe(trimmed);
  });

  test('removing the middle piece leaves two kept ranges and shortens the video', () => {
    const s = toggleRemove(split(split(initialEdit(10), 3), 6), 1);
    expect(keptRanges(s)).toEqual([{ start: 0, end: 3 }, { start: 6, end: 10 }]);
    expect(keptDuration(s)).toBe(7);
    expect(canExport(s)).toBe(true);
  });

  test('toggling a removed piece restores it; unknown index is a no-op', () => {
    const s = split(initialEdit(10), 5);
    const removed = toggleRemove(s, 0);
    expect(pieces(removed)[0].removed).toBe(true);
    expect(pieces(toggleRemove(removed, 0))[0].removed).toBe(false);
    expect(toggleRemove(s, 7)).toBe(s);
  });

  test('splitting a removed piece keeps both halves removed; later removals follow their piece', () => {
    let s = split(split(initialEdit(12), 4), 8); // pieces 0-4, 4-8, 8-12
    s = toggleRemove(toggleRemove(s, 1), 2);     // remove 4-8 and 8-12
    s = split(s, 6);                             // split the removed 4-8
    expect(pieces(s).map((p) => p.removed)).toEqual([false, true, true, true]);
    expect(pieces(s).map((p) => p.start)).toEqual([0, 4, 6, 8]);
  });

  test('adjacent kept pieces merge into one range', () => {
    const s = split(split(initialEdit(9), 3), 6);
    expect(keptRanges(s)).toEqual([{ start: 0, end: 9 }]);
    expect(canExport(s)).toBe(false);
  });

  test('trim clips the first and last pieces and makes the edit exportable', () => {
    const s = setTrim(initialEdit(10), 2, 9);
    expect(keptRanges(s)).toEqual([{ start: 2, end: 9 }]);
    expect(keptDuration(s)).toBe(7);
    expect(canExport(s)).toBe(true);
  });

  test('trim is clamped to the video and refuses an empty or inverted selection', () => {
    const s = initialEdit(10);
    expect(setTrim(s, -5, 20)).toEqual(s);
    expect(setTrim(s, 6, 6)).toBe(s);
    expect(setTrim(s, 7, 3)).toBe(s);
    expect(setTrim(s, Number.NaN, 5)).toBe(s);
  });

  test('pieces outside the trim disappear and keep stable indices for the rest', () => {
    const s = setTrim(split(split(initialEdit(12), 4), 8), 5, 12);
    expect(pieces(s)).toEqual([
      { index: 1, start: 5, end: 8, removed: false },
      { index: 2, start: 8, end: 12, removed: false },
    ]);
  });

  test('removing every piece makes the edit not exportable', () => {
    const s = toggleRemove(split(initialEdit(10), 5), 0);
    expect(canExport(s)).toBe(true);
    expect(canExport(toggleRemove(s, 1))).toBe(false);
    expect(keptRanges(toggleRemove(s, 1))).toEqual([]);
  });

  test('a kept sliver shorter than the minimum is dropped from the export', () => {
    const s = setTrim(split(initialEdit(10), 5), 4.95, 10);
    expect(keptRanges(toggleRemove(s, 1))).toEqual([]);
  });

  test('nextPlayableTime skips removed pieces and ends with null', () => {
    const s = toggleRemove(split(split(initialEdit(10), 3), 6), 1); // keep 0-3 and 6-10
    expect(nextPlayableTime(s, 1)).toBe(1);
    expect(nextPlayableTime(s, 3)).toBe(6);
    expect(nextPlayableTime(s, 4.5)).toBe(6);
    expect(nextPlayableTime(s, 9.99)).toBe(9.99);
    expect(nextPlayableTime(s, 10)).toBeNull();
    expect(nextPlayableTime(setTrim(initialEdit(10), 2, 5), 0)).toBe(2);
  });

  test('pieceAt gives the piece under the playhead', () => {
    const s = split(split(initialEdit(10), 3), 6);
    expect([pieceAt(s, 0), pieceAt(s, 2.9), pieceAt(s, 3), pieceAt(s, 9), pieceAt(s, 10)]).toEqual([0, 0, 1, 2, 2]);
  });
});

describe('edit history', () => {
  test('undo and redo walk through applied states', () => {
    const h = new EditHistory(initialEdit(10));
    const a = split(h.state, 5);
    h.apply(a);
    const b = toggleRemove(a, 0);
    h.apply(b);
    expect(h.state).toBe(b);
    expect(h.undo()).toBe(a);
    expect(h.undo().cuts).toEqual([]);
    expect(h.canUndo).toBe(false);
    expect(h.redo()).toBe(a);
    expect(h.redo()).toBe(b);
    expect(h.canRedo).toBe(false);
  });

  test('applying an equal state is ignored and a new edit clears the redo stack', () => {
    const h = new EditHistory(initialEdit(10));
    h.apply(initialEdit(10));
    expect(h.canUndo).toBe(false);
    h.apply(split(h.state, 5));
    h.undo();
    expect(h.canRedo).toBe(true);
    h.apply(split(h.state, 2));
    expect(h.canRedo).toBe(false);
  });

  test('undo and redo with nothing to do return the current state', () => {
    const h = new EditHistory(initialEdit(10));
    expect(h.undo()).toBe(h.state);
    expect(h.redo()).toBe(h.state);
  });
});

describe('formatClock', () => {
  test.each([
    [0, '0:00.0'], [5.3, '0:05.3'], [2.3, '0:02.3'], [65.04, '1:05.0'], [3599.99, '59:59.9'],
    [-1, '0:00.0'], [Number.NaN, '0:00.0'],
  ])('%s s → %s', (sec, expected) => {
    expect(formatClock(sec)).toBe(expected);
  });
});

describe('moveCut', () => {
  const three = (): ReturnType<typeof initialEdit> => split(split(initialEdit(12), 4), 8); // cuts [4, 8]

  test('moves a cut and keeps which pieces are removed', () => {
    const s = moveCut(toggleRemove(three(), 1), 0, 5);
    expect(s.cuts).toEqual([5, 8]);
    expect(s.removed).toEqual([1]);
    expect(keptRanges(s)).toEqual([{ start: 0, end: 5 }, { start: 8, end: 12 }]);
  });

  test('cannot cross a neighbouring cut or the ends of the video', () => {
    const s = three();
    expect(moveCut(s, 0, 20).cuts).toEqual([8 - MIN_PIECE, 8]);
    expect(moveCut(s, 0, -3).cuts).toEqual([MIN_PIECE, 8]);
    expect(moveCut(s, 1, 1).cuts).toEqual([4, 4 + MIN_PIECE]);
    expect(moveCut(s, 1, 99).cuts).toEqual([4, 12 - MIN_PIECE]);
  });

  test('stays inside the trim', () => {
    const s = setTrim(three(), 2, 10);
    expect(moveCut(s, 0, 0).cuts[0]).toBe(2 + MIN_PIECE);
    expect(moveCut(s, 1, 11).cuts[1]).toBe(10 - MIN_PIECE);
  });

  test('unknown index or non-finite time is a no-op', () => {
    const s = three();
    expect(moveCut(s, 2, 5)).toBe(s);
    expect(moveCut(s, -1, 5)).toBe(s);
    expect(moveCut(s, 0, Number.NaN)).toBe(s);
  });
});
