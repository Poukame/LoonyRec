import { join } from 'node:path';
import { stat } from 'node:fs/promises';
import { BrowserWindow, desktopCapturer, dialog, screen, shell, type Rectangle } from 'electron';
import { IPC } from '../../shared/ipc';
import { BLUR_QUALITY_DEFAULT, clampBlurStrength, isBlurQuality } from '../../shared/blur';
import { parseBubbleLook } from '../../shared/bubble-look';
import { isUpdateAction, type AboutInfo, type UpdateAction, type UpdateView } from '../../shared/update';
import { t } from '../../shared/i18n';
import type { ClipRange } from '../../shared/edit-model';
import { shortcutTaken, validateClipRanges, validateExportOptions, type AddClipsResult, type EditExportOptions, type EditOpenInfo, type SaveResult, type WaveformData, type SettingsPatch, type StartRequest, type WindowInfo } from '../../shared/home-model';
import type { DisplayInfo, Rect, RecState, Settings, Shortcuts } from '../../shared/types';
import type { SessionJournal, SessionStore } from '../session/store';
import { alreadyBusy } from '../recording/start-request';
import { findDuplicateShortcuts, validateOutputDir } from '../settings';
import { applyPatch, type SettingsService } from '../settings-service';
import { defaultMicName, listMics, type AudioSource } from '../system/pactl';
import { parseWindowSourceId } from '../system/x11';
import type { BubbleWindow } from './bubble';
import { lockNavigation } from './guards';
import type { OverlayWindow } from './overlay';

export interface MicInfo extends AudioSource { isDefault: boolean }

/** YouTube's own upload page: the user signs in there, LoonyRec never handles the account. */
const YOUTUBE_UPLOAD_URL = 'https://www.youtube.com/upload';

/** Accès au système (Electron) : injectable pour les tests. */
export interface HomeSystem {
  listDisplays(): DisplayInfo[];
  listWindows(): Promise<WindowInfo[]>;
  pickDirectory(current: string): Promise<string | null>;
  openFolder(path: string): Promise<void>;
  /** Opens a web page in the user's browser. */
  openUrl(url: string): Promise<void>;
}

export interface HomeDeps {
  settings: SettingsService;
  bubble: Pick<BubbleWindow, 'setCamera' | 'setBackgroundBlur' | 'setBlurStrength' | 'setBlurQuality' | 'setLook' | 'show' | 'hide' | 'setSuspended'>;
  overlay: Pick<OverlayWindow, 'selectRegion' | 'editBlur' | 'showFrames'>;
  store: Pick<SessionStore, 'listUnfinished' | 'remove'>;
  /** Zones Blur courantes (propriété du contrôleur, Task 12) : elles persistent d'un enregistrement à l'autre. */
  zones: { get(): Rect[]; set(zones: Rect[]): void };
  /** Parmi `keys` (les raccourcis modifiés), ceux que le système refuse (déjà pris par une autre application). */
  checkShortcuts(s: Shortcuts, keys: Array<keyof Shortcuts>): Array<keyof Shortcuts>;
  /** La session en cours d'enregistrement : jamais proposée à la reprise. */
  isActiveSession(id: string): boolean;
  startRecording(cfg: StartRequest): Promise<void>;
  finalizeSession(id: string): Promise<void>;
  /** A recording, an assembly or an export is running (or about to): nothing else may start. */
  busy(): boolean;
  /** The video just recorded, ready for the editor (rejects when there is none); `standalone`: an empty editor instead. */
  editOpen(standalone: boolean): Promise<EditOpenInfo>;
  /** Exports the ranges to keep of the timeline's clips; reports progress and the result through the home events. */
  editExport(ranges: ClipRange[], options: EditExportOptions): Promise<void>;
  /** Sound levels of a clip for the waveform (null: it has no sound). */
  editWaveform(clipId: string): Promise<WaveformData | null>;
  /** Adds these video files to the timeline, or asks for them when `paths` is null (null: cancelled). */
  editAddClips(paths: string[] | null): Promise<AddClipsResult | null>;
  /** Length of every clip the editor may export (the recording and the added videos), by id. */
  editClipDurations(): Record<string, number>;
  /** Saisie d'un raccourci en cours : les raccourcis globaux de l'appli sont suspendus (true) ou rétablis. */
  captureShortcuts(on: boolean): void;
  about(): Promise<AboutInfo>;
  updateAction(action: UpdateAction): Promise<void>;
  /** Icône de la fenêtre (barre des tâches). */
  icon?: string;
  system?: HomeSystem;
}

/** Les handlers invoke de l'accueil, indépendants d'Electron (testés unitairement). */
export function createHomeHandlers(deps: HomeDeps, system: HomeSystem) {
  return {
    getSettings: (): Promise<Settings> => deps.settings.get(),

    /** Fusionne un patch whitelisté dans les réglages courants (lecture/écriture sérialisées avec la bulle). */
    saveSettings: (patch: SettingsPatch): Promise<SaveResult> => deps.settings.transact<SaveResult>(async (cur) => {
      const fail = (error: string, failedShortcuts: Array<keyof Shortcuts> = []): { next: null; result: SaveResult } =>
        ({ next: null, result: { ok: false, error, failedShortcuts } });
      const applied = applyPatch(cur, patch);
      if (!applied.ok) return fail(applied.error);
      const next = applied.settings;
      const dups = findDuplicateShortcuts(next.shortcuts);
      if (dups.length > 0) return fail(t('shortcut.sameTwice'), dups);
      if (next.outputDir !== cur.outputDir) {
        const dirError = await validateOutputDir(next.outputDir);
        if (dirError) return fail(dirError);
      }
      const changed = (Object.keys(next.shortcuts) as Array<keyof Shortcuts>).filter((k) => next.shortcuts[k] !== cur.shortcuts[k]);
      if (changed.length > 0) {
        const refused = deps.checkShortcuts(next.shortcuts, changed);
        if (refused.length > 0) return fail(shortcutTaken(), refused);
      }
      return { next, result: { ok: true } };
    }),

    /** Rejette si pactl échoue : le renderer affiche alors une liste vide (« Aucun micro »). */
    async listMics(): Promise<MicInfo[]> {
      const [mics, def] = await Promise.all([listMics(), defaultMicName()]);
      return mics.map((m) => ({ ...m, isDefault: m.name === def }));
    },
    listDisplays: (): DisplayInfo[] => system.listDisplays(),
    listWindows: (): Promise<WindowInfo[]> => system.listWindows(),

    async pickOutputDir(): Promise<string | null> {
      return system.pickDirectory((await deps.settings.get()).outputDir);
    },

    selectZone: (): Promise<Rect | null> => deps.overlay.selectRegion(),

    /** Ouvre l'édition Blur sur les zones courantes puis affiche les cadres du résultat. */
    async editBlur(): Promise<Rect[]> {
      const result = await deps.overlay.editBlur(deps.zones.get());
      deps.zones.set(result);
      deps.overlay.showFrames(result);
      return result;
    },
    currentZones: (): Rect[] => deps.zones.get(),

    setCamera(deviceId: string | null): void {
      deps.bubble.setCamera(deviceId);
      if (deviceId !== null) deps.bubble.show();
    },
    setBackgroundBlur: (on: boolean): void => deps.bubble.setBackgroundBlur(on === true),
    setBlurStrength: (strength: number): void => deps.bubble.setBlurStrength(clampBlurStrength(strength)),
    setBlurQuality: (q: unknown): void => deps.bubble.setBlurQuality(isBlurQuality(q) ? q : BLUR_QUALITY_DEFAULT),
    setBubbleLook: (look: unknown): void => deps.bubble.setLook(parseBubbleLook(look)),

    startRecording: (cfg: StartRequest): Promise<void> => deps.startRecording(cfg),
    finalizeSession: async (id: string): Promise<void> => deps.finalizeSession(await knownId(deps, id)),
    /** La confirmation est faite côté renderer ; seuls les ids de sessions non finalisées sont acceptés. */
    async discardSession(id: string): Promise<void> {
      await deps.store.remove(await knownId(deps, id));
    },
    listUnfinished: (): Promise<SessionJournal[]> => unfinished(deps),
    openFolder: (path: string): Promise<void> => system.openFolder(path),
    /** Shows the file in its folder, then YouTube's upload page to drop it on (a missing file opens nothing). */
    async publishYoutube(path: string): Promise<void> {
      await system.openFolder(path);
      await system.openUrl(YOUTUBE_UPLOAD_URL);
    },
    about: (): Promise<AboutInfo> => deps.about(),
    async updateAction(action: unknown): Promise<void> {
      if (isUpdateAction(action)) await deps.updateAction(action);
    },
    /** Release notes come from the network: only web links are opened. */
    async openLink(url: unknown): Promise<void> {
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new Error(t('error.invalidLink'));
      await system.openUrl(url);
    },
    editOpen: (standalone: unknown): Promise<EditOpenInfo> => deps.editOpen(standalone === true),
    editWaveform: (clipId: unknown): Promise<WaveformData | null> => deps.editWaveform(String(clipId)),
    editAddClips: (paths: unknown): Promise<AddClipsResult | null> =>
      deps.editAddClips(Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string' && p.startsWith('/')) : null),
    async editExport(raw: unknown, options: unknown): Promise<void> {
      if (deps.busy()) throw new Error(alreadyBusy());
      await deps.editExport(validateClipRanges(raw, deps.editClipDurations()), validateExportOptions(options));
    },
    captureShortcuts: (on: boolean): void => deps.captureShortcuts(on === true),
  };
}

async function unfinished(deps: HomeDeps): Promise<SessionJournal[]> {
  return (await deps.store.listUnfinished()).filter((j) => !deps.isActiveSession(j.id));
}

async function knownId(deps: HomeDeps, id: string): Promise<string> {
  const found = (await unfinished(deps)).find((j) => j.id === id);
  if (!found) throw new Error(t('error.unknownSession', { id: String(id) }));
  return found.id;
}

interface DisplayLike { id: number; label: string; internal?: boolean; bounds: { x: number; y: number; width: number; height: number } }

export function toDisplayInfos(displays: DisplayLike[]): DisplayInfo[] {
  return displays.map((d, i) => ({
    id: d.id,
    bounds: { x: d.bounds.x, y: d.bounds.y, w: d.bounds.width, h: d.bounds.height },
    internal: d.internal === true,
    label: d.label || t('display.n', { n: i + 1 }),
  }));
}

interface SourceLike { id: string; name: string; thumbnail: { toDataURL(): string } }

/** Sources `window` → fenêtres proposées, sans celles de LoonyRec ni celles sans xid/titre. */
export function toWindowInfos(sources: SourceLike[], ownSourceIds: Set<string>): WindowInfo[] {
  const out: WindowInfo[] = [];
  for (const s of sources) {
    if (ownSourceIds.has(s.id)) continue;
    const xid = parseWindowSourceId(s.id);
    if (xid === null || !s.name.trim()) continue;
    out.push({ xid, title: s.name, thumbnailDataUrl: s.thumbnail.toDataURL() });
  }
  return out;
}

function electronSystem(): HomeSystem {
  return {
    listDisplays: () => toDisplayInfos(screen.getAllDisplays()),
    async listWindows() {
      const own = new Set(BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).map((w) => w.getMediaSourceId()));
      const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 320, height: 180 } });
      return toWindowInfos(sources, own);
    },
    async pickDirectory(current) {
      const r = await dialog.showOpenDialog({ title: t('settings.outputDir'), defaultPath: current, properties: ['openDirectory', 'createDirectory'] });
      return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0];
    },
    async openFolder(path) {
      if (typeof path !== 'string' || !path.startsWith('/')) throw new Error(t('error.invalidPath'));
      const isDir = await stat(path).then((s) => s.isDirectory(), () => null);
      if (isDir === null) throw new Error(t('error.notFound', { path }));
      if (isDir) await shell.openPath(path);
      else shell.showItemInFolder(path);
    },
    openUrl: (url) => shell.openExternal(url),
  };
}

/** Événements main → accueil, émis par le contrôleur (Task 12). */
export interface HomeEvents {
  state(s: RecState): void;
  progress(ratio: number): void;
  done(r: { mainPath: string; webcamPath: string | null }): void;
  error(message: string): void;
  showAbout(): void;
  update(v: UpdateView): void;
}

export interface HomeWindow { window: BrowserWindow; events: HomeEvents }

/** Window size while the editor is open: room for a large preview (capped to the screen's work area). */
const EDITOR_SIZE = { w: 1100, h: 800 };

export function createHomeWindow(deps: HomeDeps): HomeWindow {
  const win = new BrowserWindow({
    width: 460,
    height: 720,
    title: 'LoonyRec',
    icon: deps.icon,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  lockNavigation(win.webContents); // un fichier déposé ne doit pas remplacer l'accueil (preload compris)
  const h = createHomeHandlers(deps, deps.system ?? electronSystem());
  const ipc = win.webContents.ipc;
  ipc.handle(IPC.homeGetSettings, () => h.getSettings());
  ipc.handle(IPC.homeSaveSettings, (_e, p: SettingsPatch) => h.saveSettings(p));
  ipc.handle(IPC.homeListMics, () => h.listMics());
  ipc.handle(IPC.homeListDisplays, () => h.listDisplays());
  ipc.handle(IPC.homeListWindows, () => h.listWindows());
  ipc.handle(IPC.homePickOutputDir, () => h.pickOutputDir());
  ipc.handle(IPC.homeSelectZone, () => h.selectZone());
  ipc.handle(IPC.homeEditBlur, () => h.editBlur());
  ipc.handle(IPC.homeGetZones, () => h.currentZones());
  ipc.handle(IPC.homeSetCamera, (_e, id: string | null) => h.setCamera(typeof id === 'string' ? id : null));
  ipc.handle(IPC.homeSetBackgroundBlur, (_e, on: boolean) => h.setBackgroundBlur(on));
  ipc.handle(IPC.homeSetBlurStrength, (_e, strength: number) => h.setBlurStrength(strength));
  ipc.handle(IPC.homeSetBlurQuality, (_e, q: unknown) => h.setBlurQuality(q));
  ipc.handle(IPC.homeSetBubbleLook, (_e, look: unknown) => h.setBubbleLook(look));
  ipc.handle(IPC.homeStartRecording, (_e, cfg: StartRequest) => h.startRecording(cfg));
  ipc.handle(IPC.homeFinalizeSession, (_e, id: string) => h.finalizeSession(id));
  ipc.handle(IPC.homeDiscardSession, (_e, id: string) => h.discardSession(id));
  ipc.handle(IPC.homeListUnfinished, () => h.listUnfinished());
  ipc.handle(IPC.homeOpenFolder, (_e, p: string) => h.openFolder(p));
  ipc.handle(IPC.homePublishYoutube, (_e, p: string) => h.publishYoutube(p));
  ipc.handle(IPC.homeAbout, () => h.about());
  ipc.handle(IPC.homeUpdateAction, (_e, action: unknown) => h.updateAction(action));
  ipc.handle(IPC.homeOpenLink, (_e, url: unknown) => h.openLink(url));
  ipc.handle(IPC.homeEditOpen, (_e, standalone: unknown) => h.editOpen(standalone));
  ipc.handle(IPC.homeEditExport, (_e, ranges: unknown, options: unknown) => h.editExport(ranges, options));
  ipc.handle(IPC.homeEditWaveform, (_e, clipId: unknown) => h.editWaveform(clipId));
  ipc.handle(IPC.homeEditAddClips, (_e, paths: unknown) => h.editAddClips(paths));
  ipc.handle(IPC.homeCaptureShortcuts, (_e, on: boolean) => h.captureShortcuts(on));
  // The editor grows the window for its preview and gives the old size back on leaving
  // (a window the user maximized or put in full screen is left alone).
  let sizeBeforeEditor: Rectangle | null = null;
  ipc.handle(IPC.homeEditLayout, (_e, on: unknown) => {
    // The camera bubble would cover the preview: hidden while the editor is open, back as it was afterwards.
    deps.bubble.setSuspended(on === true);
    if (win.isDestroyed()) return;
    if (on === true) {
      if (sizeBeforeEditor || win.isMaximized() || win.isFullScreen()) return;
      const cur = win.getBounds();
      sizeBeforeEditor = cur;
      const area = screen.getDisplayMatching(cur).workArea;
      const width = Math.min(Math.max(cur.width, EDITOR_SIZE.w), area.width);
      const height = Math.min(Math.max(cur.height, EDITOR_SIZE.h), area.height);
      win.setBounds({
        x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2), width, height,
      });
    } else {
      const before = sizeBeforeEditor;
      sizeBeforeEditor = null;
      if (before && !win.isMaximized() && !win.isFullScreen()) win.setBounds(before);
    }
  });
  // Page rechargée ou fenêtre quittée pendant une saisie : les raccourcis ne restent jamais suspendus.
  win.webContents.on('did-finish-load', () => {
    deps.captureShortcuts(false);
    deps.bubble.setSuspended(false); // a reloaded page starts outside the editor
  });
  win.on('blur', () => deps.captureShortcuts(false));

  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/home/index.html`);
  } else {
    void win.loadFile(join(__dirname, '../renderer/home/index.html'));
  }

  const send = (channel: string, payload: unknown): void => {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  };
  return {
    window: win,
    events: {
      state: (s) => send(IPC.homeState, s),
      progress: (r) => send(IPC.homeProgress, r),
      done: (r) => send(IPC.homeDone, r),
      error: (m) => send(IPC.homeError, m),
      showAbout: () => send(IPC.homeShowAbout, null),
      update: (v) => send(IPC.homeUpdate, v),
    },
  };
}

