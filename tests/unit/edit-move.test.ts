import { describe, expect, it } from 'vitest';
import {
  canExport, emptyEdit, initialEdit, insertClip, insertClips, movePiece, moveCut, pieces, rangesByClip, removeClip, setTrim, split, toggleRemove,
} from '../../src/shared/edit-model';

const clip = (id: string, duration: number) => ({ id, duration, source: 'added' as const, name: `${id}.mp4` });
const order = (s: ReturnType<typeof initialEdit>) => rangesByClip(s).map((r) => `${r.clipId}:${r.start}-${r.end}`);

describe('empty timeline', () => {
  it('has no piece and nothing to export, and takes several videos in order', () => {
    const e = emptyEdit();
    expect(pieces(e)).toEqual([]);
    expect(canExport(e)).toBe(false);
    expect(split(e, 0)).toBe(e);
    for (const at of ['start', 'end'] as const) {
      const s = insertClips(e, [clip('a', 2), clip('b', 3), clip('c', 4)], at);
      expect(order(s)).toEqual(['a:0-2', 'b:0-3', 'c:0-4']);
      expect(canExport(s)).toBe(true);
    }
  });
  it('can be emptied again', () => {
    expect(removeClip(insertClip(emptyEdit(), clip('a', 2), 'end'), 'a')).toEqual(emptyEdit());
  });
});

describe('movePiece', () => {
  const abc = insertClips(emptyEdit(), [clip('a', 2), clip('b', 3), clip('c', 4)], 'end');

  it('moves a whole video, forwards, backwards and to both ends', () => {
    expect(order(movePiece(abc, 0, 2).state)).toEqual(['b:0-3', 'a:0-2', 'c:0-4']);
    expect(order(movePiece(abc, 0, 3).state)).toEqual(['b:0-3', 'c:0-4', 'a:0-2']);
    expect(order(movePiece(abc, 2, 0).state)).toEqual(['c:0-4', 'a:0-2', 'b:0-3']);
    expect(movePiece(abc, 0, 3).start).toBe(7);
  });
  it('dropping a piece where it is changes nothing', () => {
    expect(movePiece(abc, 1, 1).state).toBe(abc);
    expect(movePiece(abc, 1, 2).state).toBe(abc);
    expect(movePiece(abc, 1, 9).state).toBe(abc);
  });
  it('moves a cut piece of a video between two others', () => {
    const cut = split(split(insertClips(initialEdit(10), [clip('b', 3)], 'end'), 4), 6); // rec 0-4, 4-6, 6-10, b
    const s = movePiece(cut, 1, 4).state;
    expect(order(s)).toEqual(['rec:0-4', 'rec:6-10', 'b:0-3', 'rec:4-6']);
    expect(pieces(s)).toHaveLength(4);
    expect(s.duration).toBe(13);
  });
  it('moved back, the video is whole again, with its cut still adjustable', () => {
    const cut = split(initialEdit(10), 4);
    const there = movePiece(cut, 0, 2).state;
    expect(order(there)).toEqual(['rec:4-10', 'rec:0-4']);
    expect(canExport(there)).toBe(true);
    const back = movePiece(there, 1, 0).state;
    expect(back).toEqual(cut);
    expect(canExport(back)).toBe(false);
    expect(moveCut(back, 0, 5).cuts).toEqual([5]);
  });
  it('a removed piece stays removed when it or others move', () => {
    const s = movePiece(toggleRemove(abc, 1), 2, 0).state;
    expect(order(s)).toEqual(['c:0-4', 'a:0-2']);
    expect(order(movePiece(s, 2, 0).state)).toEqual(['c:0-4', 'a:0-2']);
    expect(pieces(s).map((p) => p.removed)).toEqual([false, false, true]);
  });
  it('what was trimmed away stays out', () => {
    const s = movePiece(setTrim(abc, 1, 7), 0, 3).state; // a 1-2, b, c 0-2
    expect(order(s)).toEqual(['b:0-3', 'c:0-2', 'a:1-2']);
  });
  it('a moved piece can be split, and its video taken out entirely', () => {
    const there = movePiece(split(insertClips(emptyEdit(), [clip('a', 4), clip('b', 3)], 'end'), 1), 0, 3).state; // a 1-4, b, a 0-1
    expect(order(toggleRemove(split(there, 2), 0))).toEqual(['a:3-4', 'b:0-3', 'a:0-1']);
    expect(order(removeClip(there, 'a'))).toEqual(['b:0-3']);
  });
});
