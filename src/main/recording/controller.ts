import { join } from 'node:path';
import { t } from '../../shared/i18n';
import { buildCaptureArgs } from '../capture/args';
import type { CaptureHandle } from '../capture/process';
import type { SessionStore } from '../session/store';
import type { CaptureEncoder, CaptureMode, Rect, RecState } from '../../shared/types';

export interface RecordingConfig { mode: CaptureMode; captureRect: Rect | null; micSource: string | null; micGainDb: number; systemSource: string | null; withWebcam: boolean; outputDir: string }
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

const MSG_CAPTURE_LOST = (): string => t('error.captureLost');
const MSG_WEBCAM_LOST = (): string => t('error.webcamLost');
const MSG_NOTHING_LEFT = (): string => t('error.nothingLeft');
const TICK_MS = 1000;

interface Session { id: string; cfg: RecordingConfig; nextIndex: number; finishedMs: number; webcamLost: boolean; canCapture: boolean }
interface OpenSegment { handle: CaptureHandle | null; webcam: boolean; startedAt: number; closing: boolean }

/** Le segment n'enregistrerait rien (ni écran/audio, ni webcam). */
class NothingToRecord extends Error {}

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
  /** Démarrage en cours (jusqu'à ce que la session existe) ; stop() l'annule. */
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
      await this.openSegmentOrAbort();
    });
  }

  stop(): Promise<void> {
    // Hors file : un stop pendant le compte à rebours doit débloquer le start en attente.
    if (this.pendingStart) this.pendingStart.cancel();
    return this.enqueue(() => this.doStop());
  }

  /** Abandonne l'enregistrement : rien n'est assemblé, la session (segments compris) est supprimée. */
  cancel(): Promise<void> {
    // Comme stop() : pendant le compte à rebours, débloque le start en attente (rien n'est encore écrit).
    if (this.pendingStart) this.pendingStart.cancel();
    return this.enqueue(() => this.doCancel());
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
    const outcome = this.markWebcamLost();
    if (outcome === 'continue') {
      this.deps.events.error(MSG_WEBCAM_LOST());
    } else if (outcome === 'nothing') {
      this.deps.events.error(MSG_NOTHING_LEFT());
      await this.stop();
    }
  }

  /** Marque la webcam perdue ; indique si quelque chose reste à enregistrer. */
  private markWebcamLost(): 'ignored' | 'continue' | 'nothing' {
    const s = this.session;
    if (!s || !s.cfg.withWebcam || s.webcamLost) return 'ignored';
    s.webcamLost = true;
    return s.canCapture ? 'continue' : 'nothing';
  }

  private enqueue(action: () => Promise<void>): Promise<void> {
    const run = this.queue.then(action).catch((e: unknown) => {
      console.error('[recording] action échouée :', e);
      this.deps.events.error(t('error.recording', { detail: errMsg(e) }));
    });
    this.queue = run;
    return run;
  }

  private setState(s: RecState): void {
    if (s === this.current) return;
    this.current = s;
    this.deps.events.state(s);
  }

  private captureArgs(cfg: RecordingConfig, outPath: string): string[] | null {
    return buildCaptureArgs({
      display: this.deps.display, rect: cfg.captureRect, micSource: cfg.micSource, micGainDb: cfg.micGainDb,
      systemSource: cfg.systemSource, encoder: this.deps.encoder, outPath,
    });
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
      const outputBase = await this.deps.nextOutputBase(cfg.outputDir);
      if (pending.cancelled) {
        this.setState('idle');
        return;
      }
      const journal = await this.deps.store.create({
        mode: cfg.mode, captureRect: cfg.captureRect, encoder: this.deps.encoder,
        audio: { mic: cfg.micSource, system: cfg.systemSource }, hasWebcam: cfg.withWebcam, outputBase,
      });
      if (pending.cancelled) {
        // Annulé avant la première image : rien à garder.
        await this.deps.store.remove(journal.id).catch((e: unknown) => console.error('[recording] suppression session :', e));
        this.setState('idle');
        return;
      }
      this.pendingStart = null;
      const canCapture = this.captureArgs(cfg, '') !== null;
      this.session = { id: journal.id, cfg, nextIndex: 0, finishedMs: 0, webcamLost: false, canCapture };
      this.setState('recording');
      await this.openSegmentOrAbort();
    } catch (e) {
      this.setState('idle');
      throw e;
    } finally {
      if (this.pendingStart === pending) this.pendingStart = null;
    }
  }

  /** Ouvre un segment ; en cas d'échec, signale l'erreur puis arrête et assemble ce qui existe. */
  private async openSegmentOrAbort(): Promise<void> {
    try {
      await this.openSegment();
    } catch (e) {
      console.error('[recording] ouverture du segment échouée :', e);
      this.deps.events.error(e instanceof NothingToRecord ? MSG_NOTHING_LEFT() : t('error.recording', { detail: errMsg(e) }));
      await this.doStop();
    }
  }

  private async openSegment(): Promise<void> {
    const s = this.session!;
    const { store, webcam } = this.deps;
    // Copie synchrone, avant tout await : les zones de ce segment sont figées ici.
    const zones = this.zones.map((z) => ({ ...z }));
    const index = s.nextIndex++;
    const dir = store.dir(s.id);
    const captureFile = `capture_${index}.mkv`;
    const args = this.captureArgs(s.cfg, join(dir, captureFile));
    const webcamFile = s.cfg.withWebcam && !s.webcamLost ? `webcam_${index}.webm` : null;
    if (!args && !webcamFile) throw new NothingToRecord();

    await store.update(s.id, (j) => {
      j.segments.push({
        index, captureFile: args ? captureFile : null, captureSpawnEpochMs: null,
        webcamFile, webcamStartEpochMs: null, zones,
      });
    });

    const seg: OpenSegment = { handle: null, webcam: false, startedAt: this.deps.now(), closing: false };
    this.segment = seg;
    if (args) {
      const handle = this.deps.startCapture(args);
      seg.handle = handle;
      handle.onExit((code) => this.onCaptureExit(seg, code));
    }
    this.deps.events.elapsed(s.finishedMs);
    this.ticker ??= setInterval(() => this.tick(), TICK_MS);

    let webcamStart: number | null = null;
    if (webcamFile) {
      try {
        webcamStart = await webcam.startSegment(index, join(dir, webcamFile));
        seg.webcam = true;
      } catch (e) {
        console.error('[recording] webcam indisponible :', e);
        if (this.markWebcamLost() === 'continue') this.deps.events.error(MSG_WEBCAM_LOST());
      }
    }

    await store.update(s.id, (j) => {
      const entry = j.segments.find((x) => x.index === index);
      if (!entry) return;
      entry.captureSpawnEpochMs = seg.handle?.spawnEpochMs ?? null;
      entry.webcamStartEpochMs = webcamStart;
      if (!seg.webcam) entry.webcamFile = null;
    });
    if (!seg.handle && !seg.webcam) throw new NothingToRecord();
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
    this.deps.events.error(MSG_CAPTURE_LOST());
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

  private async doCancel(): Promise<void> {
    const s = this.session;
    if (!s || (this.current !== 'recording' && this.current !== 'paused' && this.current !== 'blurEditing')) return;
    try {
      if (this.current === 'recording') await this.closeSegment();
    } finally {
      this.stopTicker();
      this.session = null;
      await this.deps.store.remove(s.id).catch((e: unknown) => console.error('[recording] suppression session annulée :', e));
      this.setState('idle');
    }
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
      this.deps.events.error(t('error.assembly', { detail: errMsg(e) }));
    } finally {
      this.setState('idle');
    }
  }
}
