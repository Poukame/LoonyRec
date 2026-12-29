import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { BrowserWindow, screen } from 'electron';
import type { ControllerDeps } from '../recording/controller';
import { bubbleDims, constrainBubble, dragBubble, resizeBubble, type BubbleGeometry } from '../../shared/geometry';
import { clickThrough, parseBubbleLook, type BubbleLook } from '../../shared/bubble-look';
import { IPC } from '../../shared/ipc';
import { BLUR_QUALITY_DEFAULT, BLUR_STRENGTH_DEFAULT, clampBlurStrength, isBlurQuality, type BlurQuality } from '../../shared/blur';
import type { Rect } from '../../shared/types';
import { keepOpenUntilQuit, lockNavigation } from './guards';
import { requestRenderer } from './request';

export interface BubbleWindow {
  show(): void; hide(): void;
  setCamera(deviceId: string | null): void;       // null → bulle masquée, caméra libérée
  setBackgroundBlur(on: boolean): void;
  setBlurStrength(strength: number): void;        // 0–100
  setBlurQuality(quality: BlurQuality): void;
  /** Forme et contour ; en portrait (9:16) la fenêtre devient plus haute que large. */
  setLook(look: BubbleLook): void;
  /** true : bulle invisible et traversée par la souris ; la caméra continue de filmer (fichier webcam complet). */
  setConcealed(on: boolean): void;
  /** true : bulle masquée le temps de l'éditeur (la caméra reste choisie) ; false : elle revient si elle était affichée. */
  setSuspended(on: boolean): void;
  /** true : LoonyRec rangé dans la zone de notification, bulle masquée et caméra libérée ; false : elles reviennent. */
  setParked(on: boolean): void;
  /** Enregistrement en cours (compte à rebours compris, pause exclue) : la forme Détouré laisse alors passer les clics. */
  setRecording(active: boolean): void;
  /** true : caméra en 1080p si elle le peut (mode Webcam seule) ; false : 720p. */
  setFullHd(on: boolean): void;
  setConstraint(rect: Rect | null): void;          // clampRectInside immédiat + à chaque déplacement/redimensionnement
  getGeometry(): { x: number; y: number; size: number };
  webcam: ControllerDeps['webcam'];                // startSegment/stopSegment via IPC
  onCameraLost(cb: () => void): void;
}

const START_TIMEOUT_MS = 5000;
const STOP_TIMEOUT_MS = 5000;
const DRAG_TICK_MS = 16;          // ≈ 60 Hz
const RESIZE_SETTLE_MS = 300;     // fin d'un geste de redimensionnement (molette/poignée)

export interface WebcamSegmentsDeps {
  request<T>(channel: string, payload: unknown, timeoutMs: number): Promise<T>;
  create(path: string): Promise<void>;
  append(path: string, data: Uint8Array): Promise<void>;
  remove(path: string): Promise<void>;
  log(...args: unknown[]): void;
}

/** Côté main de l'enregistrement webcam : segments demandés au renderer, morceaux écrits dans l'ordre. */
export function createWebcamSegments(deps: WebcamSegmentsDeps): { webcam: ControllerDeps['webcam']; onChunk(index: number, data: ArrayBuffer | ArrayBufferView): void } {
  let current: { index: number; path: string; writes: Promise<void> } | null = null;

  const enqueue = (seg: NonNullable<typeof current>, write: () => Promise<void>): void => {
    seg.writes = seg.writes.then(write).catch((e: unknown) => deps.log('[bubble] écriture webcam :', seg.path, e));
  };

  return {
    webcam: {
      async startSegment(index, path) {
        const seg = { index, path, writes: Promise.resolve() };
        current = seg;
        enqueue(seg, () => deps.create(path));
        try {
          return await deps.request<number>(IPC.webcamStartSegment, { index }, START_TIMEOUT_MS);
        } catch (e) {
          if (current === seg) current = null;
          enqueue(seg, () => deps.remove(path)); // pas de fichier vide laissé derrière
          await seg.writes;
          throw e;
        }
      },
      async stopSegment() {
        const seg = current;
        if (!seg) return;
        try {
          await deps.request<void>(IPC.webcamStopSegment, { index: seg.index }, STOP_TIMEOUT_MS);
        } catch (e) {
          deps.log('[bubble] arrêt webcam incomplet, fichier fermé :', e);
        }
        if (current === seg) current = null; // les morceaux tardifs sont ignorés
        await seg.writes;
      },
    },
    onChunk(index, data) {
      const seg = current;
      if (!seg || seg.index !== index) return;
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      enqueue(seg, () => deps.append(seg.path, bytes));
    },
  };
}

export interface BubblePresence {
  setCamera(deviceId: string | null): void;
  /** Le renderer filme avec `deviceId`. */
  ready(deviceId: string): void;
  /** Caméra perdue (piste terminée, ouverture refusée, renderer perdu). */
  lost(): void;
  /** Masque la bulle sans oublier qu'elle était demandée (éditeur ouvert) ; show() met aussi fin à la suspension. */
  setSuspended(on: boolean): void;
  show(): void;
  hide(): void;
}

/**
 * Visibilité de la bulle : affichée seulement si elle est demandée ET que la caméra choisie filme,
 * jamais avec une caméra perdue (image figée à l'écran et dans la vidéo).
 */
export function createBubblePresence(view: { show(): void; hide(): void }): BubblePresence {
  let deviceId: string | null = null;
  let live = false;
  let wanted = false;
  let visible = false;
  let suspended = false;
  const sync = (force = false): void => {
    const target = wanted && live && deviceId !== null && !suspended;
    if (target && (force || !visible)) {
      visible = true;
      view.show();
    } else if (!target && visible) {
      visible = false;
      view.hide();
    }
  };
  return {
    setCamera(id) {
      if (id !== deviceId) live = false; // le renderer (ré)ouvre la caméra puis signale ready
      deviceId = id;
      if (id === null) wanted = false;
      sync();
    },
    ready(id) {
      if (id !== deviceId) return;
      live = true;
      sync();
    },
    lost() {
      live = false;
      sync();
    },
    setSuspended(on) {
      suspended = on;
      sync();
    },
    show() {
      wanted = true;
      suspended = false;
      sync(true);
    },
    hide() {
      wanted = false;
      visible = false;
      view.hide();
    },
  };
}

const fromRect = (r: Electron.Rectangle): Rect => ({ x: r.x, y: r.y, w: r.width, h: r.height });

export function createBubbleWindow(
  initial: { x: number; y: number; size: number },
  onGeometry: (g: { x: number; y: number; size: number }) => void,
  isQuitting: () => boolean,
  initialLook?: BubbleLook,
  initialQuality: BlurQuality = BLUR_QUALITY_DEFAULT,
): BubbleWindow {
  let constraint: Rect | null = null;
  let deviceId: string | null = null;
  let blur = false;
  let blurStrength = BLUR_STRENGTH_DEFAULT;
  let blurQuality: BlurQuality = isBlurQuality(initialQuality) ? initialQuality : BLUR_QUALITY_DEFAULT;
  let concealed = false;
  let recording = false;
  let parked = false;
  let fullHd = false;
  let ignoringMouse = false;
  const lostListeners: (() => void)[] = [];
  let look = parseBubbleLook(initialLook);

  const toRect = (g: BubbleGeometry): Electron.Rectangle => ({ x: g.x, y: g.y, width: bubbleDims(g.size, look.shape).w, height: bubbleDims(g.size, look.shape).h });
  const displayOf = (g: BubbleGeometry): Rect => fromRect(screen.getDisplayMatching(toRect(g)).bounds);
  let geom = constrainBubble(initial, displayOf(initial), look.shape);

  const win = new BrowserWindow({
    ...toRect(geom),
    transparent: true, frame: false, resizable: false, alwaysOnTop: true,
    // Non focusable : déplacer ou redimensionner la bulle ne retire pas le focus à l'application filmée
    // (déplacement suivi par le main, molette et poignée vérifiés sous X11 avec muffin).
    skipTaskbar: true, hasShadow: false, focusable: false, show: false,
    backgroundColor: '#00000000',
    title: 'LoonyRec bulle',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true);
  // Alt+F4 : refusé (la bulle suit le choix de caméra de l'accueil, elle reste telle quelle).
  keepOpenUntilQuit(win, isQuitting);
  lockNavigation(win.webContents);
  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/bubble/index.html`);
  } else {
    void win.loadFile(join(__dirname, '../renderer/bubble/index.html'));
  }

  const presence = createBubblePresence({
    show() {
      if (win.isDestroyed()) return;
      win.showInactive();
      win.setAlwaysOnTop(true, 'screen-saver');
    },
    hide() {
      endDrag();
      if (!win.isDestroyed()) win.hide();
    },
  });

  const apply = (g: BubbleGeometry, force = false): void => {
    if (!force && g.x === geom.x && g.y === geom.y && g.size === geom.size) return;
    geom = g;
    if (!win.isDestroyed()) win.setBounds(toRect(g));
  };
  /** Clics traversants selon la règle partagée (masquée, ou détourée pendant l'enregistrement). */
  const syncMouse = (): void => {
    const on = clickThrough({ concealed, shape: look.shape, recording });
    if (on === ignoringMouse || win.isDestroyed()) return;
    ignoringMouse = on;
    if (on) endDrag();
    win.setIgnoreMouseEvents(on);
  };
  const sendState = (): void => {
    if (win.isDestroyed()) return;
    win.webContents.send(IPC.bubbleSetFullHd, fullHd); // avant la caméra : elle s'ouvre au bon format
    win.webContents.send(IPC.bubbleSetCamera, parked ? null : deviceId);
    win.webContents.send(IPC.bubbleSetBlur, blur);
    win.webContents.send(IPC.bubbleSetBlurStrength, blurStrength);
    win.webContents.send(IPC.bubbleSetBlurQuality, blurQuality);
    win.webContents.send(IPC.bubbleSetConcealed, concealed);
    win.webContents.send(IPC.bubbleSetLook, look);
  };
  win.webContents.on('did-finish-load', sendState);

  const notifyLost = (): void => {
    presence.lost();
    for (const cb of lostListeners) cb();
  };
  win.webContents.on('render-process-gone', notifyLost);

  // Déplacement : le main suit le curseur tant que le bouton est enfoncé.
  let drag: { timer: ReturnType<typeof setInterval>; grab: { x: number; y: number } } | null = null;
  const endDrag = (): void => {
    if (!drag) return;
    clearInterval(drag.timer);
    drag = null;
    onGeometry({ ...geom });
  };
  win.webContents.ipc.on(IPC.bubbleDragStart, (_e, at: { x: number; y: number }) => {
    if (drag) return;
    // Point de prise donné par le renderer (le curseur a pu bouger avant l'arrivée du message).
    const c = screen.getCursorScreenPoint();
    const grab = Number.isFinite(at?.x) && Number.isFinite(at?.y)
      ? { x: at.x, y: at.y }
      : { x: c.x - geom.x, y: c.y - geom.y };
    const timer = setInterval(() => {
      const cursor = screen.getCursorScreenPoint();
      const bounds = constraint ?? fromRect(screen.getDisplayNearestPoint(cursor).bounds);
      apply(dragBubble(cursor, grab, geom.size, bounds, look.shape));
    }, DRAG_TICK_MS);
    drag = { timer, grab };
  });
  win.webContents.ipc.on(IPC.bubbleDragEnd, endDrag);

  // Redimensionnement : molette ou poignée ; onGeometry une fois le geste terminé.
  let settle: ReturnType<typeof setTimeout> | null = null;
  win.webContents.ipc.on(IPC.bubbleResize, (_e, msg: { delta: number }) => {
    if (typeof msg?.delta !== 'number' || !Number.isFinite(msg.delta)) return;
    apply(resizeBubble(geom, msg.delta, constraint ?? displayOf(geom), look.shape));
    if (settle) clearTimeout(settle);
    settle = setTimeout(() => { settle = null; onGeometry({ ...geom }); }, RESIZE_SETTLE_MS);
  });

  const segments = createWebcamSegments({
    request: (channel, payload, timeoutMs) => requestRenderer(win, channel, payload, timeoutMs),
    create: (path) => fs.writeFile(path, new Uint8Array(0)),
    append: (path, data) => fs.appendFile(path, data),
    remove: (path) => fs.rm(path, { force: true }),
    log: (...args) => console.error(...args),
  });
  win.webContents.ipc.on(IPC.webcamChunk, (_e, msg: { index: number; data: unknown }) => {
    const d = msg?.data;
    if (typeof msg?.index !== 'number') return;
    if (d instanceof ArrayBuffer || ArrayBuffer.isView(d)) segments.onChunk(msg.index, d);
  });
  win.webContents.ipc.on(IPC.webcamLost, notifyLost);
  win.webContents.ipc.on(IPC.bubbleCameraReady, (_e, id: unknown) => {
    if (typeof id === 'string' && !parked) presence.ready(id);
  });

  win.on('closed', () => {
    if (drag) clearInterval(drag.timer);
    if (settle) clearTimeout(settle);
  });

  return {
    show: () => presence.show(),
    hide: () => presence.hide(),
    setSuspended: (on) => presence.setSuspended(on),
    setParked(on) {
      if (on === parked) return;
      parked = on;
      if (on) presence.lost(); // masquée ; « ready » la réaffichera une fois la caméra rouverte
      sendState();
    },
    setCamera(id) {
      deviceId = id;
      presence.setCamera(id);
      sendState();
    },
    setBackgroundBlur(on) {
      blur = on;
      sendState();
    },
    setBlurStrength(strength) {
      blurStrength = clampBlurStrength(strength);
      if (!win.isDestroyed()) win.webContents.send(IPC.bubbleSetBlurStrength, blurStrength);
    },
    setBlurQuality(q) {
      if (!isBlurQuality(q) || q === blurQuality) return;
      blurQuality = q;
      if (!win.isDestroyed()) win.webContents.send(IPC.bubbleSetBlurQuality, blurQuality);
    },
    setLook(next) {
      const prev = look.shape;
      look = parseBubbleLook(next);
      if (look.shape !== prev) {
        // Changement de proportions : même plus grand côté, recentrée, puis contenue.
        const a = bubbleDims(geom.size, prev);
        const b = bubbleDims(geom.size, look.shape);
        const g = { ...geom, x: geom.x + Math.round((a.w - b.w) / 2), y: geom.y + Math.round((a.h - b.h) / 2) };
        apply(constrainBubble(g, constraint ?? displayOf(g), look.shape), true);
        onGeometry({ ...geom });
      }
      syncMouse();
      if (!win.isDestroyed()) win.webContents.send(IPC.bubbleSetLook, look);
    },
    setConcealed(on) {
      if (on === concealed) return;
      concealed = on;
      if (on) endDrag();
      // Pas de win.hide() : une fenêtre cachée cesserait de produire les images de la webcam.
      syncMouse();
      if (!win.isDestroyed()) win.webContents.send(IPC.bubbleSetConcealed, on);
    },
    setRecording(active) {
      if (active === recording) return;
      recording = active;
      syncMouse();
    },
    setFullHd(on) {
      if (on === fullHd) return;
      fullHd = on;
      if (!win.isDestroyed()) win.webContents.send(IPC.bubbleSetFullHd, on);
    },
    setConstraint(rect) {
      constraint = rect;
      apply(constrainBubble(geom, rect ?? displayOf(geom), look.shape));
    },
    getGeometry: () => ({ ...geom }),
    webcam: segments.webcam,
    onCameraLost(cb) { lostListeners.push(cb); },
  };
}
