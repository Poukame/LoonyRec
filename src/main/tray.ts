import { join } from 'node:path';
import { app, Menu, nativeImage, Tray } from 'electron';
import { t } from '../shared/i18n';
import { formatElapsed, uiForState, type BubbleView } from '../shared/recording-ui';
import type { RecState } from '../shared/types';

export interface RecordingTray {
  /** Met à jour l'icône et son menu : commandes pendant l'enregistrement, sinon Ouvrir / Quitter. */
  setState(s: RecState, elapsedMs: number): void;
  /** Bulle caméra de l'enregistrement : ajoute « Masquer / Afficher la caméra » au menu s'il y en a une. */
  setBubble(b: BubbleView): void;
  /** Langue changée : le menu est reconstruit au prochain setState. */
  refreshLabels(): void;
}

export interface TrayHandlers { pauseResume(): void; blur(): void; stop(): void; camera(): void; open(): void; quit(): void }

const icon = (name: 'rec' | 'idle') => nativeImage.createFromPath(join(app.getAppPath(), 'resources', `tray-${name}.png`));

/**
 * Icône de notification, présente tant que l'appli tourne : « Pause / Reprendre », « Blur », « Arrêter » pendant
 * l'enregistrement ; « Ouvrir LoonyRec », « Quitter » le reste du temps (fenêtre fermée, elle seule la fait revenir).
 */
export function createRecordingTray(h: TrayHandlers): RecordingTray {
  let tray: Tray | null = null;
  let shown: { state: RecState; bubble: BubbleView } | null = null;
  let bubble: BubbleView = 'none';
  let last: { state: RecState; elapsedMs: number } | null = null;

  return {
    setState(state, elapsedMs) {
      last = { state, elapsedMs };
      const ui = uiForState(state);
      if (!tray) {
        tray = new Tray(icon(ui.trayIcon));
        tray.on('click', () => { if (last && uiForState(last.state).homeVisible) h.open(); });
      }
      if (!ui.controls) {
        if (shown?.state === state) return;
        shown = { state, bubble };
        tray.setToolTip('LoonyRec');
        tray.setImage(icon(ui.trayIcon));
        tray.setContextMenu(Menu.buildFromTemplate([
          { label: t('tray.open'), enabled: ui.homeVisible, click: () => h.open() },
          { type: 'separator' },
          { label: t('menu.quit'), click: () => h.quit() },
        ]));
        return;
      }
      const label = state === 'paused' ? t('tray.paused') : state === 'blurEditing' ? t('bar.blur') : t('tray.recording');
      tray.setToolTip(`LoonyRec — ${label} ${formatElapsed(elapsedMs)}`);
      if (shown?.state === state && shown.bubble === bubble) return; // menu et icône inchangés : seule la durée bouge
      shown = { state, bubble };
      tray.setImage(icon(ui.trayIcon));
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: t(ui.pauseAction === 'resume' ? 'bar.resume' : 'bar.pause'), enabled: ui.canPauseResume, click: () => h.pauseResume() },
        { label: t('bar.blur'), enabled: ui.canBlur, click: () => h.blur() },
        ...(bubble === 'none' ? [] : [{
          label: t(bubble === 'hidden' ? 'bar.cameraShow' : 'bar.cameraHide'), enabled: ui.canToggleCamera, click: () => h.camera(),
        }]),
        { type: 'separator' },
        { label: t('tray.stop'), enabled: ui.canStop, click: () => h.stop() },
      ]));
    },
    setBubble(b) {
      bubble = b;
      if (last) this.setState(last.state, last.elapsedMs);
    },
    refreshLabels() {
      shown = null;
      if (last) this.setState(last.state, last.elapsedMs);
    },
  };
}
