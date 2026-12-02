import { join } from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { createBubbleWindow, type BubbleWindow } from './windows/bubble';

// Développement/tests (jamais dans l'appli empaquetée) : caméra et micro factices de Chromium, sans invite.
if (!app.isPackaged && process.env['MYLOOM_FAKE_MEDIA'] === '1') {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream', 'fps=30');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
}

function createHomeWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 420,
    height: 640,
    title: 'my-loom',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  if (process.env['ELECTRON_RENDERER_URL']) {
    void win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/home/index.html`);
  } else {
    void win.loadFile(join(__dirname, '../renderer/home/index.html'));
  }
  return win;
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

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'media');
  });
  createHomeWindow();
  if (!app.isPackaged && process.env['MYLOOM_DEV_BUBBLE'] === '1') void startBubbleDevPreview();
});

app.on('window-all-closed', () => app.quit());
