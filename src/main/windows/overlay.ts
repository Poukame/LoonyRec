import { join } from 'node:path';
import { BrowserWindow, globalShortcut, screen } from 'electron';
import { intersect, isDrawableZone, pageToScreen, screenToPage, unionRect } from '../../shared/geometry';
import { IPC, type OverlayView } from '../../shared/ipc';
import type { DisplayInfo, Rect } from '../../shared/types';
import { keepOpenUntilQuit, lockNavigation } from './guards';

export interface OverlayWindow {
  selectRegion(): Promise<Rect | null>;               // null = Échap
  editBlur(zones: Rect[]): Promise<Rect[]>;           // renvoie les zones à la fin (« Terminé » ou Échap)
  showFrames(zones: Rect[]): void;                    // cadres pointillés, clics traversants
  countdown(target: Rect | null): Promise<boolean>;   // 3-2-1 centré sur target (ou écran principal) ; false si Échap
  hide(): void;
  /** Sélection de zone ou édition Blur ouverte (l'overlay capture souris et clavier). */
  isInteractive(): boolean;
  /** Termine le mode en cours avec sa valeur neutre (comme Échap) ; les cadres restent affichés. */
  cancelActive(): void;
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
  bounds: Rect;                                    // rectangle de la fenêtre (union des écrans), coordonnées écran
  send(view: OverlayView): void;
  present(p: Presentation): void;
  /** Recharge la page après la perte du renderer ; true une fois prête à recevoir une vue. */
  reload(): Promise<boolean>;
  displayUnderCursor(): Rect;
  primaryDisplay(): Rect;
  escapeKey: { register(onEscape: () => void): void; unregister(): void };
  timers: Timers;
}

export interface OverlayCore extends OverlayWindow {
  onSelected(msg: unknown): void;                  // { seq, rect } du renderer
  onBlurDone(msg: unknown): void;                  // { seq, zones } du renderer
  rendererGone(): void;                            // renderer perdu : valeur neutre, fenêtre masquée, rechargement au prochain appel
  dispose(): void;                                 // fenêtre fermée : tout appel se résout aussitôt avec sa valeur neutre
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
  let disposed = false;
  let rendererLost = false;
  let reloading: Promise<boolean> | null = null;
  const origin = { x: deps.bounds.x, y: deps.bounds.y };
  const toPage = (r: Rect): Rect => screenToPage(r, origin);

  /** Réponse du renderer (page) → rectangle écran limité à la fenêtre ; null si invalide ou < 8×8. */
  const toScreenZone = (v: unknown): Rect | null => {
    const r = parseRect(v);
    const clipped = r && intersect(pageToScreen(r, origin), deps.bounds);
    return clipped && isDrawableZone(clipped) ? clipped : null;
  };

  /** Exécute `ready` dès que le renderer peut recevoir une vue (après rechargement s'il a été perdu). */
  const whenRenderer = (ready: () => void, failed: () => void): void => {
    if (!rendererLost) { ready(); return; }
    reloading ??= deps.reload().catch(() => false).then((ok) => {
      reloading = null;
      if (ok) rendererLost = false;
      return ok;
    });
    void reloading.then((ok) => (ok && !disposed ? ready() : failed()));
  };

  /** Termine le mode en cours avec sa valeur neutre (Échap / zones d'origine / annulé). */
  const endActive = (): void => {
    const a = active;
    active = null;
    if (!a) return;
    if (a.kind === 'select') a.resolve(null);
    else if (a.kind === 'blur') a.resolve(a.initial);
    else a.cancel();
  };

  const sendHidden = (): void => {
    seq++;
    deps.send({ mode: 'hidden', seq });
    deps.present('hidden');
  };

  const showPassive = (): void => {
    if (disposed) return;
    if (frames.length === 0 || rendererLost) {
      sendHidden();
      // Page à recharger avant d'afficher des cadres : jamais de fenêtre visible sur une page morte.
      if (frames.length > 0) whenRenderer(() => { if (!active) showPassive(); }, () => {});
      return;
    }
    seq++;
    deps.send({ mode: 'frames', seq, zones: frames.map(toPage) });
    deps.present('passive');
  };

  /** Démarre un mode interactif : enregistré tout de suite (hide/rendererGone le résolvent), affiché quand la page est prête. */
  const startInteractive = <T>(make: (s: number, resolve: (v: T) => void) => Active, view: (s: number) => OverlayView, neutral: T): Promise<T> => {
    endActive();
    if (disposed) return Promise.resolve(neutral);
    const s = ++seq;
    return new Promise<T>((resolve) => {
      const entry = make(s, resolve);
      active = entry;
      whenRenderer(() => {
        if (active !== entry) return;
        deps.send(view(s));
        deps.present('interactive');
      }, () => {
        if (active !== entry) return;
        active = null;
        resolve(neutral);
      });
    });
  };

  const hide = (): void => {
    endActive();
    if (disposed) return;
    sendHidden();
  };

  return {
    selectRegion() {
      return startInteractive<Rect | null>(
        (s, resolve) => ({ kind: 'select', seq: s, resolve }),
        (s) => ({ mode: 'select', seq: s }),
        null
      );
    },

    editBlur(zones) {
      const initial = zones.map((z) => ({ ...z }));
      return startInteractive<Rect[]>(
        (s, resolve) => ({ kind: 'blur', seq: s, initial, resolve }),
        (s) => ({ mode: 'blur', seq: s, zones: copyZones(zones).map(toPage), banner: toPage(deps.displayUnderCursor()) }),
        initial
      );
    },

    showFrames(zones) {
      frames = copyZones(zones);
      if (!active) showPassive();
      // Pendant un mode interactif ou le compte à rebours, les cadres sont mémorisés pour la suite.
    },

    countdown(target) {
      endActive();
      if (disposed) return Promise.resolve(false);
      const area = target ?? deps.primaryDisplay();
      const center = toPage({ x: Math.round(area.x + area.w / 2), y: Math.round(area.y + area.h / 2), w: 0, h: 0 });
      const s = ++seq;
      return new Promise<boolean>((resolve) => {
        let c: ReturnType<typeof createCountdown> | null = null;
        let escapeHeld = false;
        const releaseEscape = (): void => {
          if (escapeHeld) deps.escapeKey.unregister();
          escapeHeld = false;
        };
        // Reste le mode actif jusqu'à la résolution (y compris les 150 ms après le dernier chiffre),
        // pour que hide()/rendererGone() pendant ce délai donnent false.
        const entry: Active = {
          kind: 'countdown', seq: s,
          cancel() {
            releaseEscape();
            if (active === entry) active = null;
            if (c) c.cancel();
            else resolve(false);
          },
        };
        active = entry;
        whenRenderer(() => {
          if (active !== entry) return;
          escapeHeld = true;
          deps.escapeKey.register(() => {
            if (active !== entry) return;
            entry.cancel();
            showPassive();
          });
          c = createCountdown({
            digit(n) {
              deps.send({ mode: 'countdown', seq: s, zones: frames.map(toPage), digit: n, center: { x: center.x, y: center.y } });
              deps.present('passive');
            },
            finish() {
              releaseEscape();
              showPassive(); // chiffre retiré de l'écran avant la résolution
            },
          }, deps.timers);
          void c.done.then((go) => {
            if (go && active === entry) {
              active = null;
              showPassive(); // cadres éventuellement modifiés pendant le délai
            }
            resolve(go);
          });
        }, () => {
          if (active !== entry) return;
          active = null;
          resolve(false);
        });
      });
    },

    hide,

    isInteractive: () => active !== null && active.kind !== 'countdown',

    cancelActive() {
      if (!active) return;
      endActive();
      showPassive();
    },

    onSelected(msg) {
      const a = active;
      if (!a || a.kind !== 'select' || typeof msg !== 'object' || msg === null) return;
      const { seq: s, rect } = msg as { seq?: unknown; rect?: unknown };
      if (s !== a.seq) return;
      let result: Rect | null = null;
      if (rect !== null) {
        result = toScreenZone(rect);
        if (!result) return; // réponse invalide ou < 8×8 dans la fenêtre : on attend une vraie sélection ou Échap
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
      const result = zones.map(toScreenZone).filter((r): r is Rect => r !== null);
      active = null;
      showPassive();
      a.resolve(result);
    },

    rendererGone() {
      if (disposed) return;
      rendererLost = true;
      hide(); // la fenêtre ne doit pas rester visible (et capturer la souris) sur une page morte
    },

    dispose() {
      disposed = true;
      endActive();
    },
  };
}

const ESCAPE = 'Escape';
const RELOAD_TIMEOUT_MS = 10_000;

export function createOverlayWindow(displays: DisplayInfo[], isQuitting: () => boolean): OverlayWindow {
  const bounds = unionRect(displays.map((d) => d.bounds));
  const winBounds = { x: bounds.x, y: bounds.y, width: bounds.w, height: bounds.h };

  const win = new BrowserWindow({
    ...winBounds,
    transparent: true, frame: false, resizable: false, movable: false, minimizable: false,
    maximizable: false, fullscreenable: false, alwaysOnTop: true, skipTaskbar: true,
    hasShadow: false, focusable: true, show: false, enableLargerThanScreen: true,
    backgroundColor: '#00000000',
    title: 'LoonyRec overlay',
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
  const load = (): Promise<void> => (process.env['ELECTRON_RENDERER_URL']
    ? win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/overlay/index.html`)
    : win.loadFile(join(__dirname, '../renderer/overlay/index.html')));
  load().catch((e: unknown) => console.error('[overlay] chargement de la page :', e));

  /** Recharge la page après la perte du renderer ; false si le chargement échoue ou dépasse RELOAD_TIMEOUT_MS. */
  const reload = (): Promise<boolean> => {
    if (win.isDestroyed()) return Promise.resolve(false);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>((r) => { timer = setTimeout(() => r(false), RELOAD_TIMEOUT_MS); });
    const loaded = load().then(() => true, (e: unknown) => {
      console.error('[overlay] rechargement de la page :', e);
      return false;
    });
    return Promise.race([loaded, timeout]).then((ok) => {
      clearTimeout(timer);
      return ok && !win.isDestroyed();
    });
  };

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
    bounds,
    send(view) {
      lastView = view;
      if (!win.isDestroyed()) win.webContents.send(IPC.overlayView, view);
    },
    present,
    reload,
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
    core.rendererGone();
  });
  // Alt+F4 pendant une sélection ou une édition Blur : même effet qu'Échap ; la fenêtre reste.
  keepOpenUntilQuit(win, isQuitting, () => core.cancelActive());
  lockNavigation(win.webContents);
  win.on('closed', () => core.dispose());

  return {
    selectRegion: () => core.selectRegion(),
    editBlur: (zones) => core.editBlur(zones),
    showFrames: (zones) => core.showFrames(zones),
    countdown: (target) => core.countdown(target),
    hide: () => core.hide(),
    isInteractive: () => core.isInteractive(),
    cancelActive: () => core.cancelActive(),
  };
}
