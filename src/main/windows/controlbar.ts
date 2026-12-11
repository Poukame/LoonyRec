import { join } from 'node:path';
import { BrowserWindow, screen } from 'electron';
import { dragRect } from '../../shared/geometry';
import { IPC } from '../../shared/ipc';
import { BAR_SIZE, discreetBarPosition, DISCREET_BAR_SIZE, type BarButton, type BarView, type BubbleView } from '../../shared/recording-ui';
import type { Rect, RecState } from '../../shared/types';
import { keepOpenUntilQuit, lockNavigation } from './guards';

export interface ControlBar {
  showAt(p: { x: number; y: number } | 'discreet', capture: Rect | null): void;
  hide(): void;
  setState(s: RecState, elapsedMs: number): void;
  setBubble(b: BubbleView): void;
  onAction(cb: (button: BarButton) => void): void;
}

const BUTTONS: BarButton[] = ['pauseResume', 'blur', 'stop', 'camera', 'cancel'];
const DRAG_TICK_MS = 16; // ≈ 60 Hz

/** Barre de commandes flottante (BAR_SIZE, ou DISCREET_BAR_SIZE en variante discrète), sans bordure, toujours au premier plan. */
export function createControlBar(isQuitting: () => boolean): ControlBar {
  const win = new BrowserWindow({
    width: BAR_SIZE.w, height: BAR_SIZE.h,
    transparent: true, frame: false, resizable: false, movable: false, minimizable: false,
    maximizable: false, fullscreenable: false, alwaysOnTop: true, skipTaskbar: true,
    // Non focusable : un clic sur un bouton ne retire pas le focus clavier à l'application filmée (vérifié sous X11).
    // Déplacée par glissé (géré par le main : une fenêtre non focusable ne peut pas utiliser -webkit-app-region).
    hasShadow: false, focusable: false, show: false,
    backgroundColor: '#00000000',
    title: 'LoonyRec barre',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true);
  // Fermée par le gestionnaire de fenêtres : refusé (elle n'est affichée que pendant un enregistrement).
  keepOpenUntilQuit(win, isQuitting);
  lockNavigation(win.webContents);
  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/controlbar/index.html`);
  } else {
    void win.loadFile(join(__dirname, '../renderer/controlbar/index.html'));
  }

  let view: BarView = { state: 'idle', elapsedMs: 0, compact: false, bubble: 'none' };
  const send = (): void => {
    if (!win.isDestroyed()) win.webContents.send(IPC.controlbarView, view);
  };
  win.webContents.on('did-finish-load', send);

  const listeners: Array<(b: BarButton) => void> = [];
  win.webContents.ipc.on(IPC.controlbarAction, (_e, b: unknown) => {
    if (!BUTTONS.includes(b as BarButton)) return;
    for (const cb of listeners) cb(b as BarButton);
  });

  // Glissé : le main suit le curseur tant que le bouton est enfoncé ; la position choisie est
  // réutilisée pour les enregistrements suivants (jusqu'à la fermeture de l'appli).
  let userPos: { compact: boolean; x: number; y: number } | null = null;
  let drag: ReturnType<typeof setInterval> | null = null;
  const endDrag = (): void => {
    if (!drag) return;
    clearInterval(drag);
    drag = null;
    if (win.isDestroyed()) return;
    const b = win.getBounds();
    userPos = { compact: view.compact, x: b.x, y: b.y };
  };
  win.webContents.ipc.on(IPC.controlbarDragStart, (_e, at: { x: number; y: number }) => {
    if (drag || win.isDestroyed()) return;
    const b = win.getBounds();
    const c = screen.getCursorScreenPoint();
    const grab = Number.isFinite(at?.x) && Number.isFinite(at?.y) ? { x: at.x, y: at.y } : { x: c.x - b.x, y: c.y - b.y };
    drag = setInterval(() => {
      if (win.isDestroyed()) { endDrag(); return; }
      const cursor = screen.getCursorScreenPoint();
      const d = screen.getDisplayNearestPoint(cursor).bounds;
      const size = win.getBounds();
      const pos = dragRect(cursor, grab, { w: size.width, h: size.height }, { x: d.x, y: d.y, w: d.width, h: d.height });
      win.setPosition(pos.x, pos.y);
    }, DRAG_TICK_MS);
  });
  win.webContents.ipc.on(IPC.controlbarDragEnd, endDrag);

  const onSomeDisplay = (x: number, y: number): boolean =>
    screen.getAllDisplays().some(({ bounds: d }) => x >= d.x && y >= d.y && x < d.x + d.width && y < d.y + d.height);

  return {
    showAt(p, capture) {
      if (win.isDestroyed()) return;
      const compact = p === 'discreet';
      const size = compact ? DISCREET_BAR_SIZE : BAR_SIZE;
      const placed = compact ? (capture ? discreetBarPosition(capture) : { x: 0, y: 0 }) : p;
      const pos = userPos && userPos.compact === compact && onSomeDisplay(userPos.x, userPos.y) ? userPos : placed;
      win.setBounds({ x: pos.x, y: pos.y, width: size.w, height: size.h });
      view = { ...view, compact };
      send();
      win.showInactive();
      win.setAlwaysOnTop(true, 'screen-saver');
    },
    hide() {
      endDrag();
      if (!win.isDestroyed()) win.hide();
    },
    setState(state, elapsedMs) {
      view = { ...view, state, elapsedMs };
      send();
    },
    setBubble(bubble) {
      if (bubble === view.bubble) return;
      view = { ...view, bubble };
      send();
    },
    onAction(cb) { listeners.push(cb); },
  };
}
