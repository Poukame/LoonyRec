import { afterEach, beforeEach, describe, expect, test, vi, type Mock } from 'vitest';
import { RecordingController, type ControllerDeps, type RecordingConfig } from '../../src/main/recording/controller';
import type { CaptureHandle } from '../../src/main/capture/process';
import type { SessionJournal } from '../../src/main/session/store';
import type { Rect, RecState } from '../../src/shared/types';

const A: Rect = { x: 10, y: 20, w: 100, h: 50 };
const B: Rect = { x: 300, y: 400, w: 60, h: 30 };
const NOTHING_MSG = 'La caméra a été perdue : il n\'y a plus rien à enregistrer. L\'enregistrement est arrêté.';

const cfg: RecordingConfig = {
  mode: 'fullscreen', captureRect: { x: 0, y: 0, w: 1920, h: 1080 },
  micSource: 'mic', micGainDb: 7, systemSource: null, withWebcam: true, outputDir: '/out',
};

interface FakeHandle extends CaptureHandle { stop: Mock<() => Promise<void>>; exit(code: number | null): void; args: string[] }

function fakeHandle(args: string[], spawnEpochMs: number): FakeHandle {
  const listeners: ((c: number | null) => void)[] = [];
  let exited = false;
  const exit = (code: number | null): void => {
    if (exited) return;
    exited = true;
    for (const l of listeners) l(code);
  };
  return {
    args, spawnEpochMs, exit,
    stop: vi.fn(async () => exit(0)),
    onExit: (cb) => { listeners.push(cb); },
  };
}

function deferred<T>(): { promise: Promise<T>; resolve(v: T): void; reject(e: unknown): void } {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function setup(over: Partial<ControllerDeps> = {}) {
  let journal: SessionJournal | null = null;
  let clock = 1_000_000;
  const handles: FakeHandle[] = [];
  const states: RecState[] = [];
  const store = {
    create: vi.fn(async (init: Parameters<ControllerDeps['store']['create']>[0]) => {
      journal = { ...init, version: 1, id: 'sess1', createdAt: 'x', status: 'recording', segments: [] };
      return structuredClone(journal);
    }),
    update: vi.fn(async (_id: string, mutate: (j: SessionJournal) => void) => {
      mutate(journal!);
      return structuredClone(journal!);
    }),
    dir: vi.fn((id: string) => `/sessions/${id}`),
    remove: vi.fn(async () => {}),
  };
  const deps: ControllerDeps = {
    store, encoder: 'libx264', display: ':0',
    validateOutputDir: vi.fn(async () => null),
    nextOutputBase: vi.fn(async (dir: string) => `${dir}/LoonyRec_2026-12-02_10-00-00`),
    startCapture: vi.fn((args: string[]) => {
      const h = fakeHandle(args, clock + 5);
      handles.push(h);
      return h;
    }),
    webcam: { startSegment: vi.fn(async () => clock + 7), stopSegment: vi.fn(async () => {}) },
    countdown: vi.fn(async () => true),
    assemble: vi.fn(async (_id: string, onProgress: (r: number) => void) => {
      onProgress(0.5);
      return { mainPath: '/out/a.mp4', webcamPath: '/out/a_webcam.mp4' };
    }),
    now: () => clock,
    events: {
      state: vi.fn((s: RecState) => { states.push(s); }),
      elapsed: vi.fn(), error: vi.fn(), done: vi.fn(), progress: vi.fn(),
    },
    ...over,
  };
  const c = new RecordingController(deps);
  return {
    c, deps, store, handles, states,
    journal: () => journal,
    advance: (ms: number) => { clock += ms; },
  };
}

// Horloges factices partout : aucun setInterval réel ne survit à un test.
beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('RecordingController', () => {
  test('pause and resume create two segments', async () => {
    const t = setup();
    await t.c.start(cfg);
    expect(t.c.state).toBe('recording');
    await t.c.pause();
    expect(t.c.state).toBe('paused');
    expect(t.handles[0].stop).toHaveBeenCalledTimes(1);
    expect(t.deps.webcam.stopSegment).toHaveBeenCalledTimes(1);
    await t.c.resume();
    expect(t.c.state).toBe('recording');

    const j = t.journal()!;
    expect(j.segments).toHaveLength(2);
    expect(j.segments[0]).toMatchObject({
      index: 0, captureFile: 'capture_0.mkv', webcamFile: 'webcam_0.webm',
      captureSpawnEpochMs: t.handles[0].spawnEpochMs,
    });
    expect(j.segments[0].webcamStartEpochMs).toEqual(expect.any(Number));
    expect(j.segments[1]).toMatchObject({ index: 1, captureFile: 'capture_1.mkv', webcamFile: 'webcam_1.webm' });
    expect(t.handles[1].args.at(-1)).toBe('/sessions/sess1/capture_1.mkv');
    expect(t.deps.webcam.startSegment).toHaveBeenLastCalledWith(1, '/sessions/sess1/webcam_1.webm');
    expect(t.store.create).toHaveBeenCalledWith({
      mode: 'fullscreen', captureRect: cfg.captureRect, encoder: 'libx264',
      audio: { mic: 'mic', system: null }, hasWebcam: true,
      outputBase: '/out/LoonyRec_2026-12-02_10-00-00',
    });

    await t.c.stop();
    expect(t.handles[1].stop).toHaveBeenCalledTimes(1);
    expect(t.journal()!.status).toBe('stopped');
    expect(t.deps.assemble).toHaveBeenCalledTimes(1);
    expect(t.deps.assemble).toHaveBeenCalledWith('sess1', expect.any(Function));
    expect(t.deps.events.progress).toHaveBeenCalledWith(0.5);
    expect(t.store.remove).toHaveBeenCalledWith('sess1');
    expect(t.deps.events.done).toHaveBeenCalledWith({ mainPath: '/out/a.mp4', webcamPath: '/out/a_webcam.mp4' });
    expect(t.c.state).toBe('idle');
    expect(t.states).toEqual(['countdown', 'recording', 'paused', 'recording', 'assembling', 'idle']);
    expect(t.deps.events.error).not.toHaveBeenCalled();
  });

  test('journal segment is written before capture and webcam are started', async () => {
    const t = setup();
    let seenAtSpawn: unknown = 'unset';
    let seenAtWebcam: unknown = 'unset';
    const spawn = vi.mocked(t.deps.startCapture);
    const orig = spawn.getMockImplementation()!;
    spawn.mockImplementation((args: string[]) => {
      seenAtSpawn = structuredClone(t.journal()!.segments[0]);
      return orig(args);
    });
    (t.deps.webcam.startSegment as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      seenAtWebcam = structuredClone(t.journal()!.segments[0]);
      return 42;
    });
    await t.c.start(cfg);
    expect(seenAtSpawn).toMatchObject({ index: 0, captureFile: 'capture_0.mkv', captureSpawnEpochMs: null });
    expect(seenAtWebcam).toMatchObject({ index: 0, webcamFile: 'webcam_0.webm', webcamStartEpochMs: null });
    expect(t.journal()!.segments[0].webcamStartEpochMs).toBe(42);
  });

  test('zones edited during blur apply to next segment only', async () => {
    const t = setup();
    t.c.zones = [A];
    await t.c.start(cfg);
    await t.c.beginBlurEdit();
    t.c.endBlurEdit([B]);
    expect(t.c.state).toBe('paused');
    await t.c.resume();
    const j = t.journal()!;
    expect(j.segments[0].zones).toEqual([A]);
    expect(j.segments[1].zones).toEqual([B]);
    expect(t.c.zones).toEqual([B]);
  });

  test('beginBlurEdit while recording pauses capture', async () => {
    const t = setup();
    await t.c.start(cfg);
    await t.c.beginBlurEdit();
    expect(t.handles[0].stop).toHaveBeenCalledTimes(1);
    expect(t.deps.webcam.stopSegment).toHaveBeenCalledTimes(1);
    expect(t.c.state).toBe('blurEditing');
    t.c.endBlurEdit([A]);
    expect(t.c.state).toBe('paused');
    expect(t.deps.startCapture).toHaveBeenCalledTimes(1); // pas de reprise auto
    expect(t.deps.events.error).not.toHaveBeenCalled(); // arrêt voulu, pas « inattendu »
  });

  test('blur edit from home returns to idle', async () => {
    const t = setup();
    await t.c.beginBlurEdit();
    expect(t.c.state).toBe('blurEditing');
    t.c.endBlurEdit([A, B]);
    expect(t.c.state).toBe('idle');
    expect(t.c.zones).toEqual([A, B]);
    expect(t.store.create).not.toHaveBeenCalled();
  });

  test('stop during countdown cancels (countdown resolves false)', async () => {
    const t = setup({ countdown: vi.fn(async () => false) });
    await t.c.start(cfg);
    expect(t.store.create).not.toHaveBeenCalled();
    expect(t.deps.startCapture).not.toHaveBeenCalled();
    expect(t.c.state).toBe('idle');
  });

  test('stop during countdown cancels (stop() called while counting)', async () => {
    const cd = deferred<boolean>();
    const t = setup({ countdown: vi.fn(() => cd.promise) });
    const started = t.c.start(cfg);
    await vi.waitFor(() => expect(t.c.state).toBe('countdown'));
    await t.c.stop();
    await started;
    cd.resolve(true); // le compte à rebours de l'overlay finit quand même : sans effet
    await Promise.resolve();
    expect(t.store.create).not.toHaveBeenCalled();
    expect(t.deps.startCapture).not.toHaveBeenCalled();
    expect(t.deps.assemble).not.toHaveBeenCalled();
    expect(t.c.state).toBe('idle');
  });

  test.each(['recording', 'paused', 'blurEditing'] as const)('cancel from %s: segment closed, session removed, nothing assembled', async (from) => {
    const t = setup();
    await t.c.start(cfg);
    if (from === 'paused') await t.c.pause();
    if (from === 'blurEditing') await t.c.beginBlurEdit();
    expect(t.c.state).toBe(from);
    await t.c.cancel();
    expect(t.c.state).toBe('idle');
    expect(t.handles[0].stop).toHaveBeenCalledTimes(1);
    expect(t.deps.webcam.stopSegment).toHaveBeenCalledTimes(1);
    expect(t.store.remove).toHaveBeenCalledWith('sess1');
    expect(t.deps.assemble).not.toHaveBeenCalled();
    expect(t.deps.events.done).not.toHaveBeenCalled();
    expect(t.states).not.toContain('assembling');
    // Un nouvel enregistrement repart de zéro.
    await t.c.start(cfg);
    expect(t.c.state).toBe('recording');
  });

  test('cancel during countdown behaves like stop: nothing created', async () => {
    const gate = deferred<boolean>();
    const t = setup({ countdown: vi.fn(() => gate.promise) });
    const started = t.c.start(cfg);
    await vi.waitFor(() => expect(t.c.state).toBe('countdown'));
    await t.c.cancel();
    await started;
    expect(t.c.state).toBe('idle');
    expect(t.store.create).not.toHaveBeenCalled();
    expect(t.deps.startCapture).not.toHaveBeenCalled();
  });

  test('cancel when idle is a no-op', async () => {
    const t = setup();
    await t.c.cancel();
    expect(t.c.state).toBe('idle');
    expect(t.store.remove).not.toHaveBeenCalled();
    expect(t.deps.events.state).not.toHaveBeenCalled();
  });

  test('refuses to start when output dir is invalid', async () => {
    const t = setup({ validateOutputDir: vi.fn(async () => 'Dossier introuvable') });
    await t.c.start(cfg);
    expect(t.deps.events.error).toHaveBeenCalledWith('Dossier introuvable');
    expect(t.deps.countdown).not.toHaveBeenCalled();
    expect(t.deps.startCapture).not.toHaveBeenCalled();
    expect(t.store.create).not.toHaveBeenCalled();
    expect(t.c.state).toBe('idle');
  });

  test('stops and assembles when capture exits unexpectedly', async () => {
    const t = setup();
    await t.c.start(cfg);
    t.handles[0].exit(1);
    await vi.waitFor(() => expect(t.c.state).toBe('idle'));
    expect(t.deps.events.error).toHaveBeenCalledWith(
      'L\'enregistrement de l\'écran s\'est arrêté de façon inattendue. Ce qui a été enregistré va être assemblé.',
    );
    expect(t.deps.assemble).toHaveBeenCalledTimes(1);
    expect(t.deps.events.done).toHaveBeenCalled();
  });

  test('capture exit null (crash) while recording also stops', async () => {
    const t = setup();
    await t.c.start(cfg);
    t.handles[0].exit(null);
    await vi.waitFor(() => expect(t.deps.assemble).toHaveBeenCalledTimes(1));
    expect(t.deps.events.error).toHaveBeenCalledWith(expect.stringContaining('inattendue'));
  });

  test('a non-zero exit caused by our own stop is not reported', async () => {
    const t = setup();
    await t.c.start(cfg);
    t.handles[0].stop.mockImplementation(async () => t.handles[0].exit(255));
    await t.c.pause();
    await Promise.resolve();
    expect(t.deps.events.error).not.toHaveBeenCalled();
    expect(t.c.state).toBe('paused');
    expect(t.deps.assemble).not.toHaveBeenCalled();
  });

  test('continues without webcam when camera is lost', async () => {
    const t = setup();
    const startSeg = t.deps.webcam.startSegment as ReturnType<typeof vi.fn>;
    startSeg.mockRejectedValueOnce(new Error('NotReadableError'));
    await t.c.start(cfg);
    expect(t.c.state).toBe('recording');
    expect(t.journal()!.segments[0]).toMatchObject({ webcamFile: null, webcamStartEpochMs: null, captureFile: 'capture_0.mkv' });
    expect(t.deps.events.error).toHaveBeenCalledWith(expect.stringContaining('caméra'));
    await t.c.pause();
    expect(t.deps.webcam.stopSegment).not.toHaveBeenCalled();
    await t.c.stop();

    // Perte en cours de route : les segments suivants n'ont plus de webcam.
    const u = setup();
    await u.c.start(cfg);
    await u.c.onWebcamLost();
    expect(u.deps.events.error).toHaveBeenCalledWith(expect.stringContaining('caméra'));
    expect(u.c.state).toBe('recording');
    await u.c.pause();
    await u.c.resume();
    expect(u.deps.webcam.startSegment).toHaveBeenCalledTimes(1);
    expect(u.journal()!.segments[0].webcamFile).toBe('webcam_0.webm');
    expect(u.journal()!.segments[1]).toMatchObject({ webcamFile: null, webcamStartEpochMs: null });
  });

  test('without webcam: no webcam segment, null captureFile when nothing to capture', async () => {
    const t = setup();
    await t.c.start({ ...cfg, mode: 'webcam', captureRect: null, micSource: null, withWebcam: true });
    expect(t.deps.startCapture).not.toHaveBeenCalled();
    expect(t.journal()!.segments[0]).toMatchObject({ captureFile: null, captureSpawnEpochMs: null, webcamFile: 'webcam_0.webm' });

    const u = setup();
    await u.c.start({ ...cfg, withWebcam: false });
    expect(u.deps.webcam.startSegment).not.toHaveBeenCalled();
    expect(u.journal()!.segments[0]).toMatchObject({ captureFile: 'capture_0.mkv', webcamFile: null });
  });

  test('keeps session when assembly fails', async () => {
    const t = setup({ assemble: vi.fn(async () => { throw new Error('ffmpeg a échoué'); }) });
    await t.c.start(cfg);
    await t.c.stop();
    expect(t.deps.events.error).toHaveBeenCalledWith(expect.stringContaining('ffmpeg a échoué'));
    expect(t.store.remove).not.toHaveBeenCalled();
    expect(t.deps.events.done).not.toHaveBeenCalled();
    expect(t.journal()!.status).toBe('stopped');
    expect(t.c.state).toBe('idle');
  });

  test('elapsed is emitted every second and excludes paused time', async () => {
    const t = setup();
    await t.c.start(cfg);
    const elapsed = t.deps.events.elapsed as ReturnType<typeof vi.fn>;
    t.advance(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(elapsed).toHaveBeenLastCalledWith(1000);
    t.advance(1500);
    await vi.advanceTimersByTimeAsync(1000);
    expect(elapsed).toHaveBeenLastCalledWith(2500);
    await t.c.pause();
    const calls = elapsed.mock.calls.length;
    t.advance(60_000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(elapsed.mock.calls.length).toBe(calls); // rien pendant la pause
    await t.c.resume();
    t.advance(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(elapsed).toHaveBeenLastCalledWith(3500);
    await t.c.stop();
    const after = elapsed.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(elapsed.mock.calls.length).toBe(after);
  });

  test('actions are serialized and invalid ones are no-ops', async () => {
    const t = setup();
    await t.c.pause(); // idle : sans effet
    await t.c.resume();
    await t.c.stop();
    expect(t.c.state).toBe('idle');
    await t.c.start(cfg);
    await Promise.all([t.c.pause(), t.c.pause()]); // double appui
    expect(t.handles[0].stop).toHaveBeenCalledTimes(1);
    expect(t.c.state).toBe('paused');
    await Promise.all([t.c.resume(), t.c.resume()]);
    expect(t.deps.startCapture).toHaveBeenCalledTimes(2);
    expect(t.journal()!.segments).toHaveLength(2);
    await t.c.start(cfg); // déjà en cours : sans effet
    expect(t.store.create).toHaveBeenCalledTimes(1);
    t.c.endBlurEdit([B]); // pas en édition : sans effet
    expect(t.c.zones).toEqual([]);
    expect(t.c.state).toBe('recording');
  });
  test('resume: first journal update fails → error, stop and assemble what exists', async () => {
    const t = setup();
    await t.c.start(cfg);
    await t.c.pause();
    t.store.update.mockImplementationOnce(async () => { throw new Error('disque plein'); });
    await t.c.resume();
    expect(t.deps.events.error).toHaveBeenCalledWith(expect.stringContaining('disque plein'));
    expect(t.deps.startCapture).toHaveBeenCalledTimes(1); // pas de segment 1
    expect(t.deps.assemble).toHaveBeenCalledTimes(1);
    expect(t.journal()!.status).toBe('stopped');
    expect(t.c.state).toBe('idle');
    expect(vi.getTimerCount()).toBe(0);
  });

  test('resume: second journal update fails → ticker was running, then stop and assemble', async () => {
    const t = setup();
    await t.c.start(cfg);
    await t.c.pause();
    const orig = t.store.update.getMockImplementation()!;
    const gate = deferred<void>();
    t.store.update
      .mockImplementationOnce(orig) // entrée du segment 1
      .mockImplementationOnce(async () => { await gate.promise; throw new Error('disque plein'); });
    const resumed = t.c.resume();
    await vi.waitFor(() => expect(t.handles).toHaveLength(2));
    await vi.waitFor(() => expect(t.store.update).toHaveBeenCalledTimes(4));
    expect(vi.getTimerCount()).toBe(1); // la capture tourne : le chrono aussi
    gate.resolve();
    await resumed;
    expect(t.deps.events.error).toHaveBeenCalledWith(expect.stringContaining('disque plein'));
    expect(t.handles[1].stop).toHaveBeenCalledTimes(1);
    expect(t.deps.assemble).toHaveBeenCalledTimes(1);
    expect(t.c.state).toBe('idle');
    expect(vi.getTimerCount()).toBe(0);
  });

  test('stop right after the countdown, before the session exists, creates nothing', async () => {
    const base = deferred<string>();
    const t = setup({ nextOutputBase: vi.fn(() => base.promise) });
    const started = t.c.start(cfg);
    await vi.waitFor(() => expect(t.deps.nextOutputBase).toHaveBeenCalled());
    expect(t.c.state).toBe('countdown');
    const stopped = t.c.stop();
    base.resolve('/out/x');
    await started;
    await stopped;
    expect(t.store.create).not.toHaveBeenCalled();
    expect(t.deps.startCapture).not.toHaveBeenCalled();
    expect(t.deps.assemble).not.toHaveBeenCalled();
    expect(t.c.state).toBe('idle');
  });

  test('stop while the session is being created removes it without capturing', async () => {
    const t = setup();
    const orig = t.store.create.getMockImplementation()!;
    const gate = deferred<void>();
    t.store.create.mockImplementationOnce(async (init) => { await gate.promise; return orig(init); });
    const started = t.c.start(cfg);
    await vi.waitFor(() => expect(t.store.create).toHaveBeenCalled());
    const stopped = t.c.stop();
    gate.resolve();
    await started;
    await stopped;
    expect(t.store.remove).toHaveBeenCalledWith('sess1');
    expect(t.deps.startCapture).not.toHaveBeenCalled();
    expect(t.deps.webcam.startSegment).not.toHaveBeenCalled();
    expect(t.deps.assemble).not.toHaveBeenCalled();
    expect(t.c.state).toBe('idle');
  });

  test('zones are frozen when the segment opens, even if the journal write is slow', async () => {
    const t = setup();
    t.c.zones = [A];
    await t.c.start(cfg);
    await t.c.pause();
    const orig = t.store.update.getMockImplementation()!;
    const gate = deferred<void>();
    t.store.update.mockImplementationOnce(async (id, mutate) => { await gate.promise; return orig(id, mutate); });
    const resumed = t.c.resume();
    await vi.waitFor(() => expect(t.store.update).toHaveBeenCalledTimes(3)); // écriture du segment 1 en cours
    t.c.zones = [B]; // modification pendant l'ouverture
    gate.resolve();
    await resumed;
    expect(t.journal()!.segments[1].zones).toEqual([A]);
  });

  test('webcam mode without audio: losing the camera stops and assembles', async () => {
    const camOnly: RecordingConfig = { ...cfg, mode: 'webcam', captureRect: null, micSource: null, systemSource: null, withWebcam: true };
    const t = setup();
    await t.c.start(camOnly);
    expect(t.c.state).toBe('recording');
    await t.c.onWebcamLost();
    expect(t.deps.events.error).toHaveBeenCalledWith(NOTHING_MSG);
    expect(t.deps.events.error).not.toHaveBeenCalledWith(expect.stringContaining('continue sans webcam'));
    expect(t.deps.webcam.stopSegment).toHaveBeenCalledTimes(1);
    expect(t.deps.assemble).toHaveBeenCalledTimes(1);
    expect(t.c.state).toBe('idle');

    // Caméra indisponible dès l'ouverture du segment : rien n'est enregistré.
    const u = setup();
    vi.mocked(u.deps.webcam.startSegment).mockRejectedValueOnce(new Error('NotReadableError'));
    await u.c.start(camOnly);
    expect(u.deps.events.error).toHaveBeenCalledWith(NOTHING_MSG);
    expect(u.journal()!.segments[0]).toMatchObject({ captureFile: null, webcamFile: null });
    expect(u.deps.assemble).toHaveBeenCalledTimes(1);
    expect(u.c.state).toBe('idle');
    expect(vi.getTimerCount()).toBe(0);
  });
});
