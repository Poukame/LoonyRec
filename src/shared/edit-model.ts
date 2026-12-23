/**
 * Pure model of the post-recording editor: a video is cut into pieces by split points, pieces can be
 * removed, and the start/end can be trimmed. Nothing here touches the DOM or ffmpeg, so it is unit-tested.
 * All states are immutable: every function returns a new state (or the same object when nothing changes).
 */

export interface Range { start: number; end: number }

/**
 * A stretch of one video on the timeline: the recording, or a video the user added. A video whose pieces were
 * moved apart is several clips with the same id; stretches that follow each other in the video are always one clip.
 */
export interface Clip {
  /** Id of the video (shared by all its clips). */
  id: string;
  /** Where the stretch starts in the video (absent: at its beginning). */
  from?: number;
  duration: number;
  source: 'recording' | 'added';
  /** File name shown in the timeline (empty for the recording). */
  name: string;
}

/** Id of the recording's clip (an added clip gets its id from the main process). */
export const RECORDING_CLIP = 'rec';

export interface EditState {
  /** Total length of the timeline: the sum of the clips. */
  duration: number;
  /** Videos in timeline order; their edges are fixed split points (a piece never spans two clips). */
  clips: Clip[];
  /** Sorted split points (seconds). Pieces span consecutive values of bounds = [0, ...cuts and clip edges, duration]. */
  cuts: number[];
  /** Sorted indices of removed pieces (indices over the whole timeline, stable while trimming). */
  removed: number[];
  trimStart: number;
  trimEnd: number;
}

export interface Piece extends Range { index: number; removed: boolean }

/** Part of a clip to keep, in the clip's own time. */
export interface ClipRange extends Range { clipId: string }

/** Shortest piece, gap between two splits, or kept range (seconds). */
export const MIN_PIECE = 0.1;
const EPS = 1e-6;

export function initialEdit(duration: number): EditState {
  return {
    duration, clips: [{ id: RECORDING_CLIP, duration, source: 'recording', name: '' }],
    cuts: [], removed: [], trimStart: 0, trimEnd: duration,
  };
}

/** Empty timeline of the standalone editor: videos are added with insertClips. */
export function emptyEdit(): EditState {
  return { duration: 0, clips: [], cuts: [], removed: [], trimStart: 0, trimEnd: 0 };
}

/** Start time of each clip, plus the end of the timeline. */
function clipOffsets(s: EditState): number[] {
  const out = [0];
  for (const c of s.clips) out.push(out[out.length - 1] + c.duration);
  return out;
}

/** Edges between clips (inside the timeline). */
const clipEdges = (s: EditState): number[] => clipOffsets(s).slice(1, -1);

/** Split points and clip edges, sorted, inside the timeline. */
const inner = (s: EditState): number[] => [...s.cuts, ...clipEdges(s)].sort((a, b) => a - b);

const bounds = (s: EditState): number[] => [0, ...inner(s), s.duration];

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
  const b = inner(s);
  return Math.min(b.filter((c) => c <= t).length, b.length);
}

/** Splits the piece under `t`. No-op (same object) when `t` is outside the trim or too close to a cut or boundary. */
export function split(s: EditState, t: number): EditState {
  if (!Number.isFinite(t) || t <= s.trimStart + MIN_PIECE || t >= s.trimEnd - MIN_PIECE) return s;
  if (inner(s).some((c) => Math.abs(c - t) < MIN_PIECE)) return s;
  const i = inner(s).filter((c) => c < t).length;
  const cuts = [...s.cuts, t].sort((a, b) => a - b);
  const removed = s.removed.flatMap((j) => (j < i ? [j] : j === i ? [j, j + 1] : [j + 1]));
  return { ...s, cuts, removed };
}

/** Moves split point `index` to `t`, between its neighbours (and inside the trim); which pieces are removed does not change. */
export function moveCut(s: EditState, index: number, t: number): EditState {
  if (!Number.isInteger(index) || index < 0 || index >= s.cuts.length || !Number.isFinite(t)) return s;
  const b = bounds(s);
  const k = b.indexOf(s.cuts[index]);
  const lower = Math.max(b[k - 1], s.trimStart) + MIN_PIECE;
  const upper = Math.min(b[k + 1], s.trimEnd) - MIN_PIECE;
  if (lower > upper) return s;
  const at = Math.min(Math.max(t, lower), upper);
  if (at === s.cuts[index]) return s;
  const cuts = [...s.cuts];
  cuts[index] = at;
  return { ...s, cuts };
}

export function toggleRemove(s: EditState, index: number): EditState {
  if (!Number.isInteger(index) || index < 0 || index > inner(s).length) return s;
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

/** Something is kept and the result differs from the original recording. */
export function canExport(s: EditState): boolean {
  const kept = rangesByClip(s);
  if (kept.length === 0) return false;
  const recorded = s.clips.filter((c) => c.id === RECORDING_CLIP).reduce((sum, c) => sum + c.duration, 0);
  const whole = kept.length === 1 && kept[0].clipId === RECORDING_CLIP && kept[0].start < EPS && recorded - kept[0].end < EPS;
  return !whole;
}

/** Clip under `t` (at an edge, the later clip; at the very end, the last one), with its index and start time. The timeline must not be empty. */
export function clipAt(s: EditState, t: number): { clip: Clip; index: number; offset: number } {
  const off = clipOffsets(s);
  let index = 0;
  while (index < s.clips.length - 1 && t >= off[index + 1]) index++;
  return { clip: s.clips[index], index, offset: off[index] };
}

/** Kept ranges cut at clip edges, in timeline order and in each video's own time (slivers under MIN_PIECE dropped). */
export function rangesByClip(s: EditState): ClipRange[] {
  const off = clipOffsets(s);
  const out: ClipRange[] = [];
  for (const r of keptRanges(s)) {
    s.clips.forEach((c, i) => {
      const start = Math.max(r.start, off[i]);
      const end = Math.min(r.end, off[i + 1]);
      const shift = (c.from ?? 0) - off[i];
      if (end - start >= MIN_PIECE - EPS) out.push({ clipId: c.id, start: start + shift, end: end + shift });
    });
  }
  return out;
}

/**
 * Turns the trim into split points and removed pieces, so the trim handles can cover the whole timeline again
 * (used before a clip is added or removed: a trimmed-away part stays out). A trim edge within MIN_PIECE of a bound snaps to it.
 */
function bakeTrim(s: EditState): EditState {
  let cuts = [...s.cuts];
  const edgeAt = (t: number): number | null => {
    if (t < EPS || t > s.duration - EPS) return null;
    const near = [...cuts, ...clipEdges(s)].find((c) => Math.abs(c - t) < MIN_PIECE);
    if (near !== undefined) return near;
    cuts = [...cuts, t].sort((a, b) => a - b);
    return t;
  };
  const startEdge = edgeAt(s.trimStart);
  const endEdge = edgeAt(s.trimEnd);
  if (startEdge === null && endEdge === null) return s;
  // Re-index removed pieces over the new bounds: a new piece inherits the state of the piece it came from.
  const tmp: EditState = { ...s, cuts, trimStart: 0, trimEnd: s.duration };
  const removed: number[] = [];
  pieces(tmp).forEach((p) => {
    const mid = (p.start + p.end) / 2;
    const outside = (startEdge !== null && mid < startEdge) || (endEdge !== null && mid > endEdge);
    if (outside || s.removed.includes(pieceAt(s, mid))) removed.push(p.index);
  });
  return { ...tmp, removed };
}

/** Adds a whole clip at the start or the end of the timeline (one new kept piece). */
export function insertClip(state: EditState, clip: Clip, at: 'start' | 'end'): EditState {
  if (!(clip.duration > 0) || state.clips.some((c) => c.id === clip.id)) return state;
  const s = bakeTrim(state);
  const duration = s.duration + clip.duration;
  if (at === 'end') return { ...s, duration, clips: [...s.clips, clip], trimStart: 0, trimEnd: duration };
  return {
    ...s, duration, clips: [clip, ...s.clips],
    cuts: s.cuts.map((c) => c + clip.duration),
    removed: s.removed.map((j) => j + 1),
    trimStart: 0, trimEnd: duration,
  };
}

/** Adds several clips at once at the start or the end, in the given order. */
export function insertClips(state: EditState, clips: Clip[], at: 'start' | 'end'): EditState {
  return (at === 'end' ? clips : [...clips].reverse()).reduce((s, c) => insertClip(s, c, at), state);
}

/** A piece on its own: the part of a video it shows. */
interface Segment { clip: Clip; from: number; duration: number; removed: boolean }

/** Every piece of a state without trim (see bakeTrim), in timeline order. */
function segments(s: EditState): Segment[] {
  return pieces(s).map((p) => {
    const { clip, offset } = clipAt(s, (p.start + p.end) / 2);
    return { clip, from: (clip.from ?? 0) + p.start - offset, duration: p.end - p.start, removed: p.removed };
  });
}

/** Timeline made of these pieces. Pieces that follow each other in the same video share a clip, with a movable cut between them. */
function fromSegments(segs: Segment[]): EditState {
  const clips: Clip[] = [];
  const cuts: number[] = [];
  let at = 0;
  let videoEnd = 0; // where the last piece stops in its video
  for (const g of segs) {
    const last = clips[clips.length - 1];
    if (last?.id === g.clip.id && Math.abs(videoEnd - g.from) < EPS) {
      cuts.push(at);
      last.duration += g.duration;
    } else {
      const { id, source, name } = g.clip;
      clips.push({ id, duration: g.duration, source, name, ...(g.from > EPS ? { from: g.from } : {}) });
    }
    at += g.duration;
    videoEnd = g.from + g.duration;
  }
  const duration = clips.reduce((sum, c) => sum + c.duration, 0);
  return { duration, clips, cuts, removed: segs.flatMap((g, i) => (g.removed ? [i] : [])), trimStart: 0, trimEnd: duration };
}

/**
 * Moves the piece `index` in front of the `to`-th visible piece (`to` = their number: to the end).
 * Gives the new state (the same object when nothing moves) and where the piece now starts.
 */
export function movePiece(state: EditState, index: number, to: number): { state: EditState; start: number } {
  const shown = pieces(state);
  const n = shown.findIndex((p) => p.index === index);
  if (n < 0 || !Number.isInteger(to) || to < 0 || to > shown.length || to === n || to === n + 1) {
    return { state, start: shown[n]?.start ?? 0 };
  }
  // The trim becomes removed pieces: find the piece and the place it goes to among all of them, by time.
  const s = bakeTrim(state);
  const all = pieces(s);
  const mid = (shown[n].start + shown[n].end) / 2;
  const src = all.findIndex((p) => mid >= p.start && mid < p.end);
  const target = to < shown.length ? shown[to].start : shown[shown.length - 1].end;
  const edges = [...all.map((p) => p.start), s.duration];
  const slot = edges.reduce((best, e, i) => (Math.abs(e - target) < Math.abs(edges[best] - target) ? i : best), 0);
  const segs = segments(s);
  const [moved] = segs.splice(src, 1);
  const dest = slot > src ? slot - 1 : slot;
  segs.splice(dest, 0, moved);
  return { state: fromSegments(segs), start: segs.slice(0, dest).reduce((sum, g) => sum + g.duration, 0) };
}

/** Takes an added video out of the timeline: all its pieces, wherever they were moved. The recording stays. */
export function removeClip(state: EditState, id: string): EditState {
  if (!state.clips.some((c) => c.id === id && c.source !== 'recording')) return state;
  return fromSegments(segments(bakeTrim(state)).filter((g) => g.clip.id !== id));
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
