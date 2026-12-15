/**
 * Pure model of the post-recording editor: a video is cut into pieces by split points, pieces can be
 * removed, and the start/end can be trimmed. Nothing here touches the DOM or ffmpeg, so it is unit-tested.
 * All states are immutable: every function returns a new state (or the same object when nothing changes).
 */

export interface Range { start: number; end: number }

export interface EditState {
  duration: number;
  /** Sorted split points (seconds). Piece `k` spans `[bounds[k], bounds[k + 1]]` with bounds = [0, ...cuts, duration]. */
  cuts: number[];
  /** Sorted indices of removed pieces (indices over the whole video, stable while trimming). */
  removed: number[];
  trimStart: number;
  trimEnd: number;
}

export interface Piece extends Range { index: number; removed: boolean }

/** Shortest piece, gap between two splits, or kept range (seconds). */
export const MIN_PIECE = 0.1;
const EPS = 1e-6;

export function initialEdit(duration: number): EditState {
  return { duration, cuts: [], removed: [], trimStart: 0, trimEnd: duration };
}

const bounds = (s: EditState): number[] => [0, ...s.cuts, s.duration];

/** Pieces visible inside the trim (first and last are clipped to it). */
export function pieces(s: EditState): Piece[] {
  const b = bounds(s);
  const out: Piece[] = [];
  for (let i = 0; i < b.length - 1; i++) {
    const start = Math.max(b[i], s.trimStart);
    const end = Math.min(b[i + 1], s.trimEnd);
    if (end - start > EPS) out.push({ index: i, start, end, removed: s.removed.includes(i) });
  }
  return out;
}

/** Index of the piece under `t` (whole-video index, clamped to the last piece). */
export function pieceAt(s: EditState, t: number): number {
  return Math.min(s.cuts.filter((c) => c <= t).length, s.cuts.length);
}

/** Splits the piece under `t`. No-op (same object) when `t` is outside the trim or too close to a cut or boundary. */
export function split(s: EditState, t: number): EditState {
  if (!Number.isFinite(t) || t <= s.trimStart + MIN_PIECE || t >= s.trimEnd - MIN_PIECE) return s;
  if (s.cuts.some((c) => Math.abs(c - t) < MIN_PIECE)) return s;
  const i = s.cuts.filter((c) => c < t).length;
  const cuts = [...s.cuts.slice(0, i), t, ...s.cuts.slice(i)];
  const removed = s.removed.flatMap((j) => (j < i ? [j] : j === i ? [j, j + 1] : [j + 1]));
  return { ...s, cuts, removed };
}

/** Moves split point `index` to `t`, between its neighbours (and inside the trim); which pieces are removed does not change. */
export function moveCut(s: EditState, index: number, t: number): EditState {
  if (!Number.isInteger(index) || index < 0 || index >= s.cuts.length || !Number.isFinite(t)) return s;
  const lower = Math.max(index > 0 ? s.cuts[index - 1] : 0, s.trimStart) + MIN_PIECE;
  const upper = Math.min(index < s.cuts.length - 1 ? s.cuts[index + 1] : s.duration, s.trimEnd) - MIN_PIECE;
  if (lower > upper) return s;
  const at = Math.min(Math.max(t, lower), upper);
  if (at === s.cuts[index]) return s;
  const cuts = [...s.cuts];
  cuts[index] = at;
  return { ...s, cuts };
}

export function toggleRemove(s: EditState, index: number): EditState {
  if (!Number.isInteger(index) || index < 0 || index > s.cuts.length) return s;
  const removed = s.removed.includes(index) ? s.removed.filter((j) => j !== index) : [...s.removed, index].sort((a, b) => a - b);
  return { ...s, removed };
}

/** Moves the trim handles (clamped to the video). Refuses a selection shorter than MIN_PIECE. */
export function setTrim(s: EditState, start: number, end: number): EditState {
  if (!Number.isFinite(start) || !Number.isFinite(end)) return s;
  const a = Math.min(Math.max(start, 0), s.duration);
  const b = Math.min(Math.max(end, 0), s.duration);
  if (b - a < MIN_PIECE) return s;
  return { ...s, trimStart: a, trimEnd: b };
}

/** Ranges to keep, in order: adjacent kept pieces merged, slivers under MIN_PIECE dropped. */
export function keptRanges(s: EditState): Range[] {
  const merged: Range[] = [];
  for (const p of pieces(s)) {
    if (p.removed) continue;
    const last = merged[merged.length - 1];
    if (last && p.start - last.end < EPS) last.end = p.end;
    else merged.push({ start: p.start, end: p.end });
  }
  return merged.filter((r) => r.end - r.start >= MIN_PIECE);
}

export function keptDuration(s: EditState): number {
  return keptRanges(s).reduce((sum, r) => sum + (r.end - r.start), 0);
}

/** Something is kept and the result differs from the original file. */
export function canExport(s: EditState): boolean {
  const kept = keptRanges(s);
  if (kept.length === 0) return false;
  const whole = kept.length === 1 && kept[0].start < EPS && s.duration - kept[0].end < EPS;
  return !whole;
}

/** Where playback should be at time `t`: `t` itself in a kept range, else the start of the next one, null after the last. */
export function nextPlayableTime(s: EditState, t: number): number | null {
  for (const r of keptRanges(s)) {
    if (t < r.start) return r.start;
    if (t < r.end) return t;
  }
  return null;
}

/** Undo / redo stack over immutable states. */
export class EditHistory {
  private past: EditState[] = [];
  private future: EditState[] = [];

  constructor(private current: EditState) {}

  get state(): EditState { return this.current; }
  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }

  /** Records `next` as the new state (ignored when equal to the current one); clears the redo stack. */
  apply(next: EditState): EditState {
    if (next === this.current || JSON.stringify(next) === JSON.stringify(this.current)) return this.current;
    this.past.push(this.current);
    this.future = [];
    this.current = next;
    return next;
  }

  undo(): EditState {
    const prev = this.past.pop();
    if (prev) {
      this.future.push(this.current);
      this.current = prev;
    }
    return this.current;
  }

  redo(): EditState {
    const next = this.future.pop();
    if (next) {
      this.past.push(this.current);
      this.current = next;
    }
    return this.current;
  }
}

/** `m:ss.t` (tenths truncated, never rounded up to the next second). */
export function formatClock(sec: number): string {
  const s = Number.isFinite(sec) ? Math.max(0, sec) : 0;
  const tenths = Math.floor(s * 10 + 1e-6);
  const m = Math.floor(tenths / 600);
  return `${m}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`;
}
