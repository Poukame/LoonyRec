import { join } from 'node:path';
import { buildCaptureArgs } from '../capture/args';
import type { CaptureHandle } from '../capture/process';
import type { SessionStore } from '../session/store';
import type { CaptureEncoder, CaptureMode, Rect, RecState } from '../../shared/types';

export interface RecordingConfig { mode: CaptureMode; captureRect: Rect | null; micSource: string | null; systemSource: string | null; withWebcam: boolean; outputDir: string }
export interface ControllerDeps {
  store: Pick<SessionStore, 'create' | 'update' | 'dir' | 'remove'>;
  encoder: CaptureEncoder; display: string;
  validateOutputDir(dir: string): Promise<string | null>;
  nextOutputBase(dir: string): Promise<string>;
  startCapture(args: string[]): CaptureHandle;
  webcam: { startSegment(index: number, path: string): Promise<number>; stopSegment(): Promise<void> }; // startSegment → epoch ms du début
  countdown(): Promise<boolean>;                    // false = annulé
  assemble(sessionId: string, onProgress: (r: number) => void): Promise<{ mainPath: string; webcamPath: string | null }>;
  now(): number;
  events: { state(s: RecState): void; elapsed(ms: number): void; error(msg: string): void; done(r: { mainPath: string; webcamPath: string | null }): void; progress(r: number): void };
}

const MSG_CAPTURE_LOST = 'L\'enregistrement de l\'écran s\'est arrêté de façon inattendue. Ce qui a été enregistré va être assemblé.';
const MSG_WEBCAM_LOST = 'La caméra n\'est plus disponible : l\'enregistrement continue sans webcam.';
const TICK_MS = 1000;

interface Session { id: string; cfg: RecordingConfig; nextIndex: number; finishedMs: number; webcamLost: boolean }
interface OpenSegment { handle: CaptureHandle | null; webcam: boolean; startedAt: number; closing: boolean }

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Machine à états de l'enregistrement. Chaque start/resume ouvre un segment ; pause/blur/stop le ferment.
 * Les zones Blur sont copiées dans le segment à son ouverture : elles sont constantes sur un segment.
 */
export class RecordingController {
  zones: Rect[] = [];
  private current: RecState = 'idle';
  private session: Session | null = null;
  private segment: OpenSegment | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private queue: Promise<void> = Promise.resolve();
  /** Démarrage en cours (avant création de la session) ; stop() l'annule. */
  private pendingStart: { cancelled: boolean; cancel(): void } | null = null;

  constructor(private readonly deps: ControllerDeps) {}

  get state(): RecState {
    return this.current;
  }

  start(cfg: RecordingConfig): Promise<void> {
    return this.enqueue(() => this.doStart(cfg));
  }

  pause(): Promise<void> {
    return this.enqueue(async () => {
      if (this.current !== 'recording') return;
      await this.closeSegment();
      this.setState('paused');
    });
  }

  resume(): Promise<void> {
    return this.enqueue(async () => {
      if (this.current !== 'paused' || !this.session) return;
      this.setState('recording');
      await this.openSegment();
    });
  }

  stop(): Promise<void> {
    // Hors file : un stop pendant le compte à rebours doit débloquer le start en attente.
    if (this.pendingStart) this.pendingStart.cancel();
    return this.enqueue(() => this.doStop());
  }

  beginBlurEdit(): Promise<void> {
    return this.enqueue(async () => {
      if (this.current === 'recording') await this.closeSegment();
      else if (this.current !== 'paused' && this.current !== 'idle') return;
      this.setState('blurEditing');
    });
  }

  endBlurEdit(zones: Rect[]): void {
    if (this.current !== 'blurEditing') return;
    this.zones = zones.map((z) => ({ ...z }));
    this.setState(this.session ? 'paused' : 'idle');
  }

  async onWebcamLost(): Promise<void> {
    const s = this.session;
    if (!s || !s.cfg.withWebcam || s.webcamLost) return;
    s.webcamLost = true;
    this.deps.events.error(MSG_WEBCAM_LOST);
  }

  private enqueue(action: () => Promise<void>): Promise<void> {
    const run = this.queue.then(action).catch((e: unknown) => {
      console.error('[recording] action échouée :', e);
      this.deps.events.error(`Erreur d'enregistrement : ${errMsg(e)}`);
    });
    this.queue = run;
    return run;
  }

  private setState(s: RecState): void {
    if (s === this.current) return;
    this.current = s;
    this.deps.events.state(s);
  }

  private async doStart(cfg: RecordingConfig): Promise<void> {
    if (this.current !== 'idle') return;
    let cancel!: () => void;
    const cancelled = new Promise<boolean>((r) => (cancel = () => r(false)));
    const pending = { cancelled: false, cancel: () => { pending.cancelled = true; cancel(); } };
    this.pendingStart = pending;
    try {
      const invalid = await this.deps.validateOutputDir(cfg.outputDir);
      if (invalid) {
        this.deps.events.error(invalid);
        return;
      }
      if (pending.cancelled) return;
      this.setState('countdown');
      const go = await Promise.race([this.deps.countdown(), cancelled]);
      if (!go || pending.cancelled) {
        this.setState('idle');
        return;
      }
      this.pendingStart = null;
      const outputBase = await this.deps.nextOutputBase(cfg.outputDir);
      const journal = await this.deps.store.create({
        mode: cfg.mode, captureRect: cfg.captureRect, encoder: this.deps.encoder,
        audio: { mic: cfg.micSource, system: cfg.systemSource }, hasWebcam: cfg.withWebcam, outputBase,
      });
      this.session = { id: journal.id, cfg, nextIndex: 0, finishedMs: 0, webcamLost: false };
      this.setState('recording');
      await this.openSegment();
    } catch (e) {
      if (this.session) {
        // La session existe : on garde ce qui a été enregistré et on tente l'assemblage.
        this.deps.events.error(`Erreur d'enregistrement : ${errMsg(e)}`);
        await this.doStop();
      } else {
        this.setState('idle');
        throw e;
      }
    } finally {
      if (this.pendingStart === pending) this.pendingStart = null;
    }
  }

  private async openSegment(): Promise<void> {
    const s = this.session!;
    const { store, webcam } = this.deps;
    const index = s.nextIndex++;
    const dir = store.dir(s.id);
    const captureFile = `capture_${index}.mkv`;
    const args = buildCaptureArgs({
      display: this.deps.display, rect: s.cfg.captureRect, micSource: s.cfg.micSource,
      systemSource: s.cfg.systemSource, encoder: this.deps.encoder, outPath: join(dir, captureFile),
    });
    const withWebcam = s.cfg.withWebcam && !s.webcamLost;
    const webcamFile = withWebcam ? `webcam_${index}.webm` : null;

    await store.update(s.id, (j) => {
      j.segments.push({
        index, captureFile: args ? captureFile : null, captureSpawnEpochMs: null,
        webcamFile, webcamStartEpochMs: null, zones: this.zones.map((z) => ({ ...z })),
      });
    });

    const seg: OpenSegment = { handle: null, webcam: false, startedAt: this.deps.now(), closing: false };
    this.segment = seg;
    if (args) {
      const handle = this.deps.startCapture(args);
      seg.handle = handle;
      handle.onExit((code) => this.onCaptureExit(seg, code));
    }
    let webcamStart: number | null = null;
    if (webcamFile) {
      try {
        webcamStart = await webcam.startSegment(index, join(dir, webcamFile));
        seg.webcam = true;
      } catch (e) {
        console.error('[recording] webcam indisponible :', e);
        await this.onWebcamLost();
      }
    }

    await store.update(s.id, (j) => {
      const entry = j.segments.find((x) => x.index === index);
      if (!entry) return;
      entry.captureSpawnEpochMs = seg.handle?.spawnEpochMs ?? null;
      entry.webcamStartEpochMs = webcamStart;
      if (!seg.webcam) entry.webcamFile = null;
    });

    this.deps.events.elapsed(s.finishedMs);
    this.ticker ??= setInterval(() => this.tick(), TICK_MS);
  }

  private async closeSegment(): Promise<void> {
    this.stopTicker();
    const seg = this.segment;
    if (!seg) return;
    seg.closing = true;
    this.segment = null;
    await Promise.all([
      seg.handle?.stop(),
      seg.webcam ? this.deps.webcam.stopSegment().catch((e: unknown) => console.error('[recording] arrêt webcam :', e)) : null,
    ]);
    if (this.session) this.session.finishedMs += this.deps.now() - seg.startedAt;
  }

  private onCaptureExit(seg: OpenSegment, code: number | null): void {
    if (code === 0 || seg.closing || this.segment !== seg || this.current !== 'recording') return;
    this.deps.events.error(MSG_CAPTURE_LOST);
    void this.stop();
  }

  private tick(): void {
    const s = this.session;
    if (!s) return;
    const running = this.segment ? this.deps.now() - this.segment.startedAt : 0;
    this.deps.events.elapsed(s.finishedMs + running);
  }

  private stopTicker(): void {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
  }

  private async doStop(): Promise<void> {
    const s = this.session;
    if (!s || (this.current !== 'recording' && this.current !== 'paused' && this.current !== 'blurEditing')) return;
    const wasRecording = this.current === 'recording';
    this.setState('assembling');
    if (wasRecording) await this.closeSegment();
    this.stopTicker();
    this.session = null;
    try {
      await this.deps.store.update(s.id, (j) => { j.status = 'stopped'; });
      const result = await this.deps.assemble(s.id, (r) => this.deps.events.progress(r));
      // Les MP4 sont écrits : un échec de nettoyage ne doit pas masquer le succès.
      await this.deps.store.remove(s.id).catch((e: unknown) => console.error('[recording] suppression session :', e));
      this.deps.events.done(result);
    } catch (e) {
      console.error('[recording] assemblage échoué :', e);
      this.deps.events.error(`La vidéo n'a pas pu être assemblée : ${errMsg(e)}. Les fichiers bruts sont conservés.`);
    } finally {
      this.setState('idle');
    }
  }
}
