// L'API `window.myloom` est exposée ici (tâches suivantes).
import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type OverlayView, type RendererReply, type RendererRequest } from '../shared/ipc';
import type { Rect } from '../shared/types';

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
  /** `handler` renvoie l'heure epoch (ms) du début réel de l'enregistrement. */
  onStartSegment: (handler: (index: number) => Promise<number>): void =>
    handleRequest<{ index: number }, number>(IPC.webcamStartSegment, (p) => handler(p.index)),
  /** `handler` se résout une fois le dernier morceau envoyé. */
  onStopSegment: (handler: (index: number) => Promise<void>): void =>
    handleRequest<{ index: number }, void>(IPC.webcamStopSegment, (p) => handler(p.index)),
  sendChunk: (index: number, data: ArrayBuffer): void => ipcRenderer.send(IPC.webcamChunk, { index, data }),
  cameraLost: (): void => ipcRenderer.send(IPC.webcamLost),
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

const api = { bubble, overlay };
export type MyLoomApi = typeof api;

declare global {
  interface Window { myloom: MyLoomApi }
}

contextBridge.exposeInMainWorld('myloom', api);
