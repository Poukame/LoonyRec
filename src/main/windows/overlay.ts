import { join } from 'node:path';
import { BrowserWindow, globalShortcut, screen } from 'electron';
import { isDrawableZone, pageToScreen, screenToPage, unionRect, type Point } from '../../shared/geometry';
import { IPC, type OverlayView } from '../../shared/ipc';
import type { DisplayInfo, Rect } from '../../shared/types';

export interface OverlayWindow {
  selectRegion(): Promise<Rect | null>;               // null = Échap
  editBlur(zones: Rect[]): Promise<Rect[]>;           // renvoie les zones à la fin (« Terminé » ou Échap)
  showFrames(zones: Rect[]): void;                    // cadres pointillés, clics traversants
  countdown(target: Rect | null): Promise<boolean>;   // 3-2-1 centré sur target (ou écran principal) ; false si Échap
  hide(): void;
}

export const COUNTDOWN_FROM = 3;
export const COUNTDOWN_STEP_MS = 1000;
/** Délai entre la disparition du dernier chiffre et la résolution : le chiffre ne doit pas être capturé. */
export const COUNTDOWN_SETTLE_MS = 150;

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/**
 * Séquence 3-2-1 : `digit(n)` à 0, 1 et 2 s, `finish()` (chiffre retiré) à 3 s, puis `done` se résout
 * à `true` COUNTDOWN_SETTLE_MS plus tard. `cancel()` arrête tout et résout `false` (sans effet après la fin).
 */
export function createCountdown(steps: { digit(n: number): void; finish(): void }, timers: Timers): { done: Promise<boolean>; cancel(): void } {
  let handle: unknown = null;
  let settle!: (go: boolean) => void;
  let settled = false;
  const done = new Promise<boolean>((r) => { settle = r; });
  const end = (go: boolean): void => {
    if (settled) return;
    settled = true;
    if (handle !== null) timers.clearTimeout(handle);
    handle = null;
    settle(go);
  };
  const at = (n: number): void => {
    if (n > 0) {
      steps.digit(n);
      handle = timers.setTimeout(() => at(n - 1), COUNTDOWN_STEP_MS);
    } else {
      steps.finish();
      handle = timers.setTimeout(() => { handle = null; end(true); }, COUNTDOWN_SETTLE_MS);
    }
  };
  at(COUNTDOWN_FROM);
  return { done, cancel: () => end(false) };
}

/** hidden : fenêtre masquée ; passive : visible, clics traversants, sans focus ; interactive : souris + clavier. */
export type Presentation = 'hidden' | 'passive' | 'interactive';

export interface OverlayCoreDeps {
  origin: Point;                                   // coin haut-gauche de la fenêtre, en coordonnées écran
  send(view: OverlayView): void;
  present(p: Presentation): void;
  displayUnderCursor(): Rect;
  primaryDisplay(): Rect;
  escapeKey: { register(onEscape: () => void): void; unregister(): void };
  timers: Timers;
}

export interface OverlayCore extends OverlayWindow {
  onSelected(msg: unknown): void;                  // { seq, rect } du renderer
  onBlurDone(msg: unknown): void;                  // { seq, zones } du renderer
  abort(): void;                                   // renderer perdu / fenêtre fermée : rien ne reste en attente
}

type Active =
  | { kind: 'select'; seq: number; resolve(r: Rect | null): void }
  | { kind: 'blur'; seq: number; initial: Rect[]; resolve(z: Rect[]): void }
  | { kind: 'countdown'; seq: number; cancel(): void };

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Rectangle venu du renderer : nombres finis, arrondis au pixel ; null si invalide. */
function parseRect(v: unknown): Rect | null {
  if (typeof v !== 'object' || v === null) return null;
  const { x, y, w, h } = v as Record<string, unknown>;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(w) || !isFiniteNumber(h)) return null;
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

const copyZones = (zones: Rect[]): Rect[] => zones.filter(isDrawableZone).map((z) => ({ ...z }));

/** Logique de l'overlay, sans Electron : modes, réponses du renderer, coordonnées page ↔ écran. */
export function createOverlayCore(deps: OverlayCoreDeps): OverlayCore {
  let frames: Rect[] = [];      // coordonnées écran
  let active: Active | null = null;
  let seq = 0;
  const toPage = (r: Rect): Rect => screenToPage(r, deps.origin);
  const toScreen = (r: Rect): Rect => pageToScreen(r, deps.origin);

  /** Termine le mode en cours avec sa valeur neutre (Échap / zones d'origine / annulé). */
  const endActive = (): void => {
    const a = active;
    active = null;
    if (!a) return;
    if (a.kind === 'select') a.resolve(null);
    else if (a.kind === 'blur') a.resolve(a.initial);
    else a.cancel();
  };

  const showPassive = (): void => {
    seq++;
    if (frames.length > 0) {
      deps.send({ mode: 'frames', seq, zones: frames.map(toPage) });
      deps.present('passive');
    } else {
      deps.send({ mode: 'hidden', seq });
      deps.present('hidden');
    }
  };

  const hide = (): void => {
    endActive();
    seq++;
    deps.send({ mode: 'hidden', seq });
    deps.present('hidden');
  };

  return {
    selectRegion() {
      endActive();
      const s = ++seq;
      return new Promise<Rect | null>((resolve) => {
        active = { kind: 'select', seq: s, resolve };
        deps.send({ mode: 'select', seq: s });
        deps.present('interactive');
      });
    },

    editBlur(zones) {
      endActive();
      const s = ++seq;
      const initial = zones.map((z) => ({ ...z }));
      return new Promise<Rect[]>((resolve) => {
        active = { kind: 'blur', seq: s, initial, resolve };
        deps.send({ mode: 'blur', seq: s, zones: copyZones(zones).map(toPage), banner: toPage(deps.displayUnderCursor()) });
        deps.present('interactive');
      });
    },

    showFrames(zones) {
      frames = copyZones(zones);
      if (!active) showPassive();
      // Pendant un mode interactif ou le compte à rebours, les cadres sont mémorisés pour la suite.
    },

    countdown(target) {
      endActive();
      const area = target ?? deps.primaryDisplay();
      const center = toPage({ x: Math.round(area.x + area.w / 2), y: Math.round(area.y + area.h / 2), w: 0, h: 0 });
      const s = ++seq;
      let entry: Extract<Active, { kind: 'countdown' }> | null = null;
      const leave = (): void => {
        deps.escapeKey.unregister();
        if (active === entry) active = null;
      };
      const c = createCountdown({
        digit(n) {
          deps.send({ mode: 'countdown', seq: s, zones: frames.map(toPage), digit: n, center: { x: center.x, y: center.y } });
          deps.present('passive');
        },
        finish() {
          leave();
          showPassive(); // chiffre retiré de l'écran avant la résolution
        },
      }, deps.timers);
      entry = {
        kind: 'countdown', seq: s,
        cancel() { leave(); c.cancel(); },
      };
      active = entry;
      deps.escapeKey.register(() => {
        if (active !== entry) return;
        entry!.cancel();
        showPassive();
      });
      return c.done;
    },

    hide,

    onSelected(msg) {
      const a = active;
      if (!a || a.kind !== 'select' || typeof msg !== 'object' || msg === null) return;
      const { seq: s, rect } = msg as { seq?: unknown; rect?: unknown };
      if (s !== a.seq) return;
      let result: Rect | null = null;
      if (rect !== null) {
        const r = parseRect(rect);
        if (!r || !isDrawableZone(r)) return; // réponse invalide : on attend une vraie sélection ou Échap
        result = toScreen(r);
      }
      active = null;
      showPassive();
      a.resolve(result);
    },

    onBlurDone(msg) {
      const a = active;
      if (!a || a.kind !== 'blur' || typeof msg !== 'object' || msg === null) return;
      const { seq: s, zones } = msg as { seq?: unknown; zones?: unknown };
      if (s !== a.seq || !Array.isArray(zones)) return;
      const result = zones.map(parseRect).filter((r): r is Rect => r !== null && isDrawableZone(r)).map(toScreen);
      active = null;
      showPassive();
      a.resolve(result);
    },

    abort() {
      endActive();
    },
  };
}

const ESCAPE = 'Escape';

export function createOverlayWindow(displays: DisplayInfo[]): OverlayWindow {
  const bounds = unionRect(displays.map((d) => d.bounds));
  const winBounds = { x: bounds.x, y: bounds.y, width: bounds.w, height: bounds.h };

  const win = new BrowserWindow({
    ...winBounds,
    transparent: true, frame: false, resizable: false, movable: false, minimizable: false,
    maximizable: false, fullscreenable: false, alwaysOnTop: true, skipTaskbar: true,
    hasShadow: false, focusable: true, show: false, enableLargerThanScreen: true,
    backgroundColor: '#00000000',
    title: 'my-loom overlay',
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
  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/overlay/index.html`);
  } else {
    void win.loadFile(join(__dirname, '../renderer/overlay/index.html'));
  }

  // La dernière vue est renvoyée au chargement (un envoi avant la fin du chargement est perdu).
  let lastView: OverlayView = { mode: 'hidden', seq: 0 };
  win.webContents.on('did-finish-load', () => {
    if (!win.isDestroyed()) win.webContents.send(IPC.overlayView, lastView);
  });

  let shown: Presentation = 'hidden';
  const present = (p: Presentation): void => {
    if (win.isDestroyed()) return;
    if (p === 'hidden') {
      win.hide();
    } else if (p === 'passive') {
      win.setIgnoreMouseEvents(true);
      // Masquer puis réafficher sans activer rend le focus clavier à l'application précédente.
      if (shown === 'interactive') win.hide();
      if (!win.isVisible()) win.showInactive();
    } else {
      win.setIgnoreMouseEvents(false);
      win.show();
      win.focus();
    }
    if (p !== 'hidden') {
      win.setBounds(winBounds);
      win.setAlwaysOnTop(true, 'screen-saver');
    }
    shown = p;
  };

  let escapeRegistered = false;
  const core = createOverlayCore({
    origin: { x: bounds.x, y: bounds.y },
    send(view) {
      lastView = view;
      if (!win.isDestroyed()) win.webContents.send(IPC.overlayView, view);
    },
    present,
    displayUnderCursor: () => {
      const b = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds;
      return { x: b.x, y: b.y, w: b.width, h: b.height };
    },
    primaryDisplay: () => {
      const b = screen.getPrimaryDisplay().bounds;
      return { x: b.x, y: b.y, w: b.width, h: b.height };
    },
    escapeKey: {
      // Raccourci global : le compte à rebours ne prend pas le focus de l'application à enregistrer.
      register(onEscape) {
        if (escapeRegistered) return;
        escapeRegistered = globalShortcut.register(ESCAPE, onEscape);
        if (!escapeRegistered) console.warn('[overlay] Échap indisponible pendant le compte à rebours (raccourci déjà pris)');
      },
      unregister() {
        if (!escapeRegistered) return;
        globalShortcut.unregister(ESCAPE);
        escapeRegistered = false;
      },
    },
    timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) },
  });

  win.webContents.ipc.on(IPC.overlaySelected, (_e, msg: unknown) => core.onSelected(msg));
  win.webContents.ipc.on(IPC.overlayBlurDone, (_e, msg: unknown) => core.onBlurDone(msg));
  win.webContents.on('render-process-gone', () => {
    console.error('[overlay] processus de rendu perdu');
    core.abort();
  });
  win.on('closed', () => core.abort());

  return {
    selectRegion: () => core.selectRegion(),
    editBlur: (zones) => core.editBlur(zones),
    showFrames: (zones) => core.showFrames(zones),
    countdown: (target) => core.countdown(target),
    hide: () => core.hide(),
  };
}
