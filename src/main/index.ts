import { rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { migrateLegacyUserData } from './migrate';
import { access, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, net, Notification, protocol, screen, session, shell, type MenuItemConstructorOptions } from 'electron';
import { RECORDING_CLIP, type ClipRange } from '../shared/edit-model';
import { fileName, refusedShortcutsMessage, sortByName, type AddClipsResult, type EditExportOptions, type EditOpenInfo, type WaveformData } from '../shared/home-model';
import { getLocale, setLocale, t, type Locale } from '../shared/i18n';
import { IPC, type AppInfo } from '../shared/ipc';
import { actionFor, decideBarPlacement, uiForState, type BubbleView, type ControlInput } from '../shared/recording-ui';
import type { DisplayInfo, Rect, RecState, Shortcuts } from '../shared/types';
import { CHANGELOG_URL, changelogNotes, type AboutInfo, type UpdateAction } from '../shared/update';
import CHANGELOG from '../../CHANGELOG.md?raw';
import { assembleJournal, outputPaths } from './assembly/session';
import { runAssembly } from './assembly/run';
import { startCapture, type CaptureHandle } from './capture/process';
import { editedPaths, exportEdit } from './edit/export';
import { serveVideo } from './edit/media';
import { extractWaveform } from './edit/waveform';
import { RecordingController, type RecordingConfig } from './recording/controller';
import { alreadyBusy, bubbleConstraintFor, captureRectFor, parseStartRequest, startRefusal } from './recording/start-request';
import { SessionStore } from './session/store';
import { nextOutputBase, outputBaseName, validateOutputDir } from './settings';
import { createSettingsService, type SettingsService } from './settings-service';
import { applyShortcuts, clearShortcuts, createShortcutKeeper, refusedShortcuts } from './shortcuts';
import { detectEncoder } from './system/encoder';
import { probeMedia } from './system/ffprobe';
import { canUseParentDeathSignal, parentDeathLaunch } from './system/pdeathsig';
import { listMics, systemAudioSource } from './system/pactl';
import { installAppImage, runningAppImage } from './update/appimage';
import { createUpdateNotifier, createUpdater, TIMER_MS } from './update/updater';
import { activateWindow, getWindowRect } from './system/x11';
import { createRecordingTray } from './tray';
import { createBubbleWindow } from './windows/bubble';
import { createControlBar } from './windows/controlbar';
import { createHomeWindow, toDisplayInfos } from './windows/home';
import { createOverlayWindow } from './windows/overlay';

// Preview of the video just recorded in the editor (served by protocol.handle below, never any other file).
const MEDIA_SCHEME = 'loonyrec-media';
protocol.registerSchemesAsPrivileged([
  { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

/** `finalizing` value while an edited video is being exported (not a session id). */
const EDIT_JOB = 'edit-export';

// Développement/tests (jamais dans l'appli empaquetée) : caméra et micro factices de Chromium, sans invite.
if (!app.isPackaged && process.env['MYLOOM_FAKE_MEDIA'] === '1') {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream', 'fps=30');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
}

// Une seule instance : relancer LoonyRec alors qu'il est rangé dans la zone de notification rouvre sa fenêtre.
const firstInstance = app.requestSingleInstanceLock();
if (!firstInstance) app.quit();

const X_DISPLAY = process.env['DISPLAY'] || ':0';
const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const exists = (p: string): Promise<boolean> => access(p).then(() => true, () => false);

/** Base de nom libre : ni `<base>.mp4` ni `<base>_webcam.mp4` ne doivent déjà exister. */
const freeOutputBase = (dir: string): Promise<string> => nextOutputBase(dir, new Date(),
  async (mp4) => (await exists(mp4)) || exists(mp4.replace(/\.mp4$/, '_webcam.mp4')));

/**
 * Les ffmpeg sont liés à la vie de l'appli (voir system/pdeathsig) : si elle meurt (crash, kill -9),
 * la capture reçoit un seul SIGINT (elle finalise son fichier et cesse de filmer l'écran) et
 * l'assemblage SIGKILL (son `.part.mp4` est abandonné, jamais pris pour une vidéo finale).
 */
async function ffmpegLaunchers(): Promise<{
  capture(args: string[]): CaptureHandle;
  assembly(signal: AbortSignal): { bin: string; prefix: string[]; signal: AbortSignal };
}> {
  if (!(await canUseParentDeathSignal())) {
    console.warn('[ffmpeg] setpriv --pdeathsig indisponible : ffmpeg survivrait à un crash de l\'appli');
    return { capture: (args) => startCapture(args), assembly: (signal) => ({ bin: 'ffmpeg', prefix: [], signal }) };
  }
  const assemblyPrefix = parentDeathLaunch([], 'KILL').args;
  return {
    capture: (args) => {
      const l = parentDeathLaunch(args, 'INT');
      return startCapture(l.args, l.bin, { processGroup: true }); // SIGINT/SIGKILL de secours atteignent ffmpeg
    },
    assembly: (signal) => ({ bin: 'setpriv', prefix: assemblyPrefix, signal }),
  };
}

/** Assemblage en cours (au plus un) : interrompu à la fermeture de l'appli, ses `.part.mp4` supprimés. */
let runningAssembly: { abort: AbortController; parts: string[] } | null = null;
let quitting = false;

function liveDisplays(): DisplayInfo[] {
  const all = screen.getAllDisplays();
  for (const d of all) {
    if (d.scaleFactor !== 1) console.warn(`[écrans] facteur d'échelle ${d.scaleFactor} sur « ${d.label} » : seul 1 est pris en charge`);
  }
  return toDisplayInfos(all);
}

/** Icône de l'appli (fenêtre d'accueil, « À propos »). */
const APP_ICON = join(app.getAppPath(), 'resources', 'icon.png');

/** Barre de menus : File (À propos, Quitter) ; en développement, View (recharger, outils de développement). */
function buildAppMenu(showAbout: () => void): void {
  const template: MenuItemConstructorOptions[] = [{
    label: t('menu.file'),
    submenu: [
      { label: t('menu.about'), click: showAbout },
      { type: 'separator' },
      { role: 'quit', label: t('menu.quit'), accelerator: 'CommandOrControl+Q' },
    ],
  }];
  if (!app.isPackaged) template.push({ label: t('menu.view'), submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }] });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function notify(title: string, body: string, onClick?: () => void): void {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body });
  if (onClick) n.on('click', onClick);
  n.show();
}

/** Source PulseAudio du micro choisi, vérifiée dans la liste courante. */
async function micSourceFor(name: string): Promise<string> {
  const mics = await listMics().catch(() => { throw new Error(t('start.micList')); });
  if (!mics.some((m) => m.name === name)) throw new Error(t('start.micGone'));
  return name;
}

app.whenReady().then(async () => {
  if (!firstInstance) return;
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    // Camera/microphone for the bubble, and the editor's full-screen preview; everything else is refused.
    callback(permission === 'media' || permission === 'fullscreen');
  });
  try {
    const migrated = migrateLegacyUserData(app.getPath('appData'), app.getPath('userData'));
    if (migrated.length) console.info(`[démarrage] données reprises de my-loom : ${migrated.join(', ')}`);
  } catch (e) {
    console.error('[démarrage] reprise des données de my-loom impossible :', e);
  }
  const settingsService = createSettingsService(join(app.getPath('userData'), 'settings.json'), app.getPath('desktop'));
  const [encoder, settings, launchers] = await Promise.all([detectEncoder(), settingsService.get(), ffmpegLaunchers()]);
  setLocale(settings.language);
  nativeTheme.themeSource = settings.theme; // before any window: no flash of the other theme
  buildAppMenu(() => showAbout());
  // Langue et version lues par le preload de chaque fenêtre avant son premier affichage.
  ipcMain.on(IPC.appInfo, (e) => { e.returnValue = { locale: getLocale(), version: app.getVersion() } satisfies AppInfo; });
  console.info(`[démarrage] encodeur de capture : ${encoder}`);
  const store = new SessionStore(join(app.getPath('userData'), 'sessions'));
  // Sessions vides (arrêt juste après le compte à rebours) : rien à reprendre ; supprimées avant que
  // l'accueil ne liste les sessions interrompues.
  const discarded = await store.removeEmptySessions().catch((e: unknown) => { console.error('[démarrage] sessions vides :', e); return []; });
  if (discarded.length > 0) console.info(`[démarrage] ${discarded.length} session(s) vide(s) supprimée(s)`);

  // Bulle, overlay et barre ne se ferment qu'avec l'appli (Alt+F4 la rendrait inutilisable jusqu'au redémarrage).
  const isQuitting = (): boolean => quitting;
  const bubble = createBubbleWindow(settings.last.bubble, (g) => {
    // Seul écrivain de last.bubble, sur la même file que les enregistrements de l'accueil.
    settingsService.update((cur) => ({ ...cur, last: { ...cur.last, bubble: g } }))
      .catch((e: unknown) => console.error('[bulle] enregistrement de la position :', e));
  }, isQuitting, { shape: settings.last.bubbleShape, border: settings.last.bubbleBorder }, settings.last.blurQuality);
  const overlay = createOverlayWindow(liveDisplays(), isQuitting);
  const bar = createControlBar(isQuitting);

  // --- État de l'enregistrement en cours -----------------------------------
  let activeSessionId: string | null = null;      // session écrite par le contrôleur, jusqu'au retour à idle
  let finalizing: string | null = null;           // session interrompue en cours de finalisation
  let starting = false;
  let blurEditing = false;
  let capture: { rect: Rect | null; bar: { x: number; y: number } | 'discreet' | null } = { rect: null, bar: null };
  let barShown = false;
  let elapsedMs = 0;
  let lastState: RecState = 'idle';
  let bubbleView: BubbleView = 'none';            // bulle caméra de l'enregistrement en cours (masquable)
  let lastDone: { mainPath: string; webcamPath: string | null } | null = null; // the only recording the editor may open

  /** Bulle de l'enregistrement : visible au départ, masquable depuis la barre ou le tray. */
  const setBubbleView = (v: BubbleView): void => {
    bubbleView = v;
    bubble.setConcealed(v === 'hidden');
    bar.setBubble(v);
    tray.setBubble(v);
  };

  const showHome = (): void => {
    if (!home.window.isDestroyed() && !home.window.isVisible()) home.window.show();
  };

  /** Fenêtre rappelée par l'utilisateur (icône de notification, appli relancée) ; jamais pendant un enregistrement. */
  const openHome = (): void => {
    if (starting || home.window.isDestroyed() || !uiForState(controller.state).homeVisible) return;
    showHome();
    if (home.window.isMinimized()) home.window.restore();
    home.window.focus();
  };

  const onState = (s: RecState): void => {
    const prev = lastState;
    lastState = s;
    home.events.state(s);
    // Forme Détouré : clics traversants pendant l'enregistrement, déplaçable en pause et à l'arrêt.
    bubble.setRecording(s === 'countdown' || s === 'recording');
    const ui = uiForState(s);
    // Fin d'enregistrement : arrêt (→ assemblage) ou annulation (enregistrement en cours → idle).
    const ended = s === 'assembling' || (s === 'idle' && uiForState(prev).controls);
    // Arrêt pendant l'édition Blur : l'overlay rend la main (editBlur se résout).
    if (ended && blurEditing) overlay.hide();
    // Les zones Blur (déjà figées dans le journal) sont effacées de l'écran
    // et ne sont pas reprises pour l'enregistrement suivant.
    if (ended) {
      controller.zones = [];
      overlay.showFrames([]);
    }
    // Fin d'enregistrement : la bulle masquée réapparaît (aperçu de l'accueil).
    if ((s === 'assembling' || s === 'idle') && bubbleView !== 'none') setBubbleView('none');
    // Arrêt pendant le compte à rebours : le 3-2-1 s'arrête et Échap est rendu (les cadres restent).
    if (prev === 'countdown' && s === 'idle') overlay.cancelActive();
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
      bubble.setFullHd(false);
      updateNotifier.idle();
    }
  };

  const onError = (message: string): void => {
    home.events.error(message);
    if (home.window.isDestroyed() || !home.window.isVisible()) notify('LoonyRec', message);
  };

  const onDone = (r: { mainPath: string; webcamPath: string | null }): void => {
    lastDone = r;
    addedClips.clear();
    recordingDuration = null;
    home.events.done(r);
    showHome();
    notify(t('done.title'), fileName(r.mainPath));
  };

  /** Lit le journal (sérialisé avec les écritures) et assemble la session (ffmpeg suivi, tué à la fermeture). */
  const assembleSession = async (id: string, onProgress: (r: number) => void) => {
    const journal = await store.update(id, (j) => { if (j.status === 'recording') j.status = 'stopped'; });
    const p = outputPaths(journal.outputBase);
    const job = { abort: new AbortController(), parts: [p.mainPart, p.webcamPart] };
    runningAssembly = job;
    try {
      return await assembleJournal(journal, store.dir(id), onProgress, {
        run: (args, totalSec, cb) => runAssembly(args, totalSec, cb, launchers.assembly(job.abort.signal)),
        aborted: () => job.abort.signal.aborted,
      });
    } finally {
      if (runningAssembly === job) runningAssembly = null;
    }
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
    startCapture: launchers.capture,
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
      case 'start': {
        // Même effet que le bouton Démarrer (l'accueil connaît la fenêtre ou la zone choisie).
        if (starting || home.window.isDestroyed()) break;
        const refusal = startRefusal({ starting, finalizing: false, state: controller.state, overlayInteractive: overlay.isInteractive() });
        if (refusal) {
          home.events.error(refusal);
          break;
        }
        showHome();
        home.window.webContents.send(IPC.homeStartShortcut);
        break;
      }
      case 'stop': void controller.stop(); break;
      case 'cancel': void controller.cancel(); break;
      case 'pause': void controller.pause(); break;
      case 'resume': void controller.resume(); break;
      case 'blur': void blurDuringRecording(); break;
      case 'toggleCamera':
        if (bubbleView !== 'none') setBubbleView(bubbleView === 'shown' ? 'hidden' : 'shown');
        break;
      case null: break;
    }
  }

  const tray = createRecordingTray({
    pauseResume: () => control('pauseResume'),
    blur: () => control('blur'),
    stop: () => control('stop'),
    camera: () => control('camera'),
    open: () => openHome(),
    quit: () => app.quit(),
  });
  bar.onAction((b) => control(b));
  bubble.onCameraLost(() => {
    bubble.hide(); // pas de bulle figée à l'écran (ni dans la vidéo)
    if (bubbleView !== 'none') setBubbleView('none');
    void controller.onWebcamLost();
  });

  // --- Démarrage d'un enregistrement ---------------------------------------
  async function prepare(raw: unknown): Promise<{ cfg: RecordingConfig; cameraId: string | null; backgroundBlur: boolean }> {
    const displays = liveDisplays();
    const req = parseStartRequest(raw, displays);
    const current = await settingsService.get();
    const micSource = req.micName ? await micSourceFor(req.micName) : null;
    const systemSource = req.systemAudio ? await systemAudioSource() : null;
    if (req.systemAudio && !systemSource) throw new Error(t('start.systemAudio'));
    let windowRect: Rect | null = null;
    if (req.mode === 'window') {
      windowRect = await getWindowRect(req.windowXid!).catch(() => { throw new Error(t('start.windowGoneShort')); });
    }
    const rect = captureRectFor(req, displays, windowRect);
    if (req.mode === 'window') {
      await activateWindow(req.windowXid!).catch((e: unknown) => console.warn('[fenêtre] mise au premier plan impossible :', e));
    }
    capture = { rect, bar: decideBarPlacement(displays, rect, current.singleScreenBar) };
    bubble.setConstraint(bubbleConstraintFor(req.mode, rect));
    return {
      cfg: {
        mode: req.mode, captureRect: rect, micSource, micGainDb: current.micGainDb, systemSource, outputDir: current.outputDir,
        // Vidéo webcam séparée : désactivable dans les réglages, sauf en mode Webcam seule (c'est alors la vidéo).
        withWebcam: req.cameraId !== null && (req.mode === 'webcam' || current.separateWebcamFile),
      },
      cameraId: req.cameraId,
      backgroundBlur: req.backgroundBlur,
    };
  }

  async function startRecording(raw: unknown): Promise<void> {
    const refusal = startRefusal({ starting, finalizing: finalizing !== null, state: controller.state, overlayInteractive: overlay.isInteractive() });
    if (refusal) {
      home.events.error(refusal);
      return;
    }
    starting = true;
    try {
      let prepared: Awaited<ReturnType<typeof prepare>>;
      try {
        prepared = await prepare(raw);
      } catch (e) {
        bubble.setConstraint(null);
        showHome(); // l'accueil a pu être fermé (masqué) pendant la préparation
        home.events.error(errMsg(e));
        return;
      }
      bubble.setFullHd(prepared.cfg.mode === 'webcam'); // la caméra est alors la vidéo elle-même
      bubble.setCamera(prepared.cameraId);
      bubble.setBackgroundBlur(prepared.backgroundBlur);
      setBubbleView(prepared.cameraId !== null ? 'shown' : 'none');
      bubble.show();
      home.window.hide();
      overlay.showFrames(controller.zones);
      await controller.start(prepared.cfg);
      // Refus avant le compte à rebours (dossier de sortie) : aucun changement d'état n'a été émis.
      if (controller.state === 'idle') {
        setBubbleView('none');
        bubble.setConstraint(null);
        bubble.setFullHd(false);
        showHome();
      }
    } finally {
      starting = false;
      updateNotifier.idle();
    }
  }

  // --- Reprise d'une session interrompue -----------------------------------
  async function finalizeSession(id: string): Promise<void> {
    if (starting || finalizing || controller.state !== 'idle') {
      home.events.error(alreadyBusy());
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
      showHome(); // fermé pendant la finalisation : l'accueil (seule fenêtre hors enregistrement) revient avec l'erreur
      onError(t('error.assembly', { detail: errMsg(e) }));
    } finally {
      finalizing = null;
      home.events.state('idle');
      showHome();
      updateNotifier.idle();
    }
  }

  // --- Editor: preview and export of the video just recorded ------------------
  /** Videos added in the editor (id → file), chosen in the file dialog or dropped by the user; forgotten with the next video. */
  const addedClips = new Map<string, { path: string; durationSec: number }>();
  let clipSeq = 0;
  /** Length of the recording open in the editor (known once editOpen probed it). */
  let recordingDuration: number | null = null;

  /** Standalone editor open (no recording): where its export goes and under which name by default. */
  let standalone: { outputDir: string; name: string } | null = null;

  /** File behind a clip id (the recording or an added video), null when unknown. */
  const clipPath = (id: string): string | null =>
    id === RECORDING_CLIP ? lastDone?.mainPath ?? null : addedClips.get(id)?.path ?? null;

  // `loonyrec-media://last/…` is the recording, `loonyrec-media://clip/<id>` an added video; nothing else is served.
  protocol.handle(MEDIA_SCHEME, (req) => {
    const url = new URL(req.url);
    const path = url.hostname === 'last' ? clipPath(RECORDING_CLIP)
      : url.hostname === 'clip' ? addedClips.get(decodeURIComponent(url.pathname.slice(1)))?.path ?? null
      : null;
    return path ? serveVideo(path, req.headers.get('range')) : new Response('not found', { status: 404 });
  });

  async function editOpen(alone: boolean): Promise<EditOpenInfo> {
    if (alone) {
      const { outputDir } = await settingsService.get();
      const free = await editedPaths(join(outputDir, 'x.mp4'), null, exists, `${outputBaseName(new Date())}_edited`);
      const name = fileName(free.main).replace(/\.mp4$/, '');
      addedClips.clear();
      standalone = { outputDir, name };
      return { mediaUrl: null, durationSec: 0, hasWebcam: false, suggestedName: name };
    }
    standalone = null;
    const src = lastDone;
    if (!src) throw new Error(t('error.noEditVideo'));
    const info = await probeMedia(src.mainPath).catch(() => { throw new Error(t('error.noEditVideo')); });
    if (lastDone === src) recordingDuration = info.durationSec;
    const suggested = await editedPaths(src.mainPath, src.webcamPath, exists);
    return {
      mediaUrl: `${MEDIA_SCHEME}://last/video.mp4?v=${Date.now()}`, durationSec: info.durationSec, hasWebcam: src.webcamPath !== null,
      suggestedName: fileName(suggested.main).replace(/\.mp4$/, ''),
    };
  }

  /** Adds videos to the timeline (asked for when `given` is null), sorted by name; a file without a picture or a length is reported. */
  async function editAddClips(given: string[] | null): Promise<AddClipsResult | null> {
    if (!standalone && !lastDone) throw new Error(t('error.noEditVideo'));
    let paths = given;
    if (!paths) {
      const r = await dialog.showOpenDialog(home.window, {
        title: t('editor.addClipTitle'),
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: t('editor.videoFiles'), extensions: ['mp4', 'mov', 'm4v', 'webm', 'mkv'] }],
      });
      if (r.canceled) return null;
      paths = r.filePaths;
    }
    const result: AddClipsResult = { clips: [], failed: [] };
    for (const path of sortByName(paths)) {
      const name = fileName(path);
      const info = await probeMedia(path).catch(() => null);
      if (!info || !info.hasVideo || !(info.durationSec > 0)) {
        result.failed.push(name);
        continue;
      }
      const id = `c${++clipSeq}`;
      addedClips.set(id, { path, durationSec: info.durationSec });
      result.clips.push({ id, name, durationSec: info.durationSec, hasAudio: info.hasAudio, mediaUrl: `${MEDIA_SCHEME}://clip/${id}` });
    }
    return result;
  }

  function editClipDurations(): Record<string, number> {
    const out: Record<string, number> = {};
    if (!standalone && lastDone && recordingDuration !== null) out[RECORDING_CLIP] = recordingDuration;
    for (const [id, c] of addedClips) out[id] = c.durationSec;
    return out;
  }

  /** Waveform of a clip, computed once per file (the editor may be reopened). */
  const waveforms = new Map<string, Promise<WaveformData | null>>();
  function editWaveform(clipId: string): Promise<WaveformData | null> {
    const path = clipPath(clipId);
    if (!path) return Promise.reject(new Error(t('error.noEditVideo')));
    let data = waveforms.get(path);
    if (!data) {
      const d = probeMedia(path).then((info) => (info.hasAudio
        ? extractWaveform(path, info.durationSec, launchers.assembly(new AbortController().signal))
        : null));
      waveforms.set(path, d);
      d.catch((e: unknown) => {
        console.warn('[edit] waveform failed:', e);
        if (waveforms.get(path) === d) waveforms.delete(path); // retried on the next open
      });
      data = d;
    }
    return data;
  }

  /** Writes the edited copy; behaves like finalizeSession (progress view, done event, error banner, killed on quit). */
  async function exportEdited(ranges: ClipRange[], chosen: EditExportOptions): Promise<void> {
    const alone = standalone;
    const src = alone ? { mainPath: join(alone.outputDir, `${alone.name}.mp4`), webcamPath: null, standalone: true } : lastDone;
    if (!src) throw new Error(t('error.noEditVideo'));
    if (starting || finalizing || controller.state !== 'idle') throw new Error(alreadyBusy());
    const options = alone ? { ...chosen, name: chosen.name ?? alone.name } : chosen;
    if (alone) {
      const problem = await validateOutputDir(alone.outputDir);
      if (problem) throw new Error(problem);
    }
    finalizing = EDIT_JOB;
    home.events.state('assembling');
    const job = { abort: new AbortController(), parts: [] as string[] };
    runningAssembly = job;
    try {
      const clips = Object.fromEntries([...addedClips].map(([id, c]) => [id, c.path]));
      const r = await exportEdit({ ...src, clips }, ranges, encoder, (p) => home.events.progress(p), {
        run: (args, totalSec, cb) => runAssembly(args, totalSec, cb, launchers.assembly(job.abort.signal)),
        aborted: () => job.abort.signal.aborted,
        onParts: (parts) => { job.parts.push(...parts); },
      }, options);
      onDone(r);
    } catch (e) {
      console.error('[edit] export failed:', e);
      showHome();
      onError(t('error.edit', { detail: errMsg(e) }));
    } finally {
      if (runningAssembly === job) runningAssembly = null;
      finalizing = null;
      home.events.state('idle');
      showHome();
      updateNotifier.idle();
    }
  }

  // --- Raccourcis globaux ----------------------------------------------------
  const shortcutHandlers = {
    startStop: () => control('startStop'),
    pauseResume: () => control('pauseResume'),
    blur: () => control('blur'),
    camera: () => control('camera'),
  };
  const shortcuts = createShortcutKeeper((s: Shortcuts) => {
    const refused = applyShortcuts(s, shortcutHandlers);
    if (refused.length > 0) console.warn('[raccourcis] refusés :', refused);
    return refused;
  }, clearShortcuts);
  shortcuts.sync(settings.shortcuts);

  /** Chaque enregistrement des réglages ré-applique (ou retente) les raccourcis ; un refus est affiché. */
  const homeSettings: SettingsService = {
    ...settingsService,
    async transact(fn) {
      const result = await settingsService.transact(fn);
      const saved = await settingsService.get();
      if (saved.language !== getLocale()) applyLocale(saved.language);
      if (saved.theme !== nativeTheme.themeSource) nativeTheme.themeSource = saved.theme;
      const refused = shortcuts.sync(saved.shortcuts);
      if (refused.length > 0) home.events.error(refusedShortcutsMessage(refused));
      return result;
    },
  };

  /** Langue changée dans les réglages : menus, icône de notification et toutes les fenêtres suivent. */
  function applyLocale(locale: Locale): void {
    setLocale(locale);
    buildAppMenu(() => showAbout());
    tray.refreshLabels();
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send(IPC.localeChanged, locale);
    }
  }

  // --- About and updates -------------------------------------------------------
  const busy = (): boolean => starting || finalizing !== null || controller.state !== 'idle';
  const showAbout = (): void => { openHome(); home.events.showAbout(); };

  const appImage = app.isPackaged ? runningAppImage(process.env, process.execPath) : null;
  const fetchUrl = (url: string, init: RequestInit): Promise<Response> => net.fetch(url, init);
  const updater = createUpdater({
    current: app.getVersion(),
    fetch: fetchUrl,
    settings: {
      get: () => settingsService.get(),
      checked: (at) => settingsService.update((cur) => ({ ...cur, lastUpdateCheck: at })),
    },
    install: appImage ? (r, signal, onProgress) => installAppImage(r, appImage, fetchUrl, signal, onProgress) : null,
    now: () => Date.now(),
    onChange: (v) => home.events.update(v),
    onFound: (version) => {
      updateNotifier.found(version).catch((e: unknown) => console.warn('[update] notification:', e));
    },
  });
  const updateNotifier = createUpdateNotifier({
    notified: async () => (await settingsService.get()).notifiedVersion,
    isBusy: busy,
    isPending: (version) => updater.view().release?.version === version && updater.view().state !== 'ready',
    show: (version) => {
      notify(t('update.available', { version }), t('update.openAbout'), showAbout);
      settingsService.update((cur) => ({ ...cur, notifiedVersion: version }))
        .catch((e: unknown) => console.warn('[update] version not saved:', e));
    },
  });

  /** Starts the installed AppImage, then quits; this copy first gives back what the new one will want. */
  async function restart(): Promise<void> {
    if (!appImage || updater.view().state !== 'ready') return;
    if (busy()) throw new Error(alreadyBusy());
    app.releaseSingleInstanceLock();
    shortcuts.suspend();
    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(appImage, process.argv.slice(1), { detached: true, stdio: 'ignore' });
        child.once('error', reject);
        child.once('spawn', () => { child.unref(); resolve(); });
      });
    } catch (e) {
      console.error('[update] restart failed:', e);
      app.requestSingleInstanceLock();
      shortcuts.resume();
      throw new Error(t('update.restartFailed'));
    }
    app.quit();
  }

  async function updateAction(action: UpdateAction): Promise<void> {
    switch (action) {
      case 'check': void updater.check(); break;
      case 'install': void updater.install(); break;
      case 'cancel': updater.cancel(); break;
      case 'restart': await restart(); break;
      case 'page': await shell.openExternal(CHANGELOG_URL); break;
    }
  }

  const iconDataUrl = nativeImage.createFromPath(APP_ICON).resize({ width: 112 }).toDataURL();
  const about = async (): Promise<AboutInfo> => ({
    version: app.getVersion(),
    electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,
    iconDataUrl,
    installed: changelogNotes(CHANGELOG, app.getVersion()),
    checkUpdates: (await settingsService.get()).checkUpdates,
    update: updater.view(),
  });

  const home = createHomeWindow({
    about,
    updateAction,
    icon: APP_ICON,
    settings: homeSettings, bubble, overlay, store,
    zones: { get: () => controller.zones, set: (z) => { controller.zones = z.map((r) => ({ ...r })); } },
    checkShortcuts: refusedShortcuts,
    isActiveSession: (id) => id === activeSessionId || id === finalizing,
    startRecording: (cfg) => startRecording(cfg),
    finalizeSession,
    busy,
    editOpen,
    editExport: exportEdited,
    editWaveform,
    editAddClips,
    editClipDurations,
    captureShortcuts: (on) => {
      if (on) shortcuts.suspend();
      else shortcuts.resume(); // un refus éventuel est signalé à l'enregistrement des réglages
    },
  });
  // Fermer l'accueil le range dans la zone de notification (l'appli continue, « Quitter » la ferme) ; après un
  // assemblage il réapparaît tout seul. Hors enregistrement, la bulle, la caméra et les cadres Blur s'effacent aussi.
  let trayNoticeShown = false;
  home.window.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    home.window.hide();
    if (starting || !uiForState(controller.state).homeVisible) return; // la caméra et les zones servent à l'enregistrement
    bubble.setParked(true);
    overlay.showFrames([]);
    if (controller.state === 'assembling' || finalizing) {
      notify('LoonyRec', t('notify.assemblyBackground'));
    } else if (!trayNoticeShown) {
      trayNoticeShown = true;
      notify('LoonyRec', t('notify.inTray'));
    }
  });
  home.window.on('show', () => {
    bubble.setParked(false);
    if (controller.state === 'idle' && !starting) overlay.showFrames(controller.zones);
  });
  app.on('second-instance', openHome);
  tray.setState('idle', 0);
  home.window.on('closed', () => app.quit());
  // Raccourcis refusés : rappelés à chaque chargement de l'accueil (au démarrage notamment).
  home.window.webContents.on('did-finish-load', () => {
    const refused = shortcuts.refused();
    if (refused.length > 0) home.events.error(refusedShortcutsMessage(refused));
  });

  app.on('will-quit', () => updater.cancel()); // or the partial download would stay in the user's folder
  const autoCheck = (p: Promise<void>): void => { p.catch((e: unknown) => console.warn('[update]', e)); };
  autoCheck(updater.checkAtStart());
  setInterval(() => autoCheck(updater.checkIfDue()), TIMER_MS);

  const unfinished = await store.listUnfinished();
  if (unfinished.length > 0) console.info(`[démarrage] ${unfinished.length} enregistrement(s) interrompu(s) à reprendre`);
  // Fichiers .part.mp4 laissés par un assemblage interrompu (crash) : jamais des vidéos finales.
  for (const j of unfinished) {
    const p = outputPaths(j.outputBase);
    await Promise.all([rm(p.mainPart, { force: true }), rm(p.webcamPart, { force: true })]).catch(() => undefined);
  }
});

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  const job = runningAssembly;
  if (job) {
    job.abort.abort(); // SIGKILL de l'ffmpeg d'assemblage
    for (const p of job.parts) rmSync(p, { force: true });
  }
});
app.on('window-all-closed', () => app.quit());
