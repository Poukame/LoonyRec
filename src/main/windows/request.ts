import { ipcMain, type BrowserWindow, type IpcMainEvent } from 'electron';
import { IPC, type RendererReply, type RendererRequest } from '../../shared/ipc';

interface Pending { senderId: number; resolve(v: unknown): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }

const pending = new Map<number, Pending>();
let nextId = 1;
let listening = false;

function onReply(e: IpcMainEvent, reply: RendererReply): void {
  const p = reply && pending.get(reply.requestId);
  if (!p || e.sender.id !== p.senderId) return;
  pending.delete(reply.requestId);
  clearTimeout(p.timer);
  if (reply.ok) p.resolve(reply.value);
  else p.reject(new Error(reply.error));
}

/**
 * Requête main → renderer : envoie `{ requestId, payload }` sur `channel` et attend la réponse
 * sur `IPC.rendererReply`. Rejette après `timeoutMs` (une réponse tardive est ignorée).
 */
export function requestRenderer<T>(win: BrowserWindow, channel: string, payload: unknown, timeoutMs: number): Promise<T> {
  if (!listening) {
    ipcMain.on(IPC.rendererReply, onReply);
    listening = true;
  }
  return new Promise<T>((resolve, reject) => {
    if (win.isDestroyed()) {
      reject(new Error(`${channel} : fenêtre fermée`));
      return;
    }
    const requestId = nextId++;
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error(`${channel} : pas de réponse après ${timeoutMs} ms`));
    }, timeoutMs);
    pending.set(requestId, { senderId: win.webContents.id, resolve: resolve as (v: unknown) => void, reject, timer });
    const req: RendererRequest = { requestId, payload };
    win.webContents.send(channel, req);
  });
}
