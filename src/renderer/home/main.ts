import { el } from './dom';
import { mountDone } from './views/done';
import { mountProgress, type ProgressHandle } from './views/progress';
import { mountSettings } from './views/settings';
import { mountSetup } from './views/setup';
import type { RecState } from '../../shared/types';

const root = document.getElementById('app') as HTMLElement;
const api = window.myloom.home;

let recState: RecState = 'idle';
let progress: ProgressHandle | null = null;
let notify: ((message: string) => void) | null = null;
let stateListener: ((s: RecState) => void) | null = null;
let triggerStart: (() => void) | null = null;

function clear(): void {
  progress = null; notify = null; stateListener = null; triggerStart = null;
  root.replaceChildren();
}

function showSetup(): void {
  clear();
  const view = mountSetup(root, { api, recState: () => recState, openSettings: showSettings });
  notify = view.showError;
  stateListener = view.onState;
  triggerStart = view.triggerStart;
}

function showSettings(): void {
  clear();
  mountSettings(root, { api, close: showSetup });
}

function showProgress(): void {
  clear();
  progress = mountProgress(root);
}

function showDone(r: { mainPath: string; webcamPath: string | null }): void {
  clear();
  mountDone(root, { api, result: r, again: showSetup });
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

// Raccourci « démarrer » : même effet que le bouton Démarrer de l'accueil (ignoré hors de cette vue).
api.onStartShortcut(() => triggerStart?.());

showSetup();
