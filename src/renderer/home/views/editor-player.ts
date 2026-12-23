/** A clip as the player sees it: the file, where the clip starts in it (default 0) and how long it lasts on the timeline. */
export interface PlayerClip { url: string; duration: number; from?: number }

export interface Player {
  /** Playhead on the whole timeline (seconds). */
  now(): number;
  /** Moves the playhead; loads another file when `t` falls in another clip. */
  seek(t: number): void;
  play(): void;
  pause(): void;
  readonly paused: boolean;
  /** The clips changed (added, removed, undone): the playhead is kept, clamped to the new timeline. */
  setClips(clips: PlayerClip[]): void;
  /** Called every frame while playing: goes on to the next clip at the end of one, stops after the last. */
  tick(): void;
}

/** Seconds before the end of a clip at which playback moves on (the last frame may never be reported). */
const END_SLACK = 0.03;

/**
 * Plays the timeline's clips one after the other in a single <video>. The element keeps one file at a time;
 * crossing a clip edge swaps its source and carries on from the same point. `onPlayState` reports play / pause
 * (the element itself pauses while a source loads, so its own events are not the user's intent).
 */
export function createPlayer(video: HTMLVideoElement, initial: PlayerClip[], onPlayState: (playing: boolean) => void): Player {
  const playElement = (): void => {
    try {
      void Promise.resolve(video.play()).catch(() => undefined);
    } catch { /* no media to play (yet) */ }
  };
  let clips = initial;
  let index = 0;                       // clip loaded in the element
  let loadedUrl = clips[0]?.url ?? ''; // the element starts on the first clip (its src is set by the caller)
  let pending: number | null = null;   // time in the file to apply once the new source is loaded
  let playing = false;

  const offset = (i: number): number => clips.slice(0, i).reduce((sum, c) => sum + c.duration, 0);
  const total = (): number => offset(clips.length);
  const clamp = (t: number): number => Math.min(Math.max(Number.isFinite(t) ? t : 0, 0), total());
  /** Clip under `t`: at an edge the later one, at the very end the last one. */
  const clipIndexAt = (t: number): number => {
    let i = 0;
    while (i < clips.length - 1 && t >= offset(i + 1)) i++;
    return i;
  };
  const from = (i: number): number => clips[i]?.from ?? 0;
  /** Time in the current clip. */
  const local = (): number => Math.min(Math.max((pending ?? video.currentTime) - from(index), 0), clips[index]?.duration ?? 0);

  const setPlaying = (on: boolean): void => {
    if (playing === on) return;
    playing = on;
    onPlayState(on);
  };

  video.addEventListener('loadedmetadata', () => {
    if (pending !== null) {
      video.currentTime = pending;
      pending = null;
    }
    if (playing) playElement();
  });

  function load(i: number, at: number): void {
    index = i;
    const url = clips[i].url;
    if (url === loadedUrl) {
      // Still loading: the time is applied once it is ready.
      if (pending !== null) { pending = from(i) + at; return; }
      const stopped = video.ended; // the element stops by itself at the end of the file
      video.currentTime = from(i) + at;
      if (playing && stopped) playElement();
      return;
    }
    loadedUrl = url;
    pending = from(i) + at;
    video.src = url;
  }

  return {
    now: () => clamp(offset(index) + local()),
    seek(t) {
      if (clips.length === 0) return;
      const at = clamp(t);
      const i = clipIndexAt(at);
      load(i, Math.max(0, at - offset(i)));
    },
    play() {
      setPlaying(true);
      if (pending === null) playElement();
    },
    pause() {
      setPlaying(false);
      try { video.pause(); } catch { /* nothing loaded */ }
    },
    get paused() { return !playing; },
    setClips(next) {
      const at = clamp(offset(index) + local());
      clips = next;
      this.seek(Math.min(at, total()));
    },
    tick() {
      if (!playing || pending !== null) return;
      const c = clips[index];
      if (!c) return;
      if (video.ended || video.currentTime >= from(index) + c.duration - END_SLACK) {
        if (index < clips.length - 1) this.seek(offset(index + 1));
        else this.pause();
      }
    },
  };
}
