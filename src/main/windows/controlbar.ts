import { join } from 'node:path';
import { BrowserWindow } from 'electron';
import { IPC } from '../../shared/ipc';
import { BAR_SIZE, discreetBarPosition, DISCREET_BAR_SIZE, type BarButton, type BarView } from '../../shared/recording-ui';
import type { Rect, RecState } from '../../shared/types';
import { keepOpenUntilQuit, lockNavigation } from './guards';

export interface ControlBar {
  showAt(p: { x: number; y: number } | 'discreet', capture: Rect | null): void;
  hide(): void;
  setState(s: RecState, elapsedMs: number): void;
  onAction(cb: (button: BarButton) => void): void;
}

const BUTTONS: BarButton[] = ['pauseResume', 'blur', 'stop'];

/** Barre de commandes flottante (300×48, ou 132×32 en variante discrète), sans bordure, toujours au premier plan. */
export function createControlBar(isQuitting: () => boolean): ControlBar {
  const win = new BrowserWindow({
    width: BAR_SIZE.w, height: BAR_SIZE.h,
    transparent: true, frame: false, resizable: false, movable: false, minimizable: false,
    maximizable: false, fullscreenable: false, alwaysOnTop: true, skipTaskbar: true,
    // Non focusable : un clic sur un bouton ne retire pas le focus clavier à l'application filmée (vérifié sous X11).
    hasShadow: false, focusable: false, show: false,
    backgroundColor: '#00000000',
    title: 'my-loom barre',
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

  let view: BarView = { state: 'idle', elapsedMs: 0, compact: false };
  const send = (): void => {
    if (!win.isDestroyed()) win.webContents.send(IPC.controlbarView, view);
  };
  win.webContents.on('did-finish-load', send);

  const listeners: Array<(b: BarButton) => void> = [];
  win.webContents.ipc.on(IPC.controlbarAction, (_e, b: unknown) => {
    if (!BUTTONS.includes(b as BarButton)) return;
    for (const cb of listeners) cb(b as BarButton);
  });

  return {
    showAt(p, capture) {
      if (win.isDestroyed()) return;
      const compact = p === 'discreet';
      const size = compact ? DISCREET_BAR_SIZE : BAR_SIZE;
      const pos = compact ? (capture ? discreetBarPosition(capture) : { x: 0, y: 0 }) : p;
      win.setBounds({ x: pos.x, y: pos.y, width: size.w, height: size.h });
      view = { ...view, compact };
      send();
      win.showInactive();
      win.setAlwaysOnTop(true, 'screen-saver');
    },
    hide() {
      if (!win.isDestroyed()) win.hide();
    },
    setState(state, elapsedMs) {
      view = { ...view, state, elapsedMs };
      send();
    },
    onAction(cb) { listeners.push(cb); },
  };
}
