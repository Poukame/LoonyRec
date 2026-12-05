import { el } from './dom';
import { mountDone } from './views/done';
import { mountProgress, type ProgressHandle } from './views/progress';
import { mountSettings } from './views/settings';
import { mountSetup, type SetupPick } from './views/setup';
import type { RecState } from '../../shared/types';
import { initI18n } from '../i18n';

const root = document.getElementById('app') as HTMLElement;
const api = window.myloom.home;

let recState: RecState = 'idle';
let progress: ProgressHandle | null = null;
let notify: ((message: string) => void) | null = null;
let stateListener: ((s: RecState) => void) | null = null;
let triggerStart: (() => void) | null = null;
/** Fenêtre / zone choisies : conservées quand on quitte la vue de départ (Réglages, vidéo prête). */
const pick: SetupPick = { windowXid: null, zone: null };
/** Redessine la vue affichée (changement de langue). */
let redraw: () => void = () => undefined;

function clear(): void {
  progress = null; notify = null; stateListener = null; triggerStart = null;
  root.replaceChildren();
}

function showSetup(autoStart = false): void {
  clear();
  redraw = () => showSetup();
  const view = mountSetup(root, { api, recState: () => recState, openSettings: showSettings, pick, autoStart });
  notify = view.showError;
  stateListener = view.onState;
  triggerStart = view.triggerStart;
}

function showSettings(): void {
  clear();
  redraw = showSettings;
  mountSettings(root, { api, close: () => showSetup() });
}

function showProgress(): void {
  clear();
  redraw = showProgress;
  progress = mountProgress(root);
}

function showDone(r: { mainPath: string; webcamPath: string | null }): void {
  clear();
  redraw = () => showDone(r);
  mountDone(root, { api, result: r, again: () => showSetup() });
}

api.onState((s) => {
  recState = s;
  if (s === 'assembling') showProgress();
  stateListener?.(s);
});
api.onProgress((r) => progress?.update(r));
api.onDone((r) => showDone(r));
api.onError((message) => {
  // Une erreur pendant l'assemblage ramène à l'accueil, où le message reste affiché.
  if (progress) showSetup();
  if (notify) notify(message); else root.prepend(el('p', { class: 'banner error', role: 'alert' }, message));
});

// Raccourci « démarrer » : même effet que le bouton Démarrer. Depuis une autre vue (vidéo prête, Réglages),
// on revient à la vue de départ, qui démarre une fois prête avec les derniers choix.
api.onStartShortcut(() => {
  if (progress) return;
  if (triggerStart) triggerStart();
  else showSetup(true);
});

initI18n(() => redraw());
showSetup();
