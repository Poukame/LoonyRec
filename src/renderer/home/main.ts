import { el } from './dom';
import { openAbout, type AboutHandle } from './views/about';
import { mountDone } from './views/done';
import { mountEditor } from './views/editor';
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
/** Editor view cleanup (keyboard listener, video), run when another view replaces it. */
let teardown: (() => void) | null = null;
/** Bumped by every view change: an editor still loading when the user moved on is not shown. */
let viewToken = 0;
type DoneResult = { mainPath: string; webcamPath: string | null };
let lastResult: DoneResult | null = null;
/** An export of the recording is running from the editor: a failure goes back to its "Video ready" screen, not to the start view. */
let exportingEdit = false;
/** Fenêtre / zone choisies : conservées quand on quitte la vue de départ (Réglages, vidéo prête). */
const pick: SetupPick = { windowXid: null, zone: null };
/** Redessine la vue affichée (changement de langue). */
let redraw: () => void = () => undefined;

function clear(): void {
  teardown?.();
  teardown = null;
  viewToken++;
  progress = null; notify = null; stateListener = null; triggerStart = null;
  root.replaceChildren();
}

function showSetup(autoStart = false): void {
  clear();
  redraw = () => showSetup();
  const view = mountSetup(root, { api, recState: () => recState, openSettings: showSettings, openAbout: showAbout, openEditor: () => showEditor(null), pick, autoStart });
  notify = view.showError;
  stateListener = view.onState;
  triggerStart = view.triggerStart;
}

function showSettings(): void {
  clear();
  redraw = showSettings;
  mountSettings(root, { api, close: () => showSetup(), openAbout: showAbout });
}

/** About window, on top of the current view (one at a time). */
let about: AboutHandle | 'opening' | null = null;
function showAbout(): void {
  if (about) return;
  about = 'opening';
  api.about().then((info) => { about = openAbout(api, info, () => { about = null; }); },
    (e: unknown) => { about = null; console.error('[about]', e); });
}

function showProgress(): void {
  clear();
  redraw = showProgress;
  progress = mountProgress(root);
}

function showDone(r: DoneResult): void {
  clear();
  lastResult = r;
  exportingEdit = false;
  redraw = () => showDone(r);
  mountDone(root, { api, result: r, edit: () => showEditor(r), again: () => showSetup() });
}

/**
 * Editor on the video just recorded, or empty (null) to put together videos of the computer.
 * It keeps its edits only while it is open: a language change does not redraw it.
 */
function showEditor(r: DoneResult | null): void {
  const leave = (): void => { if (r) showDone(r); else showSetup(); };
  clear();
  redraw = () => undefined;
  const token = viewToken;
  api.editOpen(r === null).then((info) => {
    if (token !== viewToken) return;
    void api.editLayout(true).catch(() => undefined);
    const handle = mountEditor(root, {
      info,
      back: leave,
      loadWaveform: (clipId) => api.editWaveform(clipId),
      addClips: (files) => (files ? api.editAddDropped(files) : api.editAddClips()),
      exportRanges: (ranges, options) => {
        exportingEdit = r !== null;
        return api.editExport(ranges, options).catch((e: unknown) => { exportingEdit = false; throw e; });
      },
    });
    teardown = () => {
      handle.destroy();
      void api.editLayout(false).catch(() => undefined);
    };
  }, (e: unknown) => {
    if (token !== viewToken) return;
    leave();
    root.prepend(el('p', { class: 'banner error', role: 'alert' }, e instanceof Error ? e.message : String(e)));
  });
}

api.onState((s) => {
  recState = s;
  if (s === 'assembling') showProgress();
  stateListener?.(s);
});
api.onProgress((r) => progress?.update(r));
api.onDone((r) => showDone(r));
api.onError((message) => {
  // Une erreur pendant l'assemblage ramène à l'accueil, où le message reste affiché ;
  // après l'export d'une vidéo modifiée, elle ramène à « Vidéo prête » (l'original est intact).
  if (progress) {
    if (exportingEdit && lastResult) showDone(lastResult); else showSetup();
  }
  if (notify) notify(message); else root.prepend(el('p', { class: 'banner error', role: 'alert' }, message));
});

// Raccourci « démarrer » : même effet que le bouton Démarrer. Depuis une autre vue (vidéo prête, Réglages),
// on revient à la vue de départ, qui démarre une fois prête avec les derniers choix.
api.onStartShortcut(() => {
  if (progress) return;
  if (triggerStart) triggerStart();
  else showSetup(true);
});

api.onShowAbout(showAbout);
api.onUpdate((v) => { if (about && about !== 'opening') about.update(v); });

initI18n(() => redraw());
showSetup();
