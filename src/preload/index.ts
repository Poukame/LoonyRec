// L'API `window.myloom` est exposée ici (tâches suivantes).
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { Locale } from '../shared/i18n';
import { IPC, type AppInfo, type OverlayView, type RendererReply, type RendererRequest } from '../shared/ipc';
import type { AddClipsResult, EditExportOptions, EditOpenInfo, SaveResult, WaveformData, SettingsPatch, StartRequest, WindowInfo } from '../shared/home-model';
import type { ClipRange } from '../shared/edit-model';
import type { BarButton, BarView } from '../shared/recording-ui';
import type { BlurQuality } from '../shared/blur';
import type { AboutInfo, UpdateAction, UpdateView } from '../shared/update';
import type { BubbleLook } from '../shared/bubble-look';
import type { DisplayInfo, RecState, Rect, Settings } from '../shared/types';

/** Répond aux requêtes main → renderer (voir requestRenderer côté main). */
function handleRequest<P, R>(channel: string, handler: (payload: P) => Promise<R>): void {
  ipcRenderer.on(channel, (_e, req: RendererRequest<P>) => {
    const reply = (r: RendererReply): void => ipcRenderer.send(IPC.rendererReply, r);
    handler(req.payload).then(
      (value) => reply({ requestId: req.requestId, ok: true, value }),
      (e: unknown) => reply({ requestId: req.requestId, ok: false, error: e instanceof Error ? e.message : String(e) })
    );
  });
}

const bubble = {
  /** `x`, `y` : point de prise dans la bulle (px CSS, coin haut-gauche de la fenêtre). */
  dragStart: (x: number, y: number): void => ipcRenderer.send(IPC.bubbleDragStart, { x, y }),
  dragEnd: (): void => ipcRenderer.send(IPC.bubbleDragEnd),
  resize: (delta: number): void => ipcRenderer.send(IPC.bubbleResize, { delta }),
  onSetCamera: (cb: (deviceId: string | null) => void): void => {
    ipcRenderer.on(IPC.bubbleSetCamera, (_e, id: string | null) => cb(id));
  },
  onSetBlur: (cb: (on: boolean) => void): void => {
    ipcRenderer.on(IPC.bubbleSetBlur, (_e, on: boolean) => cb(on));
  },
  onSetBlurStrength: (cb: (strength: number) => void): void => {
    ipcRenderer.on(IPC.bubbleSetBlurStrength, (_e, strength: number) => cb(strength));
  },
  onSetBlurQuality: (cb: (quality: BlurQuality) => void): void => {
    ipcRenderer.on(IPC.bubbleSetBlurQuality, (_e, q: BlurQuality) => cb(q));
  },
  onSetLook: (cb: (look: BubbleLook) => void): void => {
    ipcRenderer.on(IPC.bubbleSetLook, (_e, look: BubbleLook) => cb(look));
  },
  onSetConcealed: (cb: (on: boolean) => void): void => {
    ipcRenderer.on(IPC.bubbleSetConcealed, (_e, on: boolean) => cb(on === true));
  },
  onSetFullHd: (cb: (on: boolean) => void): void => {
    ipcRenderer.on(IPC.bubbleSetFullHd, (_e, on: boolean) => cb(on === true));
  },
  /** `handler` renvoie l'heure epoch (ms) du début réel de l'enregistrement. */
  onStartSegment: (handler: (index: number) => Promise<number>): void =>
    handleRequest<{ index: number }, number>(IPC.webcamStartSegment, (p) => handler(p.index)),
  /** `handler` se résout une fois le dernier morceau envoyé. */
  onStopSegment: (handler: (index: number) => Promise<void>): void =>
    handleRequest<{ index: number }, void>(IPC.webcamStopSegment, (p) => handler(p.index)),
  sendChunk: (index: number, data: ArrayBuffer): void => ipcRenderer.send(IPC.webcamChunk, { index, data }),
  cameraLost: (): void => ipcRenderer.send(IPC.webcamLost),
  /** La caméra `deviceId` filme : la bulle peut être affichée. */
  cameraReady: (deviceId: string): void => ipcRenderer.send(IPC.bubbleCameraReady, deviceId),
};

const overlay = {
  onView: (cb: (view: OverlayView) => void): void => {
    ipcRenderer.on(IPC.overlayView, (_e, view: OverlayView) => cb(view));
  },
  /** Fin de la sélection de zone (coordonnées page) ; null = Échap. */
  selected: (seq: number, rect: Rect | null): void => ipcRenderer.send(IPC.overlaySelected, { seq, rect }),
  /** Fin de l'édition Blur (« Terminé » ou Échap), zones en coordonnées page. */
  blurDone: (seq: number, zones: Rect[]): void => ipcRenderer.send(IPC.overlayBlurDone, { seq, zones }),
};

type MicInfo = { name: string; label: string; isDefault: boolean };
type UnfinishedSession = { id: string; createdAt: string };
type DoneInfo = { mainPath: string; webcamPath: string | null };

const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(channel, ...args) as Promise<T>;
const subscribe = <T>(channel: string, cb: (v: T) => void): void => {
  ipcRenderer.on(channel, (_e, v: T) => cb(v));
};

// Accueil : uniquement des invoke ciblés et des abonnements aux événements du contrôleur.
const home = {
  getSettings: (): Promise<Settings> => invoke(IPC.homeGetSettings),
  saveSettings: (patch: SettingsPatch): Promise<SaveResult> => invoke(IPC.homeSaveSettings, patch),
  listMics: (): Promise<MicInfo[]> => invoke(IPC.homeListMics),
  listDisplays: (): Promise<DisplayInfo[]> => invoke(IPC.homeListDisplays),
  listWindows: (): Promise<WindowInfo[]> => invoke(IPC.homeListWindows),
  pickOutputDir: (): Promise<string | null> => invoke(IPC.homePickOutputDir),
  selectZone: (): Promise<Rect | null> => invoke(IPC.homeSelectZone),
  editBlur: (): Promise<Rect[]> => invoke(IPC.homeEditBlur),
  getZones: (): Promise<Rect[]> => invoke(IPC.homeGetZones),
  setCamera: (deviceId: string | null): Promise<void> => invoke(IPC.homeSetCamera, deviceId),
  setBackgroundBlur: (on: boolean): Promise<void> => invoke(IPC.homeSetBackgroundBlur, on),
  setBlurStrength: (strength: number): Promise<void> => invoke(IPC.homeSetBlurStrength, strength),
  setBubbleLook: (look: BubbleLook): Promise<void> => invoke(IPC.homeSetBubbleLook, look),
  setBlurQuality: (quality: BlurQuality): Promise<void> => invoke(IPC.homeSetBlurQuality, quality),
  startRecording: (cfg: StartRequest): Promise<void> => invoke(IPC.homeStartRecording, cfg),
  finalizeSession: (id: string): Promise<void> => invoke(IPC.homeFinalizeSession, id),
  discardSession: (id: string): Promise<void> => invoke(IPC.homeDiscardSession, id),
  listUnfinished: (): Promise<UnfinishedSession[]> => invoke(IPC.homeListUnfinished),
  openFolder: (path: string): Promise<void> => invoke(IPC.homeOpenFolder, path),
  publishYoutube: (path: string): Promise<void> => invoke(IPC.homePublishYoutube, path),
  about: (): Promise<AboutInfo> => invoke(IPC.homeAbout),
  updateAction: (action: UpdateAction): Promise<void> => invoke(IPC.homeUpdateAction, action),
  openLink: (url: string): Promise<void> => invoke(IPC.homeOpenLink, url),
  editOpen: (standalone: boolean): Promise<EditOpenInfo> => invoke(IPC.homeEditOpen, standalone),
  editExport: (ranges: ClipRange[], options: EditExportOptions): Promise<void> => invoke(IPC.homeEditExport, ranges, options),
  editWaveform: (clipId: string): Promise<WaveformData | null> => invoke(IPC.homeEditWaveform, clipId),
  editAddClips: (): Promise<AddClipsResult | null> => invoke(IPC.homeEditAddClips, null),
  /** Files dropped on the editor (only the preload can tell their paths). */
  editAddDropped: (files: File[]): Promise<AddClipsResult | null> =>
    invoke(IPC.homeEditAddClips, files.map((f) => webUtils.getPathForFile(f)).filter((p) => p !== '')),
  editLayout: (on: boolean): Promise<void> => invoke(IPC.homeEditLayout, on),
  captureShortcuts: (on: boolean): Promise<void> => invoke(IPC.homeCaptureShortcuts, on),
  onState: (cb: (s: RecState) => void): void => subscribe(IPC.homeState, cb),
  onProgress: (cb: (ratio: number) => void): void => subscribe(IPC.homeProgress, cb),
  onDone: (cb: (r: DoneInfo) => void): void => subscribe(IPC.homeDone, cb),
  onError: (cb: (message: string) => void): void => subscribe(IPC.homeError, cb),
  onStartShortcut: (cb: () => void): void => subscribe(IPC.homeStartShortcut, cb),
  onShowAbout: (cb: () => void): void => subscribe(IPC.homeShowAbout, cb),
  onUpdate: (cb: (v: UpdateView) => void): void => subscribe(IPC.homeUpdate, cb),
};

const controlbar = {
  onView: (cb: (view: BarView) => void): void => subscribe(IPC.controlbarView, cb),
  action: (button: BarButton): void => ipcRenderer.send(IPC.controlbarAction, button),
  dragStart: (x: number, y: number): void => ipcRenderer.send(IPC.controlbarDragStart, { x, y }),
  dragEnd: (): void => ipcRenderer.send(IPC.controlbarDragEnd),
};

// Langue et version : lues une fois avant tout affichage ; les changements de langue arrivent ensuite par événement.
const info = ipcRenderer.sendSync(IPC.appInfo) as AppInfo;
const app = {
  locale: info.locale,
  version: info.version,
  onLocaleChanged: (cb: (locale: Locale) => void): void => subscribe(IPC.localeChanged, cb),
};

const api = { app, bubble, overlay, home, controlbar };
export type MyLoomApi = typeof api;

declare global {
  interface Window { myloom: MyLoomApi }
}

contextBridge.exposeInMainWorld('myloom', api);
