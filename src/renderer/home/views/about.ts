import { el, toggle } from '../dom';
import { renderNotes } from '../markdown';
import { t } from '../../../shared/i18n';
import { CHANGELOG_URL, REPO_URL, type AboutInfo, type UpdateAction, type UpdateView } from '../../../shared/update';

export interface AboutHandle { update(v: UpdateView): void }

/** What the update line says, and what its button does (none while checking). */
function describe(v: UpdateView): { text: string; button: string; action: UpdateAction | null } {
  const version = v.release?.version ?? '';
  switch (v.state) {
    case 'idle': return { text: t('update.idle'), button: t('update.checkNow'), action: 'check' };
    case 'checking': return { text: t('update.checking'), button: '', action: null };
    case 'current': return { text: t('update.current'), button: t('update.checkNow'), action: 'check' };
    case 'available': return v.canInstall
      ? { text: t('update.available', { version }), button: t('update.install'), action: 'install' }
      : { text: t('update.available', { version }), button: t('update.page'), action: 'page' };
    case 'downloading': return { text: t('update.downloading', { version, percent: v.progress }), button: t('common.cancel'), action: 'cancel' };
    case 'ready': return { text: t('update.ready', { version }), button: t('update.restart'), action: 'restart' };
    case 'checkFailed': return { text: t('update.checkFailed'), button: t('update.retry'), action: 'check' };
    case 'installFailed': return { text: v.error, button: t('update.retry'), action: 'install' };
  }
}

/** Modal over the current view, which it leaves untouched (an edit in progress is kept). */
export function openAbout(api: Window['myloom']['home'], info: AboutInfo, onClose: () => void): AboutHandle {
  const err = el('p', { class: 'banner error', role: 'alert', hidden: true });
  const run = (action: Promise<unknown>): void => {
    err.hidden = true;
    action.catch((e: unknown) => {
      err.hidden = false;
      err.textContent = e instanceof Error ? e.message : String(e);
    });
  };
  const link = (label: string, url: string): HTMLElement =>
    el('button', { type: 'button', class: 'link', on: { click: () => run(api.openLink(url)) } }, label);

  let action: UpdateAction | null = null;
  const status = el('p', { class: 'update-status', role: 'status' });
  const button = el('button', {
    type: 'button', class: 'secondary',
    // Second click of a double click: by then the button may do something else.
    on: { click: (e) => { if (action && (e as MouseEvent).detail <= 1) run(api.updateAction(action)); } },
  });
  const bar = el('progress', { max: '100', 'aria-label': t('update.progress') });
  const notesTitle = el('h2');
  const notes = el('div', { class: 'notes', tabindex: '0' });
  let shown = '';

  const update = (v: UpdateView): void => {
    const d = describe(v);
    action = d.action;
    status.textContent = d.text;
    button.textContent = d.button;
    button.hidden = d.action === null;
    bar.hidden = v.state !== 'downloading';
    bar.value = v.progress;
    const [title, text] = v.release
      ? [t('about.whatsNew', { version: v.release.version }), v.release.notes]
      : [t('about.whatsNew', { version: info.version }) + (info.installed.date ? ` (${info.installed.date})` : ''), info.installed.notes];
    if (shown === title + text) return; // drawing them again would scroll back to the top at each percent
    shown = title + text;
    notesTitle.textContent = title;
    notes.replaceChildren(...renderNotes(text, (url) => run(api.openLink(url))));
    notesTitle.hidden = notes.hidden = text === '';
  };

  const dialog = el('dialog', { class: 'about', 'aria-label': t('menu.about') },
    el('header', { class: 'about-head' },
      el('img', { src: info.iconDataUrl, alt: '', width: '56', height: '56' }),
      el('div', {},
        el('h1', {}, `LoonyRec ${info.version}`),
        el('p', {}, t('about.description')),
        el('p', { class: 'muted small' }, t('about.versions', { electron: info.electron, chrome: info.chrome, node: info.node })))),
    el('div', { class: 'inline' }, link(t('about.github'), REPO_URL), link(t('about.changelog'), CHANGELOG_URL)),
    el('div', { class: 'group' },
      el('div', { class: 'row' }, status, button),
      bar,
      toggle(t('update.auto'), info.checkUpdates, (on) => run(api.saveSettings({ checkUpdates: on }).then((r) => { if (!r.ok) throw new Error(r.error); })))),
    err, notesTitle, notes,
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'secondary', on: { click: () => dialog.close() } }, t('common.close'))));
  // The editor listens to keys on the document: they must not act behind the dialog.
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  dialog.addEventListener('close', () => { dialog.remove(); onClose(); });
  update(info.update);
  document.body.append(dialog);
  dialog.showModal();
  return { update };
}
