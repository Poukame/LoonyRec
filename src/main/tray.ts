import { join } from 'node:path';
import { app, Menu, nativeImage, Tray } from 'electron';
import { formatElapsed, uiForState } from '../shared/recording-ui';
import type { RecState } from '../shared/types';

export interface RecordingTray {
  /** Affiche (ou met à jour) l'icône pendant l'enregistrement ; la retire hors enregistrement. */
  setState(s: RecState, elapsedMs: number): void;
  hide(): void;
}

export interface TrayHandlers { pauseResume(): void; blur(): void; stop(): void }

const icon = (name: 'rec' | 'idle') => nativeImage.createFromPath(join(app.getAppPath(), 'resources', `tray-${name}.png`));

/** Icône de notification présente pendant l'enregistrement uniquement : « Pause / Reprendre », « Blur », « Arrêter ». */
export function createRecordingTray(h: TrayHandlers): RecordingTray {
  let tray: Tray | null = null;
  let shown: { state: RecState } | null = null;

  const hide = (): void => {
    tray?.destroy();
    tray = null;
    shown = null;
  };

  return {
    setState(state, elapsedMs) {
      const ui = uiForState(state);
      if (!ui.controls) { hide(); return; }
      tray ??= new Tray(icon(ui.trayIcon));
      const label = state === 'paused' ? 'en pause' : state === 'blurEditing' ? 'Blur' : 'enregistrement';
      tray.setToolTip(`LoonyRec — ${label} ${formatElapsed(elapsedMs)}`);
      if (shown?.state === state) return; // menu et icône inchangés : seule la durée bouge
      shown = { state };
      tray.setImage(icon(ui.trayIcon));
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: ui.pauseLabel, enabled: ui.canPauseResume, click: () => h.pauseResume() },
        { label: 'Blur', enabled: ui.canBlur, click: () => h.blur() },
        { type: 'separator' },
        { label: 'Arrêter', enabled: ui.canStop, click: () => h.stop() },
      ]));
    },
    hide,
  };
}
