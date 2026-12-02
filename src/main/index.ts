import { join } from 'node:path';
import { app, BrowserWindow, globalShortcut, screen, session } from 'electron';
import type { Rect, Shortcuts } from '../shared/types';
import { SessionStore } from './session/store';
import { loadSettings, saveSettings } from './settings';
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

/** Raccourcis que le système refuse : l'inscription est testée puis annulée (le vrai câblage arrive avec la Task 12). */
function refusedShortcuts(s: Shortcuts): Array<keyof Shortcuts> {
  return (Object.keys(s) as Array<keyof Shortcuts>).filter((k) => {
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
  const settings = await loadSettings(settingsFile, desktopDir);
  const store = new SessionStore(join(app.getPath('userData'), 'sessions'));

  const bubble = createBubbleWindow(settings.last.bubble, (g) => {
    void loadSettings(settingsFile, desktopDir)
      .then((s) => saveSettings(settingsFile, { ...s, last: { ...s.last, bubble: g } }))
      .catch((e: unknown) => console.error('[bulle] enregistrement de la position :', e));
  });
  const overlay = createOverlayWindow(toDisplayInfos(screen.getAllDisplays()));
  let zones: Rect[] = [];

  // Stubs jusqu'à la Task 12 (contrôleur d'enregistrement).
  const home = createHomeWindow({
    settingsFile, desktopDir, bubble, overlay, store,
    zones: { get: () => zones, set: (z) => { zones = z; } },
    checkShortcuts: refusedShortcuts,
    startRecording: async (cfg) => { console.info('[stub] startRecording', { ...cfg, zone: cfg.zone }); },
    finalizeSession: async (id) => { console.info('[stub] finalizeSession', id); },
  });
  home.window.on('closed', () => app.quit());
  if (!app.isPackaged && process.env['MYLOOM_DEV_BUBBLE'] === '1') void startBubbleDevPreview();
});

app.on('window-all-closed', () => app.quit());
