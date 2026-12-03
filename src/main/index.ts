import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { app, globalShortcut, Notification, screen, session } from 'electron';
import { fileName, SHORTCUT_NAMES } from '../shared/home-model';
import { IPC } from '../shared/ipc';
import { actionFor, decideBarPlacement, uiForState, type ControlInput } from '../shared/recording-ui';
import type { DisplayInfo, Rect, RecState, Shortcuts } from '../shared/types';
import { assembleJournal } from './assembly/session';
import { startCapture, type CaptureHandle } from './capture/process';
import { RecordingController, type RecordingConfig } from './recording/controller';
import { bubbleConstraintFor, captureRectFor, parseStartRequest } from './recording/start-request';
import { SessionStore } from './session/store';
import { nextOutputBase, validateOutputDir } from './settings';
import { createSettingsService, type SettingsService } from './settings-service';
import { applyShortcuts, refusedShortcuts } from './shortcuts';
import { detectEncoder } from './system/encoder';
import { run } from './system/exec';
import { listMics, systemAudioSource } from './system/pactl';
import { activateWindow, getWindowRect } from './system/x11';
import { createRecordingTray } from './tray';
import { createBubbleWindow } from './windows/bubble';
import { createControlBar } from './windows/controlbar';
import { createHomeWindow, toDisplayInfos } from './windows/home';
import { createOverlayWindow } from './windows/overlay';

// Développement/tests (jamais dans l'appli empaquetée) : caméra et micro factices de Chromium, sans invite.
if (!app.isPackaged && process.env['MYLOOM_FAKE_MEDIA'] === '1') {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream', 'fps=30');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
}

const X_DISPLAY = process.env['DISPLAY'] || ':0';
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const exists = (p: string): Promise<boolean> => access(p).then(() => true, () => false);

/** Base de nom libre : ni `<base>.mp4` ni `<base>_webcam.mp4` ne doivent déjà exister. */
const freeOutputBase = (dir: string): Promise<string> => nextOutputBase(dir, new Date(),
  async (mp4) => (await exists(mp4)) || exists(mp4.replace(/\.mp4$/, '_webcam.mp4')));

/**
 * ffmpeg de capture lancé via `setpriv --pdeathsig INT` quand c'est possible : si l'appli meurt (crash,
 * kill -9), ffmpeg reçoit SIGINT, finalise son fichier et s'arrête au lieu de continuer à filmer l'écran.
 */
async function captureLauncher(): Promise<(args: string[]) => CaptureHandle> {
  const ok = await run('setpriv', ['--pdeathsig', 'INT', 'true']).then(() => true, () => false);
  if (!ok) console.warn('[capture] setpriv --pdeathsig indisponible : ffmpeg survivrait à un crash de l\'appli');
  return ok ? (args) => startCapture(['--pdeathsig', 'INT', 'ffmpeg', ...args], 'setpriv') : (args) => startCapture(args);
}

function liveDisplays(): DisplayInfo[] {
  const all = screen.getAllDisplays();
  for (const d of all) {
    if (d.scaleFactor !== 1) console.warn(`[écrans] facteur d'échelle ${d.scaleFactor} sur « ${d.label} » : seul 1 est pris en charge`);
  }
  return toDisplayInfos(all);
}

function notify(title: string, body: string): void {
  if (Notification.isSupported()) new Notification({ title, body }).show();
}

/** Source PulseAudio du micro choisi, vérifiée dans la liste courante. */
async function micSourceFor(name: string): Promise<string> {
  const mics = await listMics().catch(() => { throw new Error('Impossible de lister les micros (pactl).'); });
  if (!mics.some((m) => m.name === name)) throw new Error('Le micro choisi n\'est plus disponible.');
  return name;
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'media');
  });
  const settingsService = createSettingsService(join(app.getPath('userData'), 'settings.json'), app.getPath('desktop'));
  const [encoder, settings, launchCapture] = await Promise.all([detectEncoder(), settingsService.get(), captureLauncher()]);
  console.info(`[démarrage] encodeur de capture : ${encoder}`);
  const store = new SessionStore(join(app.getPath('userData'), 'sessions'));

  const bubble = createBubbleWindow(settings.last.bubble, (g) => {
    // Seul écrivain de last.bubble, sur la même file que les enregistrements de l'accueil.
    settingsService.update((cur) => ({ ...cur, last: { ...cur.last, bubble: g } }))
      .catch((e: unknown) => console.error('[bulle] enregistrement de la position :', e));
  });
  const overlay = createOverlayWindow(liveDisplays());
  const bar = createControlBar();

  // --- État de l'enregistrement en cours -----------------------------------
  let activeSessionId: string | null = null;      // session écrite par le contrôleur, jusqu'au retour à idle
  let finalizing: string | null = null;           // session interrompue en cours de finalisation
  let starting = false;
  let blurEditing = false;
  let capture: { rect: Rect | null; bar: { x: number; y: number } | 'discreet' | null } = { rect: null, bar: null };
  let barShown = false;
  let elapsedMs = 0;

  const showHome = (): void => {
    if (!home.window.isDestroyed() && !home.window.isVisible()) home.window.show();
  };

  const onState = (s: RecState): void => {
    home.events.state(s);
    const ui = uiForState(s);
    // Arrêt pendant l'édition Blur : l'overlay rend la main (editBlur se résout).
    if (s === 'assembling' && blurEditing) overlay.hide();
    if (ui.controls && !barShown && capture.bar) {
      bar.showAt(capture.bar, capture.rect);
      barShown = true;
    } else if (!ui.controls && barShown) {
      bar.hide();
      barShown = false;
    }
    bar.setState(s, elapsedMs);
    tray.setState(s, elapsedMs);
    if (ui.homeVisible) showHome();
    else if (!home.window.isDestroyed()) home.window.hide();
    if (s === 'idle') {
      activeSessionId = null;
      elapsedMs = 0;
      bubble.setConstraint(null);
    }
  };

  const onError = (message: string): void => {
    home.events.error(message);
    if (home.window.isDestroyed() || !home.window.isVisible()) notify('my-loom', message);
  };

  const onDone = (r: { mainPath: string; webcamPath: string | null }): void => {
    home.events.done(r);
    showHome();
    notify('Vidéo prête', fileName(r.mainPath));
  };

  /** Lit le journal (sérialisé avec les écritures) et assemble la session. */
  const assembleSession = async (id: string, onProgress: (r: number) => void) => {
    const journal = await store.update(id, (j) => { if (j.status === 'recording') j.status = 'stopped'; });
    return assembleJournal(journal, store.dir(id), onProgress);
  };

  const controller = new RecordingController({
    store: {
      create: async (init) => {
        const j = await store.create(init);
        activeSessionId = j.id;
        return j;
      },
      update: (id, mutate) => store.update(id, mutate),
      dir: (id) => store.dir(id),
      remove: (id) => store.remove(id),
    },
    encoder,
    display: X_DISPLAY,
    validateOutputDir,
    nextOutputBase: freeOutputBase,
    startCapture: launchCapture,
    webcam: bubble.webcam,
    countdown: () => overlay.countdown(capture.rect),
    assemble: assembleSession,
    now: () => Date.now(),
    events: {
      state: onState,
      elapsed: (ms) => {
        elapsedMs = ms;
        bar.setState(controller.state, ms);
        tray.setState(controller.state, ms);
      },
      error: onError,
      done: onDone,
      progress: (r) => home.events.progress(r),
    },
  });

  // --- Blur pendant l'enregistrement (pause automatique) ------------------
  async function blurDuringRecording(): Promise<void> {
    if (blurEditing) return;
    blurEditing = true;
    try {
      await controller.beginBlurEdit();
      if (controller.state !== 'blurEditing') return;
      const result = await overlay.editBlur(controller.zones);
      controller.endBlurEdit(result);        // sans effet si l'enregistrement a été arrêté entre-temps
      overlay.showFrames(controller.zones);
    } finally {
      blurEditing = false;
    }
  }

  /** Commande venue d'un raccourci, de la barre ou du tray. */
  function control(input: ControlInput): void {
    if (finalizing) return;
    switch (actionFor(input, controller.state)) {
      case 'start':
        // Même effet que le bouton Démarrer (l'accueil connaît la fenêtre ou la zone choisie).
        if (!starting && !home.window.isDestroyed()) home.window.webContents.send(IPC.homeStartShortcut);
        break;
      case 'stop': void controller.stop(); break;
      case 'pause': void controller.pause(); break;
      case 'resume': void controller.resume(); break;
      case 'blur': void blurDuringRecording(); break;
      case null: break;
    }
  }

  const tray = createRecordingTray({
    pauseResume: () => control('pauseResume'),
    blur: () => control('blur'),
    stop: () => control('stop'),
  });
  bar.onAction((b) => control(b));
  bubble.onCameraLost(() => {
    bubble.hide(); // pas de bulle figée à l'écran (ni dans la vidéo)
    void controller.onWebcamLost();
  });

  // --- Démarrage d'un enregistrement ---------------------------------------
  async function prepare(raw: unknown): Promise<{ cfg: RecordingConfig; cameraId: string | null; backgroundBlur: boolean }> {
    const displays = liveDisplays();
    const req = parseStartRequest(raw, displays);
    const current = await settingsService.get();
    const micSource = req.micName ? await micSourceFor(req.micName) : null;
    const systemSource = req.systemAudio ? await systemAudioSource() : null;
    if (req.systemAudio && !systemSource) throw new Error('Le son de l\'ordinateur est indisponible (pactl).');
    let windowRect: Rect | null = null;
    if (req.mode === 'window') {
      windowRect = await getWindowRect(req.windowXid!).catch(() => { throw new Error('La fenêtre choisie n\'existe plus.'); });
    }
    const rect = captureRectFor(req, displays, windowRect);
    if (req.mode === 'window') {
      await activateWindow(req.windowXid!).catch((e: unknown) => console.warn('[fenêtre] mise au premier plan impossible :', e));
    }
    capture = { rect, bar: decideBarPlacement(displays, rect, current.singleScreenBar) };
    bubble.setConstraint(bubbleConstraintFor(req.mode, rect));
    return {
      cfg: { mode: req.mode, captureRect: rect, micSource, systemSource, withWebcam: req.cameraId !== null, outputDir: current.outputDir },
      cameraId: req.cameraId,
      backgroundBlur: req.backgroundBlur,
    };
  }

  async function startRecording(raw: unknown): Promise<void> {
    if (starting || finalizing || controller.state !== 'idle') {
      home.events.error('Un enregistrement ou une finalisation est déjà en cours.');
      return;
    }
    starting = true;
    try {
      let prepared: Awaited<ReturnType<typeof prepare>>;
      try {
        prepared = await prepare(raw);
      } catch (e) {
        bubble.setConstraint(null);
        home.events.error(errMsg(e));
        return;
      }
      bubble.setCamera(prepared.cameraId);
      bubble.setBackgroundBlur(prepared.backgroundBlur);
      bubble.show();
      home.window.hide();
      overlay.showFrames(controller.zones);
      await controller.start(prepared.cfg);
      // Refus avant le compte à rebours (dossier de sortie) : aucun changement d'état n'a été émis.
      if (controller.state === 'idle') {
        bubble.setConstraint(null);
        showHome();
      }
    } finally {
      starting = false;
    }
  }

  // --- Reprise d'une session interrompue -----------------------------------
  async function finalizeSession(id: string): Promise<void> {
    if (starting || finalizing || controller.state !== 'idle') {
      home.events.error('Un enregistrement ou une finalisation est déjà en cours.');
      return;
    }
    finalizing = id;
    home.events.state('assembling');
    try {
      const r = await assembleSession(id, (p) => home.events.progress(p));
      await store.remove(id).catch((e: unknown) => console.error('[reprise] suppression session :', e));
      onDone(r);
    } catch (e) {
      console.error('[reprise] assemblage échoué :', e);
      onError(`La vidéo n'a pas pu être assemblée : ${errMsg(e)}. Les fichiers bruts sont conservés.`);
    } finally {
      finalizing = null;
      home.events.state('idle');
    }
  }

  // --- Raccourcis globaux ----------------------------------------------------
  const shortcutHandlers = {
    startStop: () => control('startStop'),
    pauseResume: () => control('pauseResume'),
    blur: () => control('blur'),
  };
  let appliedShortcuts = '';
  const refusedMessage = (keys: Array<keyof Shortcuts>): string =>
    `Raccourci indisponible (déjà utilisé par une autre application) : ${keys.map((k) => SHORTCUT_NAMES[k]).join(', ')}.`;
  const reapplyShortcuts = (s: Shortcuts): Array<keyof Shortcuts> => {
    const key = JSON.stringify(s);
    if (key === appliedShortcuts) return [];
    appliedShortcuts = key;
    const refused = applyShortcuts(s, shortcutHandlers);
    if (refused.length > 0) console.warn('[raccourcis] refusés :', refused);
    return refused;
  };
  const refusedAtStart = reapplyShortcuts(settings.shortcuts);

  /** Les réglages enregistrés depuis l'accueil ré-appliquent les raccourcis. */
  const homeSettings: SettingsService = {
    ...settingsService,
    async transact(fn) {
      const result = await settingsService.transact(fn);
      const refused = reapplyShortcuts((await settingsService.get()).shortcuts);
      if (refused.length > 0) home.events.error(refusedMessage(refused));
      return result;
    },
  };

  const home = createHomeWindow({
    settings: homeSettings, bubble, overlay, store,
    zones: { get: () => controller.zones, set: (z) => { controller.zones = z.map((r) => ({ ...r })); } },
    checkShortcuts: refusedShortcuts,
    isActiveSession: (id) => id === activeSessionId || id === finalizing,
    startRecording: (cfg) => startRecording(cfg),
    finalizeSession,
  });
  home.window.on('closed', () => app.quit());
  if (refusedAtStart.length > 0) {
    home.window.webContents.once('did-finish-load', () => home.events.error(refusedMessage(refusedAtStart)));
  }

  const unfinished = await store.listUnfinished();
  if (unfinished.length > 0) console.info(`[démarrage] ${unfinished.length} enregistrement(s) interrompu(s) à reprendre`);
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
