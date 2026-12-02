import { join } from 'node:path';
import { app, BrowserWindow, globalShortcut, screen, session } from 'electron';
import type { Rect, Shortcuts } from '../shared/types';
import { SessionStore } from './session/store';
import { createSettingsService } from './settings-service';
import { createBubbleWindow, type BubbleWindow } from './windows/bubble';
import { createHomeWindow, toDisplayInfos } from './windows/home';
import { createOverlayWindow } from './windows/overlay';

// Développement/tests (jamais dans l'appli empaquetée) : caméra et micro factices de Chromium, sans invite.
if (!app.isPackaged && process.env['MYLOOM_FAKE_MEDIA'] === '1') {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream', 'fps=30');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
}

/**
 * Aperçu provisoire de la bulle (MYLOOM_DEV_BUBBLE=1, MYLOOM_DEV_BLUR=1 pour le flou) avec la
 * première caméra trouvée. Le câblage réel (réglages, contrôleur) arrive avec la Task 12.
 */
async function startBubbleDevPreview(): Promise<BubbleWindow> {
  const bubble = createBubbleWindow({ x: 1600, y: 760, size: 220 }, (g) => console.info('[dev] bulle :', g));
  const probe = BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'my-loom bulle');
  if (probe) {
    await new Promise<void>((r) => (probe.webContents.isLoading() ? probe.webContents.once('did-finish-load', () => r()) : r()));
    const id = (await probe.webContents.executeJavaScript(
      "navigator.mediaDevices.enumerateDevices().then((d) => d.find((x) => x.kind === 'videoinput')?.deviceId ?? null)"
    )) as string | null;
    bubble.setBackgroundBlur(process.env['MYLOOM_DEV_BLUR'] === '1');
    bubble.setCamera(id);
  }
  bubble.onCameraLost(() => console.warn('[dev] caméra perdue'));
  bubble.show();
  return bubble;
}

/**
 * Parmi `keys`, les raccourcis que le système refuse. Seuls les accélérateurs modifiés sont sondés
 * (inscription puis retrait) ; un accélérateur déjà inscrit par l'application n'est jamais touché.
 */
function refusedShortcuts(s: Shortcuts, keys: Array<keyof Shortcuts>): Array<keyof Shortcuts> {
  return keys.filter((k) => {
    if (globalShortcut.isRegistered(s[k])) return false;
    try {
      const ok = globalShortcut.register(s[k], () => undefined);
      if (ok) globalShortcut.unregister(s[k]);
      return !ok;
    } catch {
      return true;
    }
  });
}

app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'media');
  });
  const settingsFile = join(app.getPath('userData'), 'settings.json');
  const desktopDir = app.getPath('desktop');
  const settingsService = createSettingsService(settingsFile, desktopDir);
  const settings = await settingsService.get();
  const store = new SessionStore(join(app.getPath('userData'), 'sessions'));

  const bubble = createBubbleWindow(settings.last.bubble, (g) => {
    // Seul écrivain de last.bubble, sur la même file que les enregistrements de l'accueil.
    settingsService.update((cur) => ({ ...cur, last: { ...cur.last, bubble: g } }))
      .catch((e: unknown) => console.error('[bulle] enregistrement de la position :', e));
  });
  const overlay = createOverlayWindow(toDisplayInfos(screen.getAllDisplays()));
  let zones: Rect[] = [];

  // Stubs jusqu'à la Task 12 (contrôleur d'enregistrement).
  const home = createHomeWindow({
    settings: settingsService, bubble, overlay, store,
    zones: { get: () => zones, set: (z) => { zones = z; } },
    checkShortcuts: refusedShortcuts,
    isActiveSession: () => false,   // Task 12 : id de la session en cours d'enregistrement
    startRecording: async (cfg) => { console.info('[stub] startRecording', { ...cfg, zone: cfg.zone }); },
    finalizeSession: async (id) => { console.info('[stub] finalizeSession', id); },
  });
  home.window.on('closed', () => app.quit());
  if (!app.isPackaged && process.env['MYLOOM_DEV_BUBBLE'] === '1') void startBubbleDevPreview();
});

app.on('window-all-closed', () => app.quit());
