import { join } from 'node:path';
import { stat } from 'node:fs/promises';
import { BrowserWindow, desktopCapturer, dialog, screen, shell } from 'electron';
import { IPC } from '../../shared/ipc';
import { SHORTCUT_TAKEN, type SaveResult, type StartRequest, type WindowInfo } from '../../shared/home-model';
import type { DisplayInfo, Rect, RecState, Settings, Shortcuts } from '../../shared/types';
import type { SessionJournal, SessionStore } from '../session/store';
import { findDuplicateShortcuts, loadSettings, saveSettings, validateOutputDir } from '../settings';
import { defaultMicName, listMics, type AudioSource } from '../system/pactl';
import { parseWindowSourceId } from '../system/x11';
import type { BubbleWindow } from './bubble';
import type { OverlayWindow } from './overlay';

export interface MicInfo extends AudioSource { isDefault: boolean }

/** Accès au système (Electron) : injectable pour les tests. */
export interface HomeSystem {
  listDisplays(): DisplayInfo[];
  listWindows(): Promise<WindowInfo[]>;
  pickDirectory(current: string): Promise<string | null>;
  openFolder(path: string): Promise<void>;
}

export interface HomeDeps {
  settingsFile: string;
  desktopDir: string;
  bubble: Pick<BubbleWindow, 'setCamera' | 'setBackgroundBlur' | 'show' | 'hide'>;
  overlay: Pick<OverlayWindow, 'selectRegion' | 'editBlur' | 'showFrames'>;
  store: Pick<SessionStore, 'listUnfinished' | 'remove'>;
  /** Zones Blur courantes (propriété du contrôleur, Task 12) : elles persistent d'un enregistrement à l'autre. */
  zones: { get(): Rect[]; set(zones: Rect[]): void };
  /** Les raccourcis que le système refuse (déjà pris par une autre application). */
  checkShortcuts(s: Shortcuts): Array<keyof Shortcuts>;
  startRecording(cfg: StartRequest): Promise<void>;
  finalizeSession(id: string): Promise<void>;
  system?: HomeSystem;
}

/** Les handlers invoke de l'accueil, indépendants d'Electron (testés unitairement). */
export function createHomeHandlers(deps: HomeDeps, system: HomeSystem) {
  // Les enregistrements se suivent (saveSettings écrit via un fichier temporaire partagé) : jamais en parallèle.
  let saving: Promise<unknown> = Promise.resolve();
  const serialized = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = saving.catch(() => undefined).then(fn);
    saving = run;
    return run;
  };
  return {
    getSettings: (): Promise<Settings> => loadSettings(deps.settingsFile, deps.desktopDir),

    saveSettings: (next: Settings): Promise<SaveResult> => serialized(async () => {
      if (!isSettings(next)) return { ok: false, error: 'Réglages invalides.', failedShortcuts: [] };
      const dups = findDuplicateShortcuts(next.shortcuts);
      if (dups.length > 0) return { ok: false, error: 'Deux actions ont le même raccourci.', failedShortcuts: dups };
      const dirError = await validateOutputDir(next.outputDir);
      if (dirError) return { ok: false, error: dirError, failedShortcuts: [] };
      const current = await loadSettings(deps.settingsFile, deps.desktopDir);
      const changed = (Object.keys(next.shortcuts) as Array<keyof Shortcuts>).filter((k) => next.shortcuts[k] !== current.shortcuts[k]);
      if (changed.length > 0) {
        const refused = deps.checkShortcuts(next.shortcuts).filter((k) => changed.includes(k));
        if (refused.length > 0) return { ok: false, error: SHORTCUT_TAKEN, failedShortcuts: refused };
      }
      await saveSettings(deps.settingsFile, next);
      return { ok: true };
    }),

    /** Rejette si pactl échoue : le renderer affiche alors une liste vide (« Aucun micro »). */
    async listMics(): Promise<MicInfo[]> {
      const [mics, def] = await Promise.all([listMics(), defaultMicName()]);
      return mics.map((m) => ({ ...m, isDefault: m.name === def }));
    },
    listDisplays: (): DisplayInfo[] => system.listDisplays(),
    listWindows: (): Promise<WindowInfo[]> => system.listWindows(),

    async pickOutputDir(): Promise<string | null> {
      const current = (await loadSettings(deps.settingsFile, deps.desktopDir)).outputDir;
      return system.pickDirectory(current);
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

    startRecording: (cfg: StartRequest): Promise<void> => deps.startRecording(cfg),
    finalizeSession: async (id: string): Promise<void> => deps.finalizeSession(await knownId(deps, id)),
    /** La confirmation est faite côté renderer ; seuls les ids de sessions non finalisées sont acceptés. */
    async discardSession(id: string): Promise<void> {
      await deps.store.remove(await knownId(deps, id));
    },
    listUnfinished: (): Promise<SessionJournal[]> => deps.store.listUnfinished(),
    openFolder: (path: string): Promise<void> => system.openFolder(path),
  };
}

async function knownId(deps: HomeDeps, id: string): Promise<string> {
  const found = (await deps.store.listUnfinished()).find((j) => j.id === id);
  if (!found) throw new Error(`Session inconnue : ${String(id)}`);
  return found.id;
}

function isSettings(s: unknown): s is Settings {
  const o = s as Settings | null;
  return !!o && typeof o.outputDir === 'string' && !!o.shortcuts && typeof o.shortcuts.startStop === 'string'
    && typeof o.shortcuts.pauseResume === 'string' && typeof o.shortcuts.blur === 'string'
    && (o.singleScreenBar === 'hidden' || o.singleScreenBar === 'discreet') && !!o.last && typeof o.last === 'object';
}

interface DisplayLike { id: number; label: string; internal?: boolean; bounds: { x: number; y: number; width: number; height: number } }

export function toDisplayInfos(displays: DisplayLike[]): DisplayInfo[] {
  return displays.map((d, i) => ({
    id: d.id,
    bounds: { x: d.bounds.x, y: d.bounds.y, w: d.bounds.width, h: d.bounds.height },
    internal: d.internal === true,
    label: d.label || `Écran ${i + 1}`,
  }));
}

interface SourceLike { id: string; name: string; thumbnail: { toDataURL(): string } }

/** Sources `window` → fenêtres proposées, sans celles de my-loom ni celles sans xid/titre. */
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
      const r = await dialog.showOpenDialog({ title: 'Dossier de sortie', defaultPath: current, properties: ['openDirectory', 'createDirectory'] });
      return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0];
    },
    async openFolder(path) {
      if (typeof path !== 'string' || !path.startsWith('/')) throw new Error('Chemin invalide');
      const isDir = await stat(path).then((s) => s.isDirectory(), () => null);
      if (isDir === null) throw new Error(`Introuvable : ${path}`);
      if (isDir) await shell.openPath(path);
      else shell.showItemInFolder(path);
    },
  };
}

/** Événements main → accueil, émis par le contrôleur (Task 12). */
export interface HomeEvents {
  state(s: RecState): void;
  progress(ratio: number): void;
  done(r: { mainPath: string; webcamPath: string | null }): void;
  error(message: string): void;
}

export interface HomeWindow { window: BrowserWindow; events: HomeEvents }

export function createHomeWindow(deps: HomeDeps): HomeWindow {
  const win = new BrowserWindow({
    width: 460,
    height: 720,
    title: 'my-loom',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const h = createHomeHandlers(deps, deps.system ?? electronSystem());
  const ipc = win.webContents.ipc;
  ipc.handle(IPC.homeGetSettings, () => h.getSettings());
  ipc.handle(IPC.homeSaveSettings, (_e, s: Settings) => h.saveSettings(s));
  ipc.handle(IPC.homeListMics, () => h.listMics());
  ipc.handle(IPC.homeListDisplays, () => h.listDisplays());
  ipc.handle(IPC.homeListWindows, () => h.listWindows());
  ipc.handle(IPC.homePickOutputDir, () => h.pickOutputDir());
  ipc.handle(IPC.homeSelectZone, () => h.selectZone());
  ipc.handle(IPC.homeEditBlur, () => h.editBlur());
  ipc.handle(IPC.homeGetZones, () => h.currentZones());
  ipc.handle(IPC.homeSetCamera, (_e, id: string | null) => h.setCamera(typeof id === 'string' ? id : null));
  ipc.handle(IPC.homeSetBackgroundBlur, (_e, on: boolean) => h.setBackgroundBlur(on));
  ipc.handle(IPC.homeStartRecording, (_e, cfg: StartRequest) => h.startRecording(cfg));
  ipc.handle(IPC.homeFinalizeSession, (_e, id: string) => h.finalizeSession(id));
  ipc.handle(IPC.homeDiscardSession, (_e, id: string) => h.discardSession(id));
  ipc.handle(IPC.homeListUnfinished, () => h.listUnfinished());
  ipc.handle(IPC.homeOpenFolder, (_e, p: string) => h.openFolder(p));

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
    },
  };
}

