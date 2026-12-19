import { describe, expect, it } from 'vitest';
import {
  EditHistory, RECORDING_CLIP, canExport, clipAt, initialEdit, insertClip, keptDuration, keptRanges, moveCut, pieceAt, pieces,
  rangesByClip, removeClip, setTrim, split, toggleRemove,
} from '../../src/shared/edit-model';

const intro = { id: 'a', duration: 4, source: 'added' as const, name: 'intro.mp4' };
const outro = { id: 'b', duration: 5, source: 'added' as const, name: 'outro.mp4' };

describe('edit model: clips', () => {
  it('starts with the recording as the only clip', () => {
    const s = initialEdit(10);
    expect(s.clips).toEqual([{ id: RECORDING_CLIP, duration: 10, source: 'recording', name: '' }]);
    expect(rangesByClip(s)).toEqual([{ clipId: RECORDING_CLIP, start: 0, end: 10 }]);
    expect(canExport(s)).toBe(false);
  });

  it('adds a clip at the end: a new piece, the whole timeline kept', () => {
    const s = insertClip(initialEdit(10), outro, 'end');
    expect(s.duration).toBe(15);
    expect(s.trimEnd).toBe(15);
    expect(pieces(s).map((p) => [p.start, p.end])).toEqual([[0, 10], [10, 15]]);
    expect(rangesByClip(s)).toEqual([
      { clipId: RECORDING_CLIP, start: 0, end: 10 },
      { clipId: 'b', start: 0, end: 5 },
    ]);
    expect(canExport(s)).toBe(true);
  });

  it('adds a clip at the start: cuts and removed pieces shift', () => {
    const base = toggleRemove(split(initialEdit(10), 6), 1); // keep 0-6
    const s = insertClip(base, intro, 'start');
    expect(s.cuts).toEqual([10]);
    expect(s.removed).toEqual([2]);
    expect(keptRanges(s)).toEqual([{ start: 0, end: 10 }]);
    expect(rangesByClip(s)).toEqual([
      { clipId: 'a', start: 0, end: 4 },
      { clipId: RECORDING_CLIP, start: 0, end: 6 },
    ]);
  });

  it('keeps a trimmed-away part removed when a clip is added', () => {
    const s = insertClip(setTrim(initialEdit(10), 2, 8), outro, 'end');
    expect([s.trimStart, s.trimEnd]).toEqual([0, 15]);
    expect(rangesByClip(s)).toEqual([
      { clipId: RECORDING_CLIP, start: 2, end: 8 },
      { clipId: 'b', start: 0, end: 5 },
    ]);
  });

  it('never makes a piece across two clips, and a split cannot sit on a clip edge', () => {
    const s = insertClip(initialEdit(10), outro, 'end');
    expect(split(s, 10.05)).toBe(s);
    expect([pieceAt(s, 9.9), pieceAt(s, 10), pieceAt(s, 15)]).toEqual([0, 1, 1]);
    const cut = split(s, 12);
    expect(pieces(cut).map((p) => [p.start, p.end])).toEqual([[0, 10], [10, 12], [12, 15]]);
    expect(rangesByClip(toggleRemove(cut, 1))).toEqual([
      { clipId: RECORDING_CLIP, start: 0, end: 10 },
      { clipId: 'b', start: 2, end: 5 },
    ]);
  });

  it('moving a split point stops before a clip edge', () => {
    const s = split(insertClip(initialEdit(10), outro, 'end'), 12);
    expect(moveCut(s, 0, 3).cuts).toEqual([10.1]);
  });

  it('removes an added clip and its edits; the recording cannot be removed', () => {
    const withBoth = insertClip(insertClip(initialEdit(10), intro, 'start'), outro, 'end');
    const edited = toggleRemove(split(withBoth, 2), 1); // remove 2-4 inside the intro
    const s = removeClip(edited, 'a');
    expect(s.duration).toBe(15);
    expect(s.cuts).toEqual([]);
    expect(s.removed).toEqual([]);
    expect(s.clips.map((c) => c.id)).toEqual([RECORDING_CLIP, 'b']);
    expect(removeClip(s, RECORDING_CLIP)).toBe(s);
    expect(removeClip(s, 'nope')).toBe(s);
  });

  it('removing a clip keeps the removed pieces of the others', () => {
    const s0 = insertClip(toggleRemove(split(initialEdit(10), 5), 0), intro, 'start'); // removed: recording 0-5
    const s = removeClip(s0, 'a');
    expect(s.cuts).toEqual([5]);
    expect(s.removed).toEqual([0]);
    expect(keptRanges(s)).toEqual([{ start: 5, end: 10 }]);
  });

  it('finds the clip under a time', () => {
    const s = insertClip(insertClip(initialEdit(10), intro, 'start'), outro, 'end');
    expect(clipAt(s, 0)).toMatchObject({ index: 0, offset: 0 });
    expect(clipAt(s, 4)).toMatchObject({ index: 1, offset: 4 });
    expect(clipAt(s, 14.5)).toMatchObject({ index: 2, offset: 14 });
    expect(clipAt(s, 19)).toMatchObject({ index: 2, offset: 14 });
  });

  it('adding a clip is undoable', () => {
    const h = new EditHistory(initialEdit(10));
    h.apply(insertClip(h.state, outro, 'end'));
    expect(keptDuration(h.state)).toBe(15);
    expect(h.undo().clips).toHaveLength(1);
  });

  it('export is possible when only the added clip is cut, or the recording is removed', () => {
    const s = insertClip(initialEdit(10), outro, 'end');
    expect(canExport(toggleRemove(s, 0))).toBe(true);
    expect(rangesByClip(toggleRemove(s, 0))).toEqual([{ clipId: 'b', start: 0, end: 5 }]);
  });
});
