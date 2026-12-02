import { join } from 'node:path';
import { app, BrowserWindow, session } from 'electron';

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

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'media');
  });
  createHomeWindow();
});

app.on('window-all-closed', () => app.quit());
